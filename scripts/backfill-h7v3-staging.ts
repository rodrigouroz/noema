// npx tsx scripts/backfill-h7v3-staging.ts --sqlite preview.sqlite --from 2026-12-28T03:00Z --to 2026-12-31T03:00Z > preview.sql
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { parseArgs } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { model } from "../src/cards/model";
import { online, reconcile } from "../src/clustering/h7v3";
import {
  article,
  columns,
  source,
  writes,
  type Row,
} from "../src/clustering/storage";
import type { Client } from "../src/clustering/features";
import { SYSTEM } from "../src/clustering/prompts";

const { values } = parseArgs({
  options: {
    sqlite: { type: "string" },
    database: { type: "string", default: "noema-preview-db" },
    from: { type: "string" },
    to: { type: "string" },
  },
});
if (
  values.database !== "noema-preview-db" ||
  !values.sqlite ||
  /noema-db/i.test(values.sqlite)
)
  throw Error(
    "Only --database noema-preview-db and a local --sqlite preview export are allowed",
  );
const to = values.to ? Date.parse(values.to) : Date.now(),
  from = values.from ? Date.parse(values.from) : to - 72 * 3600000;
if (!(from < to)) throw Error("Invalid [from,to) date range");
const db = new DatabaseSync(values.sqlite, { readOnly: true });
const rows = db
  .prepare(
    `SELECT ${columns} FROM ${source} WHERE c.status='ready' AND a.fetched_at>=? AND a.fetched_at<? ORDER BY a.fetched_at,a.id`,
  )
  .all(from, to);
db.close();
const cache = ".wrangler/h7-preview";
mkdirSync(cache, { recursive: true });
const stats = {
  deepseekCalls: 0,
  fichaCalls: 0,
  embeddingCalls: 0,
  cacheHits: 0,
  estimatedUSD: 0,
};
let next = 0;
const ai: Client = async (name, input) => {
  const body = JSON.stringify(input);
  const path =
    cache +
    "/" +
    createHash("sha256")
      .update(name + body)
      .digest("hex");
  if (existsSync(path)) {
    stats.cacheHits++;
    return JSON.parse(readFileSync(path, "utf8"));
  }
  const token = process.env.CLOUDFLARE_WORKERS_AI_TOKEN || process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw Error("Set CLOUDFLARE_WORKERS_AI_TOKEN or CLOUDFLARE_API_TOKEN for uncached requests");
  const chat = name === model;
  for (let i = 0; i < 5; i++) {
    await wait(Math.max(0, next - Date.now()));
    next = Date.now() + (chat ? 3400 : 1000);
    if (chat) {
      stats.deepseekCalls++;
      if ((input.messages as { content: string }[])[0].content === SYSTEM)
        stats.fichaCalls++;
    } else stats.embeddingCalls++;
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/8fc393cfb28394d5126b0c756f9af8c4/ai/run/" +
        name,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(60000),
      },
    );
    if (response.status === 429 || response.status >= 500) {
      await wait(5000 * 2 ** i);
      continue;
    }
    if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
    const { result, success } = (await response.json()) as {
      success: boolean;
      result: { usage?: { prompt_tokens: number; completion_tokens: number } };
    };
    if (!success || !result) throw Error("Workers AI returned no result");
    const json = JSON.stringify(result);
    // https://developers.cloudflare.com/workers-ai/platform/pricing/
    // Approximate missing token counts at four characters per token.
    const prompt = result.usage?.prompt_tokens ?? Math.ceil(body.length / 4);
    stats.estimatedUSD +=
      (chat
        ? 0.3 * prompt +
          1.2 * (result.usage?.completion_tokens ?? Math.ceil(json.length / 4))
        : 0.012 * prompt) / 1e6;
    writeFileSync(path + ".tmp", json);
    renameSync(path + ".tmp", path);
    return result;
  }
  throw Error("Workers AI retries exhausted");
};
try {
  const groups = await online(
    ai,
    rows.map((r) => article(r as unknown as Row)),
    [],
    to,
  );
  const result = await reconcile(ai, groups);
  // Seed only. Never reassign existing members or resurrect a merged ID on replay.
  console.log(
    "-- noema-preview-db only. Seed after migration 0016, before enabling refresh.",
  );
  for (const { sql, values } of writes(result, to)) {
    if (!sql.startsWith("INSERT")) continue;
    let index = 0;
    console.log(
      sql.replace(/DO UPDATE SET .*/, "DO NOTHING").replace(/\?/g, () => {
        const v = values[index++];
        if (v instanceof Uint8Array)
          return "X'" + Buffer.from(v).toString("hex") + "'";
        if (typeof v === "string") return "'" + v.replaceAll("'", "''") + "'";
        return v === null ? "NULL" : String(v);
      }) + ";",
    );
  }
} finally {
  console.error(JSON.stringify(stats));
}
