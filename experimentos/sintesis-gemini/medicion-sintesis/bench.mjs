import fs from "node:fs";
import path from "node:path";
import {
  buildPrompt,
  buildRetryPrompt,
  responseFormat,
  auditRaw,
} from "./validate.mjs";

const ACCOUNT_ID = "8fc393cfb28394d5126b0c756f9af8c4";
const TOKEN = process.env.CLOUDFLARE_WORKERS_AI_TOKEN;
const MAX_CALLS = 300;
const DIR = path.dirname(new URL(import.meta.url).pathname);
const RAW_DIR = path.join(DIR, "raw");
const LOG_FILE = path.join(DIR, "llamadas.jsonl");
const DATA_FILE = path.join(DIR, "..", "prod-clusters-3plus.json");

fs.mkdirSync(RAW_DIR, { recursive: true });

if (!TOKEN) {
  console.error("CLOUDFLARE_WORKERS_AI_TOKEN is not set");
  process.exit(1);
}

const TARGET_CLUSTER_PREFIXES = [
  "6692d760", // Insfrán (failed, Verbatim 6x)
  "2754aecc", // AySA (failed, Verbatim 3x)
  "aafb829e", // AySA (failed, Verbatim 3x)
  "f48edad7", // Cuba (failed, Verbatim 3x)
  "c26acb22", // bono ANSES (pending, Verbatim/Unknown URL/Invalid JSON)
  "dcf173e8", // dólar martes (failed, Gen failed/Insuff/Verbatim)
  "911d6b30", // YPF RIGI (failed, Invalid JSON/Gen failed/Verbatim)
  "27817b2c", // cabotaje (pending, Insuff 3x/Verbatim/Gen failed)
  "7c48c59d", // dólar hoy (pending, Gen failed/Insuff/Invalid JSON)
  "fd9c5ee4", // Presupuesto 2027 (ready, Missing tones/Verbatim/Gen/Invalid JSON)
];

// Cloudflare Workers AI pricing (USD per 1M tokens) from models/search API response
export const MODEL_CONFIGS = {
  "llama-3.3-70b": {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    mode: "prompt",
    useJsonSchema: true,
    priceIn: 0.293,
    priceOut: 2.253,
    maxTokens: 4096,
  },
  "llama-4-scout": {
    id: "@cf/meta/llama-4-scout-17b-16e-instruct",
    mode: "prompt",
    useJsonSchema: true,
    priceIn: 0.27,
    priceOut: 0.85,
    maxTokens: 4096,
  },
  "mistral-small-3.1": {
    id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    mode: "prompt",
    useJsonSchema: true,
    priceIn: 0.351,
    priceOut: 0.555,
    maxTokens: 4096,
  },
  "gemma-4-26b": {
    id: "@cf/google/gemma-4-26b-a4b-it",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.1,
    priceOut: 0.3,
    maxTokens: 4096,
  },
  "gpt-oss-120b": {
    id: "@cf/openai/gpt-oss-120b",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.35,
    priceOut: 0.75,
    maxTokens: 4096,
  },
  "gpt-oss-20b": {
    id: "@cf/openai/gpt-oss-20b",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.2,
    priceOut: 0.3,
    maxTokens: 4096,
  },
  "qwen3.8-27b": {
    id: "@cf/qwen/qwen3.8-27b",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.45,
    priceOut: 3.2,
    maxTokens: 4096,
  },
  "glm-4.7-flash": {
    id: "@cf/zai-org/glm-4.7-flash",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.0605,
    priceOut: 0.4,
    maxTokens: 4096,
  },
  "deepseek-v4.1-flash": {
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.3,
    priceOut: 1.2,
    maxTokens: 4096,
  },
  "granite-4.0-micro": {
    id: "@cf/ibm-granite/granite-4.0-h-micro",
    mode: "messages",
    useJsonSchema: true,
    priceIn: 0.017,
    priceOut: 0.112,
    maxTokens: 4096,
  },
};

function callCount() {
  if (!fs.existsSync(LOG_FILE)) return 0;
  return fs
    .readFileSync(LOG_FILE, "utf8")
    .split("\n")
    .filter((l) => l.trim()).length;
}

function appendLog(entry) {
  fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n");
}

function loadClusters() {
  const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const artsByC = new Map();
  for (const a of data.articles) {
    if (!artsByC.has(a.cluster_id)) artsByC.set(a.cluster_id, []);
    artsByC.get(a.cluster_id).push({
      url: a.url,
      source_id: a.source_id,
      title: a.title,
      excerpt: a.excerpt ?? "",
    });
  }
  return TARGET_CLUSTER_PREFIXES.map((pref) => {
    const c = data.clusters.find((x) => x.id.startsWith(pref));
    if (!c) throw new Error("Missing cluster " + pref);
    return {
      prefix: pref,
      id: c.id,
      status: c.status,
      source_count: c.source_count,
      canonical_headline: c.canonical_headline,
      articles: artsByC.get(c.id) ?? [],
    };
  });
}

