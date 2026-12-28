import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { parseCard } from "../src/cards/card";
import { instruction, type inputFor } from "../src/cards/model";

const SPEND_CAP_USD = 0.22;
const MAX_TOKENS = 850;
const OUT = ".wrangler/phase1-benchmark-v2";
const RSS = ".wrangler/phase1-rss.json";
const account =
  process.env.CLOUDFLARE_ACCOUNT_ID ?? "8fc393cfb28394d5126b0c756f9af8c4";

const models = [
  {
    slug: "deepseek-v4.1",
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    priceIn: 0.3,
    priceOut: 1.2,
    template: { thinking: false },
    reasoning_effort: "none",
  },
  {
    slug: "gemma-4-26b",
    id: "@cf/google/gemma-4-26b-a4b-it",
    priceIn: 0.1,
    priceOut: 0.3,
    template: { enable_thinking: false, thinking: false },
  },
  {
    slug: "mistral-small-3.1",
    id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    priceIn: 0.351,
    priceOut: 0.555,
  },
  {
    slug: "llama-3.3-70b",
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    priceIn: 0.293,
    priceOut: 2.253,
  },
];

type Sample = {
  outlet: string;
  source_url: string;
  input: ReturnType<typeof inputFor>;
};
type Model = (typeof models)[number];
type Result = {
  response?: unknown;
  choices?: {
    finish_reason?: string;
    message: { content: unknown; reasoning_content?: string };
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
};

function wranglerToken() {
  const config = readFileSync(
    `${homedir()}/Library/Preferences/.wrangler/config/default.toml`,
    "utf8",
  );
  return config.match(/oauth_token\s*=\s*"([^"]+)"/)?.[1];
}

function emptyObject(raw: unknown) {
  if (typeof raw === "string")
    return /^(?:\{\s*\}|```(?:json)?\s*\{\s*\}\s*```)$/i.test(raw.trim());
  return (
    raw !== null &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    !Object.keys(raw).length
  );
}

const { values } = parseArgs({
  options: {
    input: { type: "string" },
    models: { type: "string" },
    smoke: { type: "boolean" },
  },
});
const requested = values.models?.split(",");
if (requested?.some((slug) => !models.some((m) => m.slug === slug)))
  throw Error("Modelo desconocido en --models");
const selected = models.filter((m) => !requested || requested.includes(m.slug));
const path =
  values.input ?? (existsSync(RSS) ? RSS : `../phase1-benchmark/${RSS}`);
const samples: Sample[] = JSON.parse(readFileSync(path, "utf8"));
if (
  !Array.isArray(samples) ||
  !samples.length ||
  samples.some((s) => typeof s.input?.text !== "string")
)
  throw Error(`Muestra RSS inválida: ${path}`);
const dataset = createHash("sha256")
  .update(instruction)
  .update(JSON.stringify(samples))
  .digest("hex");
const token = process.env.CLOUDFLARE_API_TOKEN ?? wranglerToken();
if (!token) throw Error("Falta el token de Cloudflare");

