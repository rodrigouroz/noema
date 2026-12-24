import { articleFilter } from "../sources/filter";
import {
  copied,
  prepareEvidence,
  type SourceArticle,
} from "../prompts/evidence";
import {
  SYNTHESIS_PROMPT_VERSION as version,
  inference,
  isTransient,
  synthesizeCluster,
  synthesisReason,
  type Edition,
  type EvidenceLedger,
  type Inference,
} from "../prompts/neutral-synthesis";
import { WINDOW } from "./cluster";
import { sqliteNow, type pipelineLease } from "./lease";

type Lease = ReturnType<typeof pipelineLease>;
type Job = {
  cluster_id: string;
  revision: number;
  rejections: number;
  outages: number;
  source_count: number;
  queued_at: number;
  latest: number;
  attempted_at: number | null;
  lane: number;
};
type Attempt = {
  cluster: string;
  revision: number;
  age_ms: number;
  latest_age_ms: number;
  lane: "recent" | "current" | "archive";
  retry: boolean;
  calls: { stage: Inference["stage"]; ms: number }[];
  repair?: string;
  selection?: {
    articles: number;
    multiple: number;
    passages: number;
    claims: number;
    pairs: number;
    differences: number;
  };
  audit?: { step: string; status: string; reason: string; count: number }[];
  outcome: string;
  accepted?: {
    articles: number;
    outlets: number;
    origins: number;
    facts: number;
    versions: number;
    overlap12: boolean;
  };
};
export function editionStats() {
  return {
    version,
    mode: "evaluate" as "evaluate" | "publish",
    attempted: 0,
    succeeded: 0,
    evaluated: 0,
    rejected: 0,
    transient: 0,
    stale: 0,
    reasons: Object.create(null) as Record<string, number>,
    jobs: [] as Attempt[],
    queue: null as {
      waiting: number;
      due: number;
      untried_due: number;
      recent_untried_due: number;
      review: number;
      oldest_ms: number;
    } | null,
  };
}
type Stats = ReturnType<typeof editionStats>;
const retryInterval = 15 * 60_000;
const attempts = 3;

// Keep queue age across membership changes. A new outlet or a new prompt
// can unblock an editorial rejection. Republishing from one outlet cannot.
// On an evaluation version change, put previously attempted jobs at the
// back of their age band so they cannot crowd out fresh samples.
async function enroll(
  lease: Lease,
  scope: string,
  now: number,
  evaluate: boolean,
) {
  const { sql, write } = lease;
  const f = articleFilter(scope);
  const reset = `(j.scope<>excluded.scope OR j.version<>excluded.version OR
    j.source_count<excluded.source_count OR j.state='published')`;
  await write([
    sql(
      `INSERT INTO edition_jobs AS j
    (cluster_id,revision,scope,version,source_count,queued_at,due_at,state)
    SELECT c.id,c.revision,?,?,count(DISTINCT a.source_id),c.updated_at,?,'waiting'
    FROM clusters c JOIN cluster_articles ca ON ca.cluster_id=c.id
    JOIN articles a ON a.id=ca.article_id
    LEFT JOIN story_editions e ON e.cluster_id=c.id AND e.scope=?
    WHERE c.first_seen_at>=? AND c.source_count>=3 AND (${f.sql})
      AND (e.cluster_id IS NULL OR e.version<>? OR
        (c.revision<>e.revision AND e.published_at+
        CASE WHEN c.source_count>=e.source_count+2 THEN 3600000 ELSE 10800000 END <=?))
    GROUP BY c.id HAVING count(DISTINCT a.source_id)>=3
    ON CONFLICT(cluster_id) DO UPDATE SET revision=excluded.revision,scope=excluded.scope,
      version=excluded.version,source_count=excluded.source_count,
      queued_at=CASE WHEN ?=1 AND j.version<>excluded.version AND j.attempted_at IS NOT NULL THEN excluded.due_at
        WHEN j.state='waiting' THEN j.queued_at ELSE excluded.queued_at END,
      attempted_at=CASE WHEN ${reset} THEN NULL ELSE j.attempted_at END,
      due_at=CASE WHEN ${reset} THEN excluded.due_at ELSE j.due_at END,
      rejections=CASE WHEN ${reset} THEN 0 ELSE j.rejections END,
      outages=CASE WHEN ${reset} THEN 0 ELSE j.outages END,
      reason=CASE WHEN ${reset} THEN NULL ELSE j.reason END,
      state=CASE WHEN ${reset} THEN 'waiting' ELSE j.state END
    WHERE j.revision<>excluded.revision OR j.scope<>excluded.scope OR j.version<>excluded.version`,
      scope,
      version,
      now,
      scope,
      now - WINDOW,
      ...f.params,
      version,
      now,
      Number(evaluate),
    ),
  ]);
}

