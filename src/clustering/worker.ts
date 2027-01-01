import type { Env } from "../env";
import { model } from "../cards/model";
import { isServicio } from "../cards/servicio";
import { pipelineLease } from "../pipeline/lease";
import { reserveAiSlot, resolveAiLimitMode } from "../pipeline/ai-limiter";
import { online, reconcile } from "./h7v3";
import { article, columns, source, restore, writes, type Row } from "./storage";
import type { Client } from "./features";

class Deferred extends Error {}
export async function runH7(env: Env) {
  const { DB: db, AI } = env;
  if (
    !AI ||
    (env.H7_STAGE !== "noema-preview-db" && env.H7_STAGE !== "noema-db")
  )
    return;
  const lease = pipelineLease(db, crypto.randomUUID(), "h7");
  if (!(await lease.acquire())) return;
  const now = Date.now(),
    since = now - 72 * 3600000;
  try {
    const { results } = await db
      .prepare(
        `SELECT ${columns} FROM ${source}
 LEFT JOIN evento_members m ON m.article_id=a.id
 WHERE c.status='ready' AND m.article_id IS NULL AND a.fetched_at>=?
 ORDER BY a.fetched_at,a.id`,
      )
      .bind(since)
      .all<Row>();
    const pending = results
      .filter((r) => !isServicio(r.title))
      .map(article)
      .filter((a) => a.card.content_type !== "evergreen");
    const prior = await restore(db, since);
    const save = async (rows: ReturnType<typeof writes>) => {
      const statements = Array.from(rows, (w) =>
        db.prepare(w.sql).bind(...w.values),
      );
      if (statements.length) await lease.write(statements);
    };
    const call: Client = async (name, input) => {
      if (
        Date.now() - now > 45000 ||
        !(await reserveAiSlot(db, {
          model: name,
          lane: name === model ? "live" : "background",
          mode: resolveAiLimitMode(env.AI_LIMIT_MODE),
          lease,
        }))
      )
        throw new Deferred();
      return AI.run(name, input, { signal: AbortSignal.timeout(15000) });
    };
    // Commit each arrival before attempting another remote call.
    let current = prior;
    for (const a of pending.slice(0, 3)) {
      const groups = await online(call, [a], current, now);
      await save(
        writes(
          { groups, mergedEvents: new Map(), mergedTemas: new Map() },
          now,
          current,
        ),
      );
      current = groups;
    }
    if (!current.length) return;
    await db
      .prepare("DELETE FROM h7_decisions WHERE created_at<?")
      .bind(since)
      .run();
    const cache = new Map(
      (
        await db
          .prepare("SELECT key,answer FROM h7_decisions")
          .all<{ key: string; answer: string }>()
      ).results.map((r) => [r.key, r.answer]),
    );
    const judge: Client = async (name, input) => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(name + JSON.stringify(input)),
      );
      const key = btoa(String.fromCharCode(...new Uint8Array(digest)));
      const hit = cache.get(key);
      if (hit) return JSON.parse(hit);
      const result = await call(name, input);
      const answer = JSON.stringify(result);
      await db
        .prepare("INSERT OR REPLACE INTO h7_decisions VALUES(?,?,?)")
        .bind(key, answer, now)
        .run();
      cache.set(key, answer);
      return result;
    };
    await save(writes(await reconcile(judge, current), now, current));
  } catch (e) {
    if (!(e instanceof Deferred)) throw e;
  } finally {
    await lease.release();
  }
}