let spent = 0;
async function summarize(model: Model, sample: Sample) {
  const body = JSON.stringify({
    messages: [
      { role: "system", content: instruction },
      { role: "user", content: JSON.stringify(sample.input) },
    ],
    temperature: 0,
    max_tokens: MAX_TOKENS,
    response_format: { type: "json_object" },
    chat_template_kwargs: model.template,
    reasoning_effort: model.reasoning_effort,
  });
  const cost = (input: number, output: number) =>
    (input * model.priceIn + output * model.priceOut) / 1e6;
  // Reserve one token per UTF-8 byte plus chat overhead. Keep the reserve on missing usage.
  const reserve = cost(Buffer.byteLength(body) + 1024, MAX_TOKENS);
  if (spent + reserve > SPEND_CAP_USD) return null;

  const start = Date.now();
  let result: Result | undefined;
  let error: string | undefined;
  let httpStatus = 0;
  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model.id}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(90_000),
      },
    );
    httpStatus = res.status;
    if (httpStatus === 401 || httpStatus === 403)
      throw Error(
        `HTTP ${httpStatus}: verificá el token de Cloudflare y los permisos de la cuenta.`,
      );
    const text = await res.text();
    let json: {
      success: boolean;
      result?: Result;
      errors?: unknown;
    };
    try {
      json = JSON.parse(text);
    } catch {
      throw Error(`HTTP ${res.status}: respuesta no JSON`);
    }
    if (!res.ok || !json?.success || !json.result)
      throw Error(
        `HTTP ${res.status}: ${JSON.stringify(json?.errors ?? json)}`,
      );
    result = json.result;
  } catch (e) {
    if (httpStatus === 401 || httpStatus === 403) throw e;
    error = String(e);
  }
  const latency_ms = Date.now() - start;
  const choice = result?.choices?.[0];
  const raw = choice?.message?.content ?? result?.response ?? null;
  const parsed = parseCard(raw);
  const status = error
    ? "error"
    : parsed
      ? "valid"
      : emptyObject(raw)
        ? "empty"
        : "invalid";
  const { prompt_tokens: input = 0, completion_tokens: output = -1 } =
    result?.usage ?? {};
  const measured =
    Number.isSafeInteger(input) &&
    input > 0 &&
    Number.isSafeInteger(output) &&
    output >= 0;
  const reserved = !measured && !(httpStatus >= 400 && httpStatus < 500);
  const est_usd = measured ? cost(input, output) : reserved ? reserve : 0;
  spent += est_usd;
  return {
    dataset,
    model: model.slug,
    outlet: sample.outlet,
    source_url: sample.source_url,
    raw,
    finish_reason: choice?.finish_reason ?? null,
    reasoning_chars: choice?.message?.reasoning_content?.length ?? 0,
    parsed,
    status,
    error,
    latency_ms,
    in_tokens: measured ? input : 0,
    out_tokens: measured ? output : 0,
    est_usd,
    reserved,
  };
}

mkdirSync(OUT, { recursive: true });
type Summary = NonNullable<Awaited<ReturnType<typeof summarize>>>;
const rows: (Summary & { article_index: number })[] = [];
const file = `${OUT}/${values.smoke ? "smoke-" : ""}summaries.json`;
const prior: typeof rows =
  requested && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const retained = prior.filter(
  (row) => row.dataset === dataset && !requested?.includes(row.model),
);
const batch = values.smoke ? samples.slice(0, 1) : samples;
run: for (const model of selected) {
  for (const [article_index, sample] of batch.entries()) {
    const row = await summarize(model, sample);
    if (!row) {
      console.error(
        `Tope de USD ${SPEND_CAP_USD}: se detuvo antes de la próxima llamada.`,
      );
      process.exitCode = 1;
      break run;
    }
    rows.push({ article_index, ...row });
    writeFileSync(file, JSON.stringify([...retained, ...rows], null, 2));
  }
}

console.table(
  selected.map(({ slug }) => {
    const group = rows.filter((row) => row.model === slug);
    const count = (status: string) =>
      group.filter((row) => row.status === status).length;
    const ms = group.map((row) => row.latency_ms).sort((a, b) => a - b);
    const sum = (key: "latency_ms" | "in_tokens" | "out_tokens" | "est_usd") =>
      group.reduce((total, row) => total + row[key], 0);
    return {
      modelo: slug,
      válidas: count("valid"),
      vacías: count("empty"),
      estructurales: count("invalid"),
      errores: count("error"),
      media_ms: ms.length ? Math.round(sum("latency_ms") / ms.length) : null,
      p50_ms: ms[Math.ceil(ms.length * 0.5) - 1],
      p95_ms: ms[Math.ceil(ms.length * 0.95) - 1],
      entrada: sum("in_tokens"),
      salida: sum("out_tokens"),
      USD: sum("est_usd").toFixed(6),
    };
  }),
);
console.log(`Total estimado (incluye reservas): USD ${spent.toFixed(6)}`);
