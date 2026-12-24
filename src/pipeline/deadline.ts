import type { Env } from "../env";

export class ProviderTimeout extends Error {}
export class TimeBudgetExhausted extends Error {}

// Stop waiting even if a provider ignores AbortSignal. Only the caller may
// write to D1, after it has a result and rechecked the lease and revision.
export async function within<T>(
  deadline: number,
  maxMs: number,
  work: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  const ms = Math.min(maxMs, deadline - Date.now());
  if (ms <= 0) throw new TimeBudgetExhausted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent?.aborted) throw new ProviderTimeout();
  parent?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    const result = await Promise.race([
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          "abort",
          () => reject(new ProviderTimeout()),
          { once: true },
        );
      }),
      work(controller.signal),
    ]);
    if (Date.now() >= deadline) throw new TimeBudgetExhausted();
    return result;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}

// Keep simulation, production and the legacy Vectorize path on the same clock.
// The dedicated synthesis deadline is applied separately to the original AI.
export function boundedProviders(env: Env, deadline: number): Env {
  const { AI, VECTORIZE } = env;
  return {
    ...env,
    AI:
      AI &&
      ({
        run: (
          model: string,
          input: Record<string, unknown>,
          opts?: { signal?: AbortSignal },
        ) =>
          within(
            deadline,
            model.includes("llama-3.1-8b") ? 5_000 : 10_000,
            (signal) => AI.run(model, input, { ...opts, signal }),
            opts?.signal,
          ),
      } as Ai),
    VECTORIZE:
      VECTORIZE &&
      ({
        query: (...args: Parameters<VectorizeIndex["query"]>) =>
          within(deadline, 8_000, () => VECTORIZE.query(...args)),
        upsert: (...args: Parameters<VectorizeIndex["upsert"]>) =>
          within(deadline, 8_000, () => VECTORIZE.upsert(...args)),
      } as VectorizeIndex),
  };
}
