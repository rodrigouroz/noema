// python3 -B scripts/bench-input.py, then npx tsx scripts/bench-h7v3.ts BEFORE (or AFTER)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { online, reconcile } from "../src/clustering/h7v3";
import { isServicio } from "../src/cards/servicio";
import { QWEN, type Article, type Client } from "../src/clustering/features";
import { model } from "../src/cards/model";
import {
  SYS_SUPPORT,
  SYS_TEMA,
  SYS_RECON,
  SYS_ATTACH,
} from "../src/clustering/prompts";

const label = process.argv[2];
if (label !== "BEFORE" && label !== "AFTER")
  throw Error("Expected BEFORE or AFTER");
const dir = ".wrangler/bench",
  root = "/workspace/noema-bench";
const cache = new Map();
for (const file of [
  "round6/h7_deepseek_cache_v3",
  "round6/h7_r2_cache",
  "round7/cache_r7",
  "round8/cache_r8",
  "round9/cache_r9",
]) {
  for (const line of readFileSync(root + "/" + file + ".jsonl", "utf8")
    .trim()
    .split("\n")) {
    const row = JSON.parse(line);
    const answer = row.res ?? row.resp;
    if (answer && !answer.err && !answer.parse_err) cache.set(row.key, answer);
  }
}
const args = [];
for (const day of process.argv[3] === "tune" ? ["30"] : ["30", "29"]) {
  const rows: (Article & { bge: number[][]; qwen: number[][] })[] = JSON.parse(
    readFileSync(dir + "/" + day + ".json", "utf8"),
  );
  const queue = rows.filter(
    (r) => !isServicio(r.title) && r.card.content_type !== "evergreen",
  );
  let calls = 0,
    remote = 0,
    support = 0,
    lex = 0,
    attach = 0,
    recon = 0;
  const ai: Client = async (name, input) => {
    if (name !== model) {
      const row = queue[0];
      if (name === QWEN) {
        queue.shift();
        return { data: row.qwen };
      }
      if ((input.text as string[])[0] !== (row.ficha!.hecho || row.title))
        throw Error("Embedding order");
      return { data: row.bge };
    }
    calls++;
    const messages = input.messages as { content: string }[];
    if (messages[0].content === SYS_SUPPORT) support++;
    if (messages[0].content === SYS_TEMA) lex++;
    if (messages[0].content === SYS_ATTACH) attach++;
    if (messages[0].content === SYS_RECON) recon++;
    const key = createHash("sha256")
      .update(messages.map((m) => m.content).join("||"))
      .digest("hex")
      .slice(0, 24);
    if (cache.has(key)) return { response: cache.get(key) };
    const file = dir + "/" + key;
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
    if (!process.env.CLOUDFLARE_WORKERS_AI_TOKEN)
      throw Error("Missing Workers AI token");
    if (++remote % 10 === 1) console.log(day, { calls, remote });
    for (let i = 0; i < 6; i++) {
      const res = await fetch(
        "https://api.cloudflare.com/client/v4/accounts/8fc393cfb28394d5126b0c756f9af8c4/ai/run/" +
          name,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + process.env.CLOUDFLARE_WORKERS_AI_TOKEN,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(60000),
        },
      );
      if (res.status === 429 || res.status >= 500) {
        await wait(2000 * 2 ** i);
        continue;
      }
      if (!res.ok) throw Error(String(res.status));
      const { result } = (await res.json()) as { result: unknown };
      writeFileSync(file, JSON.stringify(result));
      return result;
    }
    throw Error("Retries exhausted");
  };
  const events = await online(ai, rows);
  const { groups } = await reconcile(ai, events);
  if (label === "AFTER") {
    const topics = new Map<string, typeof groups>();
    for (const g of groups) {
      const list = topics.get(g.tema.id) ?? [];
      list.push(g);
      topics.set(g.tema.id, list);
    }
    const multi = [...topics.values()].filter((gs) => gs.length >= 2);
    const named = multi.filter(
      (gs) => gs[0].tema.title_source_events === gs.length,
    );
    console.log(day, "named", named.length, "of", multi.length);
  }
  const recon_ev: Record<string, string> = {},
    recon_tm: Record<string, string> = {};
  for (const g of groups)
    for (const m of g.members) {
      recon_ev[m.id] = g.id;
      recon_tm[m.id] = g.tema.id;
    }
  if (queue.length) throw Error("Unused embeddings");
  const titles = calls - lex - attach - recon - support;
  console.log(label, day, rows.length, {
    calls,
    remote,
    attach,
    recon,
    lex,
    support,
    titles,
  });
  const path = dir + "/" + label + day + ".json";
  writeFileSync(
    path,
    JSON.stringify({
      recon_ev,
      recon_tm,
      stats: {
        sub_n: rows.length,
        llm_attach_calls: attach,
        recon_calls: recon,
        extra_calls: titles + support,
        r9_calls: lex,
      },
    }),
  );
  for (const l of label === "BEFORE" ? ["BEFORE"] : ["BEFORE", "AFTER"])
    args.push(l, "2026-12-" + day, dir + "/" + l + day + ".json");
}
execFileSync("python3", ["-B", root + "/round9/eval_r9.py", ...args], {
  stdio: "inherit",
});