async function defer(
  lease: Lease,
  j: Job,
  reason: string,
  transient: boolean,
  publish: boolean,
) {
  const { sql, write } = lease;
  const now = Date.now();
  const rejections = j.rejections + Number(!transient);
  const outages = transient ? j.outages + 1 : 0;
  const stop = rejections >= attempts || outages >= 4;
  const next = stop
    ? 0
    : now + retryInterval * 2 ** ((transient ? outages : rejections) - 1);
  const [job] = await write([
    sql(
      `UPDATE edition_jobs SET attempted_at=?,state=?,rejections=?,outages=?,due_at=?,reason=?
      WHERE cluster_id=? AND revision=? AND EXISTS
      (SELECT 1 FROM clusters c WHERE c.id=cluster_id AND c.revision=edition_jobs.revision)`,
      now,
      stop ? "review" : "waiting",
      rejections,
      outages,
      next,
      reason,
      j.cluster_id,
      j.revision,
    ),
    sql(
      `UPDATE clusters SET synthesis_attempts=?,next_synthesis_at=?,
      status=CASE WHEN status='ready' THEN 'ready' WHEN ? THEN 'failed' ELSE 'pending' END
      WHERE id=? AND revision=? AND ?`,
      rejections,
      next,
      +stop,
      j.cluster_id,
      j.revision,
      +publish,
    ),
  ]);
  return job.meta.changes;
}

// An accepted shadow candidate is separate from the frozen public edition.
// Never update the source links, cluster, legacy status, or publication time.
async function saveEvaluation(
  lease: Lease,
  scope: string,
  j: Job,
  out: Edition,
  ledger: EvidenceLedger,
) {
  const { sql, write, run } = lease;
  const now = Date.now();
  const [stored] = await write([
    sql(
      `INSERT INTO edition_evaluations(run_id,cluster_id,revision,scope,version,evaluated_at,source_count,content)
      SELECT ?,id,revision,?,?,?,?,? FROM clusters WHERE id=? AND revision=?`,
      run,
      scope,
      version,
      now,
      j.source_count,
      JSON.stringify({
        ...out,
        ledger: {
          claims: ledger.claims,
          plan: ledger.plan,
          audit: ledger.audit,
        },
      }),
      j.cluster_id,
      j.revision,
    ),
    sql(
      `UPDATE edition_jobs SET attempted_at=?,state='review',reason='Evaluation only',due_at=0
      WHERE cluster_id=? AND revision=? AND EXISTS
        (SELECT 1 FROM edition_evaluations e WHERE e.run_id=? AND e.cluster_id=edition_jobs.cluster_id)`,
      now,
      j.cluster_id,
      j.revision,
      run,
    ),
  ]);
  return stored.meta.changes;
}

// D1 batch is atomic. In addition to the lease, guard every statement against
// a revision change during inference. Increment the revision only at the end.
export async function publishEdition(
  lease: Lease,
  scope: string,
  j: Pick<Job, "cluster_id" | "revision" | "source_count">,
  articles: SourceArticle[],
  out: Edition,
) {
  const { sql, write } = lease;
  const id = j.cluster_id,
    r = j.revision,
    now = Date.now();
  const current = "EXISTS (SELECT 1 FROM clusters WHERE id=? AND revision=?)";
  const committed = await write([
    ...out.articles.map((a, i) =>
      sql(
        `UPDATE cluster_articles SET headline_tone=?
      WHERE cluster_id=? AND article_id=? AND ${current}`,
        a.headline_tone,
        id,
        articles[i].id,
        id,
        r,
      ),
    ),
    sql(
      `INSERT INTO story_editions(cluster_id,revision,scope,version,published_at,source_count,content)
      SELECT ?,?,?,?,?,?,? WHERE ${current}
      ON CONFLICT(cluster_id,scope) DO UPDATE SET revision=excluded.revision,
        version=excluded.version,published_at=excluded.published_at,source_count=excluded.source_count,content=excluded.content`,
      id,
      r + 1,
      scope,
      version,
      now,
      j.source_count,
      JSON.stringify(out),
      id,
      r,
    ),
    sql(
      `UPDATE edition_jobs SET revision=revision+1,attempted_at=?,state='published',rejections=0,
      outages=0,due_at=0,reason=NULL WHERE cluster_id=? AND revision=? AND ${current}`,
      now,
      id,
      r,
      id,
      r,
    ),
    sql(
      `UPDATE clusters SET canonical_headline=?,shared_facts_json=?,attributed_claims_json=?,
      status='ready',prompt_version=?,synthesized_source_count=?,synthesized_at=?,
      synthesis_attempts=0,next_synthesis_at=0,revision=revision+1 WHERE id=? AND revision=?`,
      out.headline,
      JSON.stringify(out.sharedFacts),
      JSON.stringify(out.attributedClaims),
      version,
      j.source_count,
      now,
      id,
      r,
    ),
  ]);
  return committed.at(-1)!.meta.changes;
}

