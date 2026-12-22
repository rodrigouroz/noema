export const sqliteNow = `CAST(strftime('%s','now') AS INTEGER)*1000
                     + CAST(substr(strftime('%f','now'),4,3) AS INTEGER)`;
const LEASE_TTL_MS = 240_000;

export function pipelineLease(db: D1Database, run: string) {
  const sql = (statement: string, ...params: (string | number | null)[]) =>
    db.prepare(statement).bind(...params);
  return {
    sql,
    run,
    async acquire() {
      const result = await sql(
        `INSERT INTO pipeline_leases(name,owner_id,acquired_at,expires_at)
        SELECT 'pipeline', ?, t, t+? FROM (SELECT ${sqliteNow} AS t) WHERE true
        ON CONFLICT(name) DO UPDATE SET owner_id=excluded.owner_id,
          acquired_at=excluded.acquired_at, expires_at=excluded.expires_at
        WHERE pipeline_leases.expires_at <= excluded.acquired_at`,
        run,
        LEASE_TTL_MS,
      ).run();
      return result.meta.changes === 1;
    },
    release: () =>
      sql(
        "DELETE FROM pipeline_leases WHERE name='pipeline' AND owner_id=?",
        run,
      ).run(),
    async write(statements: D1PreparedStatement[]) {
      // A NOT NULL violation rolls the entire transaction back on lease loss.
      const guard = sql(
        `INSERT INTO pipeline_leases(name,owner_id,acquired_at,expires_at)
        SELECT 'pipeline', NULL, 0, 0 WHERE NOT EXISTS (
          SELECT 1 FROM pipeline_leases WHERE name='pipeline' AND owner_id=? AND expires_at > ${sqliteNow}
        )`,
        run,
      );
      return (await db.batch([guard, ...statements])).slice(1);
    },
  };
}
