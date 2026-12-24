import fs from "node:fs";
import path from "node:path";
import { buildPrompt, responseFormat, auditRaw } from "./validate.mjs";

const ACCOUNT_ID = "8fc393cfb28394d5126b0c756f9af8c4";
const TOKEN = process.env.CLOUDFLARE_WORKERS_AI_TOKEN;
const MAX_CALLS = 300;
const DIR = path.dirname(new URL(import.meta.url).pathname);
const RAW_DIR = path.join(DIR, "raw");
const LOG_FILE = path.join(DIR, "llamadas.jsonl");
const DATA_FILE = path.join(DIR, "..", "prod-clusters-3plus.json");

const TARGET_CLUSTER_PREFIXES = [
  "6692d760",
  "2754aecc",
  "aafb829e",
  "f48edad7",
  "c26acb22",
  "dcf173e8",
  "911d6b30",
  "27817b2c",
  "7c48c59d",
  "fd9c5ee4",
];

const CONFIGS = {
  "deepseek-v4.1-nothink": {
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    priceIn: 0.3,
    priceOut: 1.2,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      max_tokens: 4096,
      temperature: 0,
      chat_template_kwargs: { thinking: false },
    }),
  },
  "gpt-oss-120b": {
    id: "@cf/openai/gpt-oss-120b",
    priceIn: 0.35,
    priceOut: 0.75,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      response_format: responseFormat,
      max_tokens: 4096,
      temperature: 0,
    }),
  },
  "mistral-small-3.1": {
    id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    priceIn: 0.351,
    priceOut: 0.555,
    buildBody: (prompt) => ({
      prompt,
      response_format: responseFormat,
      max_tokens: 4096,
      temperature: 0,
    }),
  },
  "llama-3.3-70b-noschema": {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    priceIn: 0.293,
    priceOut: 2.253,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      max_tokens: 2048,
      temperature: 0,
    }),
  },
  "gemma-4-26b-nothink": {
    id: "@cf/google/gemma-4-26b-a4b-it",
    priceIn: 0.1,
    priceOut: 0.3,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      max_tokens: 4096,
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false, thinking: false },
    }),
  },
  "glm-4.7-flash-nothink": {
    id: "@cf/zai-org/glm-4.7-flash",
    priceIn: 0.0605,
    priceOut: 0.4,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      max_tokens: 4096,
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false, thinking: false },
    }),
  },
  "qwen3.8-27b-nothink": {
    id: "@cf/qwen/qwen3.8-27b",
    priceIn: 0.45,
    priceOut: 3.2,
    buildBody: (prompt) => ({
      messages: [{ role: "user", content: prompt }],
      max_tokens: 4096,
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false, thinking: false },
    }),
  },
};

function callCount() {
  if (!fs.existsSync(LOG_FILE)) return 0;
  return fs.readFileSync(LOG_FILE, "utf8").split("\n").filter((l) => l.trim()).length;
}

function loadClusters() {
  const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  return TARGET_CLUSTER_PREFIXES.map((pref) => {
    const c = data.clusters.find((x) => x.id.startsWith(pref));
    const articles = data.articles
      .filter((a) => a.cluster_id === c.id)
      .map((a) => ({ url: a.url, source_id: a.source_id, title: a.title, excerpt: a.excerpt ?? "" }));
    return { prefix: pref, id: c.id, status: c.status, articles };
  });
}

function extractText(result) {
  if (result == null) return { text: null, shape: "null", reasoning_len: 0, finish_reason: null };
  if (typeof result === "string") return { text: result, shape: "string", reasoning_len: 0, finish_reason: null };
  if ("response" in result && result.response !== undefined && result.response !== null) {
    return {
      text: result.response,
      shape: typeof result.response === "object" ? "response_obj" : "response_str",
      reasoning_len: 0,
      finish_reason: null,
    };
  }
  const ch = result.choices?.[0];
  if (ch?.message) {
    const r = ch.message.reasoning_content ?? ch.message.reasoning ?? "";
    return {
      text: ch.message.content ?? null,
      shape: "choices_message_content",
      reasoning_len: String(r).length,
      finish_reason: ch.finish_reason ?? null,
    };
  }
  return { text: null, shape: "unknown", reasoning_len: 0, finish_reason: null };
}

