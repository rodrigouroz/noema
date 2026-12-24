import {
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  EDITORIAL,
  SYNTHESIS_PROMPT_VERSION,
  synthesizeCluster,
  inference,
  synthesisReason,
  ProviderError,
  type Inference,
  type Edition,
  type EvidenceLedger,
} from "../src/prompts/neutral-synthesis";
import { ProviderTimeout, TimeBudgetExhausted } from "../src/pipeline/deadline";
import { EvidenceError } from "../src/prompts/evidence";
import type { SourceArticle } from "../src/prompts/evidence";
import { controls } from "./controls";
import { verifyEdition } from "../src/prompts/neutral-synthesis";

type Case = {
  id: string;
  articles: SourceArticle[];
  undatedFragments?: boolean;
  control?: ReturnType<typeof controls>[number]["control"];
};
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
function corpus(): Case[] {
  const root = "experimentos/sintesis-astra/";
  const data = read(root + "prod-clusters-3plus.json");
  const ids = new Set<string>(
    readFileSync(root + "piloto-fase1/llamadas.jsonl", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).caso),
  );
  const cases = Array.from(ids, (id) => ({
    id,
    articles: data.articles.filter((a: { cluster_id: string }) =>
      a.cluster_id.startsWith(id),
    ),
  }));
  if (
    cases.length !== 16 ||
    cases.reduce((n, c) => n + c.articles.length, 0) !== 103
  )
    throw Error("Unexpected corpus");
  return cases;
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const [mode, path, source, filter] = process.argv.slice(2);
const cases: Case[] =
  source === "controls"
    ? controls()
    : source && source !== "corpus"
      ? read(source)
      : corpus();
const selected = filter ? cases.filter((c) => c.id.startsWith(filter)) : cases;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (
  !["--live", "--replay"].includes(mode) ||
  !path ||
  !selected.length ||
  selected.length > 16 ||
  selected.some((c) => !/^[\w.-]{1,80}$/.test(c.id) || !c.articles.length)
)
  throw Error("Usage: --replay|--live <directory> [corpus|source.json] [id]");
const live = mode === "--live";
if (
  new Set(selected.map((c) => c.id)).size !== selected.length ||
  selected.some((c) => c.id === "config")
)
  throw Error("Duplicate or reserved case ID");
if (
  !live &&
  read(join(path, "config.json")).inputs !== hash(JSON.stringify(selected))
)
  throw Error("Input mismatch");
if (live) {
  if (!account?.match(/^[a-f0-9]{32}$/) || !token)
    throw Error("Missing authorized Cloudflare credentials");
  mkdirSync(path, { recursive: false, mode: 0o700 });
  const code = hash(
    [
      "src/prompts/evidence.ts",
      "src/prompts/contrast.ts",
      "src/prompts/account.ts",
      "src/prompts/claims.ts",
      "src/prompts/measurements.ts",
      "src/prompts/neutral-synthesis.ts",
      "src/pipeline/deadline.ts",
      "scripts/evaluate.ts",
    ]
      .map((file) => readFileSync(file, "utf8"))
      .join("\n"),
  );
  writeFileSync(
    join(path, "config.json"),
    JSON.stringify(
      {
        version: SYNTHESIS_PROMPT_VERSION,
        ...EDITORIAL,
        code,
        inputs: hash(JSON.stringify(selected)),
        date: new Date(),
      },
      null,
      2,
    ),
    { flag: "wx" },
  );
}
let calls = 0,
  accepted = 0,
  count = 0,
  neurons = 0;
for (const c of selected) {
  const rawPath = join(path, c.id + ".jsonl");
  if (live) writeFileSync(rawPath, "", { flag: "wx", mode: 0o600 });
  const raw = live
    ? []
    : readFileSync(rawPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((s) => JSON.parse(s));
  const start = Date.now();
  let edition: Edition | undefined, reason: string | undefined;
  let ledger: EvidenceLedger | undefined;
  const retries: string[] = [];
  const run = async (req: Inference) => {
    const key = hash(JSON.stringify(req));
    const t = Date.now();
    const capture = (record: Record<string, unknown>) =>
      appendFileSync(
        rawPath,
        JSON.stringify({
          stage: req.stage,
          key,
          model: req.model,
          ms: Date.now() - t,
          ...record,
        }) + "\n",
        { mode: 0o600 },
      );
    calls++;
    if (!live) {
      const response = raw.shift();
      if (!response || response.key !== key) throw new Error("Replay mismatch");
      if (response.error) {
        if (response.error === "Provider timeout") throw new ProviderTimeout();
        if (response.error === "Run deadline") throw new TimeBudgetExhausted();
        if (response.error === "Truncated answer")
          throw new EvidenceError(response.error);
        throw new ProviderError(response.error);
      }
      neurons += response.usage?.neurons ?? 0;
      return response.output;
    }
    let record: Record<string, unknown> = {};
    const ai = {
      run: async (
        model: string,
        input: unknown,
        opts: { signal: AbortSignal },
      ) => {
        const r = await fetch(
          "https://api.cloudflare.com/client/v4/accounts/" +
            account +
            "/ai/run/" +
            model,
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(input),
            signal: opts.signal,
            redirect: "error",
          },
        );
        if (!r.ok) throw new ProviderError("Provider HTTP " + r.status);
        const data = (await r.json()) as {
          result: {
            response?: unknown;
            usage?: { neurons?: number };
            choices?: {
              finish_reason?: string;
              message?: { content?: string };
            }[];
          };
        };
        const output =
          data.result?.response ?? data.result?.choices?.[0]?.message?.content;
        if (output === undefined) throw new ProviderError("Missing response");
        neurons += data.result.usage?.neurons ?? 0;
        record = {
          output,
          usage: data.result.usage,
          finish: data.result.choices?.[0]?.finish_reason,
        };
        return data.result;
      },
    } as unknown as Ai;
    try {
      return await inference(ai, start + 210000)(req);
    } catch (e) {
      record.error = synthesisReason(e);
      throw e;
    } finally {
      capture(record);
    }
  };
  try {
    if (c.control) await verifyEdition(c.control.draft, c.control.input, run);
    else
      edition = await synthesizeCluster(
        c.articles,
        run,
        (why) => retries.push(why),
        (value) => {
          ledger = value;
        },
        c.undatedFragments ? "undated-fragments" : "required",
      );
    accepted++;
  } catch (e) {
    if (!live && e instanceof Error && e.message === "Replay mismatch") throw e;
    reason = synthesisReason(e);
  }
  if (!live && raw.length) throw Error("Unused capture");
  count += c.articles.length;
  const result = {
    id: c.id,
    version: SYNTHESIS_PROMPT_VERSION,
    retries,
    dates: c.undatedFragments ? "undated-fragments" : "required",
    ledger,
    reason,
    edition,
    deterministic: c.control?.failure,
  };
  const file = join(path, c.id + ".json");
  if (live)
    writeFileSync(file, JSON.stringify(result, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  else if (JSON.stringify(read(file)) !== JSON.stringify(result))
    throw Error("Replay changed");
  console.log(
    JSON.stringify({
      case: c.id,
      deterministic: c.control?.failure,
      ms: Date.now() - start,
      retries,
      reason,
      headline: edition?.headline,
      articles: c.articles.length,
    }),
  );
}
console.log(
  JSON.stringify({
    mode,
    count,
    cases: selected.length,
    accepted,
    calls,
    neurons,
  }),
);