function extractText(result) {
  if (result == null) return { text: null, shape: "null" };
  if (typeof result === "string") return { text: result, shape: "string" };
  if ("response" in result && result.response !== undefined && result.response !== null) {
    return {
      text: result.response,
      shape: typeof result.response === "object" ? "response_obj" : "response_str",
    };
  }
  const choice = result.choices?.[0];
  if (choice?.message?.content !== undefined) {
    return {
      text: choice.message.content,
      shape: "choices_message_content",
      reasoning: choice.message.reasoning_content ?? choice.message.reasoning ?? null,
      finish_reason: choice.finish_reason ?? null,
    };
  }
  if (Array.isArray(result.output)) {
    const msg = result.output.find((o) => o.type === "message");
    const txt = msg?.content?.find((c) => c.type === "output_text")?.text;
    if (txt !== undefined) return { text: txt, shape: "responses_api_output" };
  }
  return { text: null, shape: "unknown:" + Object.keys(result).join(",") };
}

function extractUsage(result) {
  const u = result?.usage ?? {};
  const inTok = u.prompt_tokens ?? u.input_tokens ?? null;
  const outTok = u.completion_tokens ?? u.output_tokens ?? null;
  const totalTok = u.total_tokens ?? (inTok != null && outTok != null ? inTok + outTok : null);
  return { input_tokens: inTok, output_tokens: outTok, total_tokens: totalTok, raw_usage: u };
}

function rawPath(slug, prefix, attempt) {
  return path.join(RAW_DIR, `${slug}__${prefix}__a${attempt}.json`);
}

