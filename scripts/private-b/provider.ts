import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  EDITORIAL,
  ProviderError,
  isTransient,
  synthesisReason,
} from "../../src/prompts/neutral-synthesis";
import {
  ProviderTimeout,
  TimeBudgetExhausted,
  within,
} from "../../src/pipeline/deadline";
import { EvidenceError } from "../../src/prompts/evidence";
import { hash } from "./transport";
import { limits, type GenerateB, type RequestB } from "./structured";

export interface Capture {
  key: string;
  stage: RequestB["stage"];
  model: string;
  at: string;
  ms: number;
  input: RequestB["input"];
  status?: number;
  error?: string;
  blocked?: boolean;
  estimate: number;
  finish?: string;
  output?: unknown;
  usage?: {
    neurons?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}
export const ceiling = 35000;
export const cost = (row: Pick<Capture, "usage" | "estimate">) =>
  row.usage?.neurons ?? row.estimate;
function estimated(input: RequestB["input"], usage?: Capture["usage"]) {
  const bytes = Buffer.byteLength(JSON.stringify(input)) + 180;
  return (
    ((usage?.prompt_tokens ?? bytes) * 27273 +
      (usage?.completion_tokens ?? input.max_completion_tokens) * 109091) /
    1e6
  );
}
function valid(request: RequestB) {
  const { input, model, stage } = request;
  if (
    model !== EDITORIAL.extractor ||
    model !== "@cf/deepseek-ai/deepseek-v4.1-flash-1214" ||
    input.reasoning_effort !== "none" ||
    input.temperature !== 0 ||
    !Object.hasOwn(limits, stage) ||
    input.max_completion_tokens !== limits[stage] ||
    input.messages.length !== 1 ||
    input.messages[0].role !== "user" ||
    Buffer.byteLength(JSON.stringify(input)) > 115000
  )
    throw new ProviderError("Unexpected parameters");
}

export function replay(
  records: Pick<Capture, "key" | "stage" | "error" | "output">[],
) {
  const pending = [...records];
  const generate: GenerateB = async (request) => {
    valid(request);
    const key = hash(JSON.stringify(request));
    const idx = pending.findIndex(
      (row) => row.key === key && row.stage === request.stage,
    );
    if (idx < 0) throw Error("Replay mismatch: " + request.stage);
    const [row] = pending.splice(idx, 1);
    if (row.error === "Provider timeout") throw new ProviderTimeout();
    if (row.error === "Run deadline") throw new TimeBudgetExhausted();
    if (row.error === "Truncated answer") throw new EvidenceError(row.error);
    if (row.error) throw new ProviderError(row.error);
    return structuredClone(row.output);
  };
  return {
    generate,
    finish() {
      if (pending.length) throw Error("Unused captures");
    },
  };
}

export function session() {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!id || !/^[0-9a-f]{32}$/.test(id)) throw Error("Missing account");
  const wrangler = fileURLToPath(
    new URL("../../node_modules/.bin/wrangler", import.meta.url),
  );
  let token: unknown;
  try {
    const raw = execFileSync(wrangler, ["auth", "token", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30000,
    });
    token = JSON.parse(raw).token;
  } catch {
    throw Error("Wrangler session unavailable");
  }
  if (typeof token !== "string" || !token || /\s/.test(token))
    throw Error("Wrangler session unavailable");
  return (request: RequestB, signal: AbortSignal) => {
    valid(request);
    return fetch(
      "https://api.cloudflare.com/client/v4/accounts/" +
        id +
        "/ai/run/" +
        request.model,
      {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request.input),
      },
    );
  };
}

// One pool per trial. Reserve the worst-case estimate for both concurrent requests.
export function provider(send: ReturnType<typeof session>, spent = 0) {
  if (!Number.isFinite(spent) || spent < 0) throw Error("Invalid spend");
  let pending = 0;
  return (record: (row: Capture) => void, deadline: number): GenerateB =>
    async (request) => {
      valid(request);
      const { stage, input, model } = request;
      const start = Date.now(),
        estimate = estimated(input);
      const row: Capture = {
        at: new Date(start).toISOString(),
        stage,
        input,
        model,
        key: hash(JSON.stringify(request)),
        estimate,
        ms: 0,
      };
      if (spent + pending + estimate > ceiling) {
        record({ ...row, blocked: true, error: "Budget limit", estimate: 0 });
        throw new ProviderError("Budget limit");
      }
      pending += estimate;
      try {
        return await within(deadline, EDITORIAL.callMs, async (signal) => {
          const res = await send(request, signal);
          row.status = res.status;
          if (!res.ok) {
            await res.body?.cancel();
            throw new ProviderError("Provider HTTP " + res.status);
          }
          const json = (await res.json()) as {
            result?: {
              response?: unknown;
              usage?: Capture["usage"];
              choices?: {
                finish_reason?: string;
                message?: { content?: string };
              }[];
            };
          };
          const result = json.result,
            first = result?.choices?.[0];
          row.usage = result?.usage;
          row.output = result?.response ?? first?.message?.content;
          row.finish = first?.finish_reason;
          if (row.finish === "length")
            throw new EvidenceError("Truncated answer");
          if (row.output === null || row.output === undefined)
            throw new ProviderError("Missing response");
          return row.output;
        });
      } catch (error) {
        const failure =
          isTransient(error) || error instanceof EvidenceError
            ? error
            : new ProviderError("Generation failed");
        row.error = synthesisReason(failure);
        throw failure;
      } finally {
        row.ms = Date.now() - start;
        row.estimate = estimated(input, row.usage);
        pending -= estimate;
        spent += cost(row);
        record(row);
      }
    };
}
