import { pipelineLease, sqliteNow } from "./lease";
import {
  enqueueStatements,
  guardrailStatement,
  isGuardrailError,
  type NewJob,
} from "./ledger";
import {
  clusterTablesFor,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "./story-writer";

export function membershipLeaseName(namespace: string): string {
  return `membership:${namespace}`;
}

export interface ClusterMutation {
  clusterId: string;
  /** True when `writes` inserts a brand-new cluster row. */
  isNew?: boolean;
  sortKey?: number;
  priority?: number;
}

export interface CommitMembershipOptions {
  namespace: string;
  clusters: readonly ClusterMutation[];
  writes: (ctx: { nextVersions: ReadonlyMap<string, number> }) => D1PreparedStatement[];
  nowMs?: number;
  leaseRunId?: string;
  lease?: ReturnType<typeof pipelineLease>;
}

export type CommitMembershipResult =
  | { ok: true; versions: Map<string, number> }
  | { ok: false; reason: "lease" | "missing" | "stale"; clusterId?: string };

function nowClause(nowMs?: number): { expr: string; params: number[] } {
  return nowMs === undefined
    ? { expr: `(${sqliteNow})`, params: [] }
    : { expr: "?", params: [nowMs] };
}

/**
 * Single guarded membership writer per namespace. Acquires `membership:${namespace}`
 * lease (unless caller already holds and passes it), executes membership writes,
 * bumps `cluster_ver`, sets `story_dirty = 1`, and enqueues `story_materialize`
 * jobs keyed by `(namespace, 'story_materialize', clusterId, String(newVer), STORY_ALGO_VERSION)`
 * in one guarded D1 batch.
 */
export async function commitMembershipChange(
  db: D1Database,
  options: CommitMembershipOptions,
): Promise<CommitMembershipResult> {
  if (options.clusters.length === 0) {
    return { ok: true, versions: new Map() };
  }

  const seen = new Set<string>();
  for (const cluster of options.clusters) {
    if (seen.has(cluster.clusterId)) {
      throw new Error(
        `Duplicate clusterId in commitMembershipChange: ${cluster.clusterId}`,
      );
    }
    seen.add(cluster.clusterId);
  }

  const leaseName = membershipLeaseName(options.namespace);
  if (options.lease && options.lease.name !== leaseName) {
    throw new Error(
      `Expected lease '${leaseName}', got '${options.lease.name}'`,
    );
  }

  const ownsLease = !options.lease;
  const lease =
    options.lease ??
    pipelineLease(db, options.leaseRunId ?? crypto.randomUUID(), leaseName);

  if (ownsLease && !(await lease.acquire())) {
    return { ok: false, reason: "lease" };
  }

  try {
    const tables = clusterTablesFor(options.namespace);
    const clusterWhere = tables.scoped ? "namespace = ? AND id = ?" : "id = ?";
    const now = nowClause(options.nowMs);
    const fallbackSortKey = options.nowMs ?? Date.now();

    const expectedVersions = new Map<string, number | null>();
    const nextVersions = new Map<string, number>();

    for (const cluster of options.clusters) {
      if (cluster.isNew) {
        expectedVersions.set(cluster.clusterId, null);
        nextVersions.set(cluster.clusterId, 1);
        continue;
      }
      const keyParams = tables.scoped
        ? [options.namespace, cluster.clusterId]
        : [cluster.clusterId];
      const existing = await db
        .prepare(
          `SELECT cluster_ver FROM ${tables.clusters} WHERE ${clusterWhere}`,
        )
        .bind(...keyParams)
        .first<{ cluster_ver: number }>();
      if (!existing) {
        return {
          ok: false,
          reason: "missing",
          clusterId: cluster.clusterId,
        };
      }
      expectedVersions.set(cluster.clusterId, existing.cluster_ver);
      nextVersions.set(cluster.clusterId, existing.cluster_ver + 1);
    }

    const preGuards: D1PreparedStatement[] = [];
    const postUpdates: D1PreparedStatement[] = [];
    const postGuards: D1PreparedStatement[] = [];
    const jobs: NewJob[] = [];

    for (const cluster of options.clusters) {
      const keyParams = tables.scoped
        ? [options.namespace, cluster.clusterId]
        : [cluster.clusterId];
      const expectedVer = expectedVersions.get(cluster.clusterId) ?? null;
      const nextVer = nextVersions.get(cluster.clusterId)!;

      if (expectedVer === null) {
        preGuards.push(
          guardrailStatement(
            db,
            `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere})`,
            ...keyParams,
          ),
        );
        postUpdates.push(
          db
            .prepare(
              `UPDATE ${tables.clusters}
               SET cluster_ver = ?, story_dirty = 1, updated_at = ${now.expr}
               WHERE ${clusterWhere}`,
            )
            .bind(nextVer, ...now.params, ...keyParams),
        );
      } else {
        preGuards.push(
          guardrailStatement(
            db,
            `SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere} AND cluster_ver = ?`,
            ...keyParams,
            expectedVer,
          ),
        );
        postUpdates.push(
          db
            .prepare(
              `UPDATE ${tables.clusters}
               SET cluster_ver = cluster_ver + 1, story_dirty = 1, updated_at = ${now.expr}
               WHERE ${clusterWhere} AND cluster_ver = ?`,
            )
            .bind(...now.params, ...keyParams, expectedVer),
        );
      }

      postGuards.push(
        guardrailStatement(
          db,
          `SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere} AND cluster_ver = ? AND story_dirty = 1`,
          ...keyParams,
          nextVer,
        ),
      );

      jobs.push({
        namespace: options.namespace,
        stage: STORY_MATERIALIZE_STAGE,
        subjectId: cluster.clusterId,
        inputRevision: String(nextVer),
        algoVersion: STORY_ALGO_VERSION,
        sortKey: cluster.sortKey ?? fallbackSortKey,
        priority: cluster.priority ?? 0,
      });
    }

    const domainWrites = options.writes({ nextVersions });
    await lease.write([
      ...preGuards,
      ...domainWrites,
      ...postUpdates,
      ...postGuards,
      ...enqueueStatements(db, jobs, options.nowMs),
    ]);

    return { ok: true, versions: nextVersions };
  } catch (error) {
    if (isGuardrailError(error)) {
      return { ok: false, reason: "stale" };
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (/NOT NULL constraint failed:\s*pipeline_leases\.owner_id/i.test(msg)) {
      return { ok: false, reason: "lease" };
    }
    throw error;
  } finally {
    if (ownsLease) {
      await lease.release();
    }
  }
}