async function runOne(slug, cfg, cluster) {
  const fp = path.join(RAW_DIR, `${slug}__${cluster.prefix}__a1.json`);
  if (fs.existsSync(fp)) {
    const cached = JSON.parse(fs.readFileSync(fp, "utf8"));
    return cached;
  }
  if (callCount() >= MAX_CALLS) throw new Error("Budget exceeded");
  const prompt = buildPrompt(cluster.articles);
  const body = cfg.buildBody(prompt);
  const t0 = Date.now();
  let status = 0, data = null, err = null;
  try {
    const r = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${cfg.id}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      },
    );
    status = r.status;
    data = await r.json();
  } catch (e) {
    err = String(e?.message ?? e);
  }
  const latency_ms = Date.now() - t0;
  const ok = Boolean(data?.success && status >= 200 && status < 300);
  const ext = ok ? extractText(data.result) : { text: null, shape: "api_error", reasoning_len: 0, finish_reason: null };
  const u = data?.result?.usage ?? {};
  const inTok = u.prompt_tokens ?? u.input_tokens ?? null;
  const outTok = u.completion_tokens ?? u.output_tokens ?? null;
  const audit = ok && ext.text != null ? auditRaw(ext.text, cluster.articles) : null;
  const estUsd = inTok != null && outTok != null ? (inTok * cfg.priceIn + outTok * cfg.priceOut) / 1e6 : null;
  const estNeurons = estUsd != null ? (estUsd / 0.011) * 1000 : null;

  const meta = {
    ts: new Date().toISOString(),
    slug,
    model: cfg.id,
    cluster: cluster.prefix,
    attempt: 1,
    http_status: status,
    ok,
    latency_ms,
    input_tokens: inTok,
    output_tokens: outTok,
    total_tokens: inTok != null && outTok != null ? inTok + outTok : null,
    est_usd: estUsd,
    est_neurons: estNeurons,
    shape: ext.shape,
    reasoning_len: ext.reasoning_len,
    finish_reason: ext.finish_reason,
    parsed_strict: audit?.parsed_strict ?? false,
    parsed_stripped: audit?.parsed_stripped ?? false,
    schema_ok: audit?.schema_ok ?? false,
    exact_ok: audit?.exact_ok ?? false,
    exact_reason: audit?.exact_ok ? null : (audit?.exact_reason ?? err ?? JSON.stringify(data?.errors ?? []).slice(0, 200)),
    verbatim_12_count: audit?.verbatim_12?.length ?? 0,
    max_run_len: audit?.max_run_len ?? 0,
  };
  fs.appendFileSync(LOG_FILE, JSON.stringify(meta) + "\n");
  const saved = { meta, extracted_text: ext.text, reasoning_len: ext.reasoning_len, finish_reason: ext.finish_reason, usage: u, audit };
  fs.writeFileSync(fp, JSON.stringify(saved, null, 2));
  return saved;
}

const slugs = (process.argv[2] ?? "").split(",").filter(Boolean);
const conc = Number(process.argv[3] ?? 4);
const clusters = loadClusters();

for (const slug of slugs) {
  const cfg = CONFIGS[slug];
  if (!cfg) throw new Error("Unknown slug: " + slug);
  console.log(`\n=== ${slug} (${cfg.id}) | used=${callCount()}/${MAX_CALLS} ===`);
  let idx = 0;
  async function worker() {
    while (idx < clusters.length) {
      const c = clusters[idx++];
      const r = await runOne(slug, cfg, c);
      const m = r.meta ?? r;
      const lat = m.latency_ms ?? r.latency_ms;
      const ok = r.audit?.exact_ok ?? m.exact_ok ?? false;
      const reason = ok ? "OK" : (r.audit?.exact_reason ?? m.exact_reason ?? "fail");
      const maxRun = r.audit?.max_run_len ?? m.max_run_len ?? 0;
      const inT = m.input_tokens ?? r.usage?.prompt_tokens ?? "?";
      const outT = m.output_tokens ?? r.usage?.completion_tokens ?? "?";
      console.log(`${slug.padEnd(23)} ${c.prefix} | ${String(lat).padStart(6)}ms | in=${String(inT).padStart(4)} out=${String(outT).padStart(4)} | ok=${String(ok).padEnd(5)} | maxRun=${String(maxRun).padStart(2)} | ${reason}`);
    }
  }
  await Promise.all(Array.from({ length: conc }, worker));
}
console.log(`\nDONE. Calls used: ${callCount()}/${MAX_CALLS}`);