export async function processEditions(
  lease: Lease,
  scope: string,
  ai: Ai,
  admit: () => boolean,
  deadline: number,
  stats: Stats,
  errors: string[],
) {
  const { sql, run } = lease;
  const now = Date.now();
  // The permit is scoped to an exact prompt version. New configurations
  // are always evaluated privately until they receive an explicit permit.
  const publish =
    (await sql(
      "SELECT live_version FROM edition_policy WHERE scope=?",
      scope,
    ).first<string>("live_version")) === version;
  stats.mode = publish ? "publish" : "evaluate";
  await enroll(lease, scope, now, !publish);
  const active = `FROM edition_jobs j JOIN clusters c ON c.id=j.cluster_id AND j.revision=c.revision
    WHERE c.first_seen_at>=? AND c.source_count>=3 AND j.scope=? AND j.version=?`;
  const args = [now - WINDOW, scope, version];
  const f = articleFilter(scope);
  // Two first attempts on recent stories, then one oldest current job.
  // Interleave even when the time budget stops us before all ten slots.
  // Use any remaining slots for the other lane, then the 24–36h archive.
  const recent = 2 * 3_600_000;
  const latest = `(SELECT max(a.published_at) FROM cluster_articles ca
    JOIN articles a ON a.id=ca.article_id WHERE ca.cluster_id=j.cluster_id AND (${f.sql}))`;
  const ready = await sql(
    `WITH eligible AS (
      SELECT j.*, ${latest} AS latest ${active}
      AND j.state='waiting' AND j.due_at<=?
    ), priority AS (
      SELECT *, CASE WHEN latest>=? AND attempted_at IS NULL THEN 0
        WHEN latest>=? THEN 1 ELSE 2 END AS lane FROM eligible
    ), ranked AS (
      SELECT *,row_number() OVER (PARTITION BY lane ORDER BY
        CASE WHEN lane=0 THEN CAST(max(0,?-latest)/900000 AS INTEGER) END,
        due_at,queued_at,cluster_id) AS n FROM priority
    )
    SELECT * FROM ranked ORDER BY lane=2,
      CASE WHEN lane=0 THEN n+(n-1)/2 ELSE 3*n END LIMIT 10`,
    ...f.params,
    ...args,
    now,
    now - recent,
    now - 86_400_000,
    now,
  ).all<Job>();
  const generate = inference(ai, deadline);
  for (const j of ready.results) {
    if (!admit()) break;
    const id = j.cluster_id;
    const { results } = await sql(
      `SELECT a.id,a.title,a.url,a.source_id,s.name,a.published_at,
      COALESCE(a.description,'') AS description,COALESCE(a.excerpt,'') AS excerpt
      FROM articles a JOIN sources s ON s.id=a.source_id JOIN cluster_articles ca ON ca.article_id=a.id
      JOIN clusters c ON c.id=ca.cluster_id JOIN pipeline_leases l ON l.name='pipeline' AND l.owner_id=?
      WHERE c.id=? AND c.revision=? AND l.expires_at>${sqliteNow} AND (${f.sql})
      ORDER BY a.published_at,a.id`,
      run,
      id,
      j.revision,
      ...f.params,
    ).all<SourceArticle>();
    if (!results.length || !admit()) continue;
    const trace: Attempt = {
      cluster: id,
      revision: j.revision,
      age_ms: Date.now() - j.queued_at,
      latest_age_ms: Math.max(0, now - j.latest),
      lane: j.lane === 0 ? "recent" : j.lane === 1 ? "current" : "archive",
      retry: j.attempted_at !== null,
      calls: [],
      outcome: "started",
    };
    stats.jobs.push(trace);
    stats.attempted++;
    const stale = () => {
      stats.stale++;
      trace.outcome = "stale";
      console.warn(
        JSON.stringify({
          event: "synthesis_stale",
          run_id: run,
          cluster_id: id,
        }),
      );
    };
    let out: Edition;
    let ledger: EvidenceLedger = { claims: [] };
    try {
      out = await synthesizeCluster(
        results,
        async (request) => {
          const start = Date.now();
          try {
            return await generate(request);
          } finally {
            trace.calls.push({ stage: request.stage, ms: Date.now() - start });
          }
        },
        (reason) => {
          trace.repair = reason;
          console.warn(
            JSON.stringify({
              event: "synthesis_rejected",
              run_id: run,
              cluster_id: id,
              reason,
              retry: true,
            }),
          );
        },
        (value) => {
          ledger = value;
          const { claims, plan } = value;
          const audit: NonNullable<Attempt["audit"]> = [];
          for (const { step, status, reason } of value.audit ?? []) {
            const same = audit.find(
              (a) =>
                a.step === step && a.status === status && a.reason === reason,
            );
            if (same) same.count++;
            else audit.push({ step, status, reason, count: 1 });
          }
          trace.audit = audit;
          const counts = new Map<number, number>();
          for (const c of claims)
            counts.set(c.note, (counts.get(c.note) ?? 0) + 1);
          trace.selection = {
            articles: results.length,
            multiple: [...counts.values()].filter((n) => n > 1).length,
            passages: new Set(claims.map((c) => c.passage)).size,
            claims: claims.length,
            pairs: plan?.coinciden.length ?? 0,
            differences: plan?.diferencias.length ?? 0,
          };
        },
      );
    } catch (error) {
      const reason = synthesisReason(error),
        transient = isTransient(error);
      if (!(await defer(lease, j, reason, transient, publish))) {
        stale();
        continue;
      }
      trace.outcome = reason;
      if (transient) stats.transient++;
      else stats.rejected++;
      stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
      errors.push("synthesis " + id);
      console.warn(
        JSON.stringify({
          event: "synthesis_rejected",
          run_id: run,
          cluster_id: id,
          reason,
          transient,
          retry: false,
        }),
      );
      continue;
    }
    const saved = publish
      ? await publishEdition(lease, scope, j, results, out)
      : await saveEvaluation(lease, scope, j, out, ledger);
    if (!saved) {
      stale();
      continue;
    }
    if (publish) stats.succeeded++;
    else stats.evaluated++;
    trace.outcome = publish ? "published" : "evaluated";
    const evidence = prepareEvidence(results);
    trace.accepted = {
      articles: results.length,
      outlets: new Set(results.map((a) => a.source_id)).size,
      origins: new Set(evidence.origin).size,
      facts: out.sharedFacts.length,
      versions: out.attributedClaims.length,
      overlap12: [
        out.headline,
        ...out.sharedFacts.map((f) => f.text),
        ...out.attributedClaims.map((v) => v.claim),
      ].some((s) => copied(s, evidence, 12)),
    };
  }
  const t = Date.now();
  stats.queue = await sql(
    `SELECT count(*) FILTER (WHERE j.state='waiting') AS waiting,
    count(*) FILTER (WHERE j.state='waiting' AND j.due_at<=?) AS due,
    count(*) FILTER (WHERE j.state='waiting' AND j.due_at<=? AND j.attempted_at IS NULL) AS untried_due,
    count(*) FILTER (WHERE j.state='waiting' AND j.due_at<=? AND j.attempted_at IS NULL
      AND ${latest}>=?) AS recent_untried_due,
    count(*) FILTER (WHERE j.state='review') AS review,
    COALESCE(?-min(j.queued_at) FILTER (WHERE j.state='waiting'),0) AS oldest_ms ${active}`,
    t,
    t,
    t,
    ...f.params,
    t - recent,
    t,
    ...args,
  ).first<NonNullable<Stats["queue"]>>();
}