async function callModel(slug, cfg, cluster, attempt, promptText, overrideOpts = {}) {
  const fp = rawPath(slug, cluster.prefix, attempt);
  if (!overrideOpts.force && fs.existsSync(fp)) {
    const cached = JSON.parse(fs.readFileSync(fp, "utf8"));
    return cached;
  }

  const used = callCount();
  if (used >= MAX_CALLS) {
    throw new Error(`Budget exceeded (${used}/${MAX_CALLS})`);
  }

  const mode = overrideOpts.mode ?? cfg.mode;
  const useJsonSchema = overrideOpts.useJsonSchema ?? cfg.useJsonSchema;
  const body =
    mode === "messages"
      ? {
          messages: [{ role: "user", content: promptText }],
          max_tokens: cfg.maxTokens,
          temperature: 0,
        }
      : {
          prompt: promptText,
          max_tokens: cfg.maxTokens,
          temperature: 0,
        };
  if (useJsonSchema) {
    body.response_format = responseFormat;
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${cfg.id}`;
  const t0 = Date.now();
  let httpStatus = 0;
  let data = null;
  let fetchErr = null;
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    httpStatus = resp.status;
    const txt = await resp.text();
    try {
      data = JSON.parse(txt);
    } catch {
      data = { success: false, raw_text: txt.slice(0, 2000) };
    }
  } catch (e) {
    fetchErr = String(e?.message ?? e);
  }
  const latency_ms = Date.now() - t0;

  const ok = Boolean(data?.success && httpStatus >= 200 && httpStatus < 300);
  const extracted = ok ? extractText(data.result) : { text: null, shape: "api_error" };
  const usage = ok ? extractUsage(data.result) : { input_tokens: null, output_tokens: null, total_tokens: null };
  const audit = ok && extracted.text != null ? auditRaw(extracted.text, cluster.articles) : null;

  const estUsd =
    usage.input_tokens != null && usage.output_tokens != null
      ? (usage.input_tokens * cfg.priceIn + usage.output_tokens * cfg.priceOut) / 1_000_000
      : null;
  const neurons = estUsd != null ? estUsd / 0.011 * 1000 : null;

  const logEntry = {
    ts: new Date().toISOString(),
    slug,
    model: cfg.id,
    cluster: cluster.prefix,
    attempt,
    mode,
    useJsonSchema,
    http_status: httpStatus,
    ok,
    latency_ms,
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    total_tokens: usage.total_tokens,
    est_usd: estUsd,
    est_neurons: neurons,
    shape: extracted.shape,
    exact_ok: audit?.exact_ok ?? false,
    exact_reason: audit?.exact_ok
      ? null
      : (audit?.exact_reason ?? (ok ? "Missing response" : fetchErr ?? JSON.stringify(data?.errors ?? []).slice(0, 200))),
    verbatim_12_count: audit?.verbatim_12?.length ?? 0,
    max_run_len: audit?.max_run_len ?? 0,
    error: fetchErr ?? (ok ? null : JSON.stringify(data?.errors ?? data?.raw_text ?? "").slice(0, 300)),
  };
  appendLog(logEntry);

  const saved = {
    meta: logEntry,
    extracted_text: extracted.text,
    reasoning_len: extracted.reasoning ? String(extracted.reasoning).length : 0,
    finish_reason: extracted.finish_reason ?? data?.result?.choices?.[0]?.finish_reason ?? null,
    usage: usage.raw_usage ?? null,
    audit,
    api_errors: ok ? null : (data?.errors ?? data?.raw_text ?? fetchErr),
  };
  if (ok || !overrideOpts.dontCacheError) {
    fs.writeFileSync(fp, JSON.stringify(saved, null, 2));
  }
  return saved;
}

async function runPool(tasks, concurrency = 4) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      results[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return results;
}

function summarize(res) {
  const m = res.meta;
  const a = res.audit;
  return `${m.slug.padEnd(20)} ${m.cluster} a${m.attempt} | ${m.ok ? "HTTP" + m.http_status : "ERR" + m.http_status} | ${String(m.latency_ms).padStart(6)}ms | in=${String(m.input_tokens).padStart(5)} out=${String(m.output_tokens).padStart(5)} | valid=${String(a?.exact_ok ?? false).padEnd(5)} | reason=${m.exact_reason ?? "OK"} | maxRun=${m.max_run_len}`;
}

const cmd = process.argv[2] ?? "status";
const clusters = loadClusters();

if (cmd === "status") {
  console.log(`Calls used: ${callCount()} / ${MAX_CALLS}`);
  console.log(`Clusters loaded: ${clusters.length}`);
  for (const c of clusters) {
    console.log(`  ${c.prefix} | ${c.status.padEnd(7)} | src=${String(c.source_count).padStart(2)} | arts=${String(c.articles.length).padStart(2)} | ${c.canonical_headline.slice(0, 60)}`);
  }
} else if (cmd === "exp1") {
  // Exact production model on all 10 clusters: attempt 1 + retry if failed
  const slug = "llama-3.3-70b";
  const cfg = MODEL_CONFIGS[slug];
  console.log(`Running Exp1 (${slug}) on ${clusters.length} clusters (calls used: ${callCount()}/${MAX_CALLS})`);
  const tasks = clusters.map((c) => async () => {
    const r1 = await callModel(slug, cfg, c, 1, buildPrompt(c.articles));
    console.log(summarize(r1));
    if (r1.meta.ok && r1.audit && !r1.audit.exact_ok) {
      const r2 = await callModel(slug, cfg, c, 2, buildRetryPrompt(c.articles, r1.audit.exact_reason));
      console.log(summarize(r2));
    }
  });
  await runPool(tasks, 3);
  console.log(`Done Exp1. Calls used: ${callCount()}/${MAX_CALLS}`);
} else if (cmd === "pilot") {
  // 1 cluster (aafb829e) across all non-baseline models to verify format
  const c = clusters.find((x) => x.prefix === "aafb829e");
  const slugs = Object.keys(MODEL_CONFIGS).filter((s) => s !== "llama-3.3-70b");
  console.log(`Running pilot on ${c.prefix} for ${slugs.length} models (calls used: ${callCount()}/${MAX_CALLS})`);
  const tasks = slugs.map((slug) => async () => {
    const r = await callModel(slug, MODEL_CONFIGS[slug], c, 1, buildPrompt(c.articles));
    console.log(summarize(r));
  });
  await runPool(tasks, 4);
  console.log(`Done pilot. Calls used: ${callCount()}/${MAX_CALLS}`);
} else if (cmd === "exp2") {
  // Usage: node bench.mjs exp2 slug1,slug2,... [concurrency]
  const slugs = (process.argv[3] ?? "").split(",").filter(Boolean);
  const conc = Number(process.argv[4] ?? 4);
  for (const slug of slugs) {
    const cfg = MODEL_CONFIGS[slug];
    if (!cfg) throw new Error("Unknown slug: " + slug);
    console.log(`\n=== Exp2: ${slug} (${cfg.id}) ===`);
    const tasks = clusters.map((c) => async () => {
      const r = await callModel(slug, cfg, c, 1, buildPrompt(c.articles));
      console.log(summarize(r));
    });
    await runPool(tasks, conc);
  }
  console.log(`\nDone Exp2. Calls used: ${callCount()}/${MAX_CALLS}`);
} else if (cmd === "rerun-noschema") {
  // For models that failed with json_schema or HTTP 400
  const slugs = (process.argv[3] ?? "").split(",").filter(Boolean);
  const clusterPref = process.argv[4] ?? "aafb829e";
  const targetClusters = clusterPref === "all" ? clusters : clusters.filter((c) => c.prefix === clusterPref);
  for (const slug of slugs) {
    const cfg = { ...MODEL_CONFIGS[slug], useJsonSchema: false };
    console.log(`\n=== NoSchema: ${slug} ===`);
    for (const c of targetClusters) {
      const r = await callModel(slug, cfg, c, 1, buildPrompt(c.articles), { force: true, useJsonSchema: false });
      console.log(summarize(r));
    }
  }
  console.log(`Done. Calls used: ${callCount()}/${MAX_CALLS}`);
} else {
  console.error("Unknown cmd:", cmd);
  process.exit(1);
}
