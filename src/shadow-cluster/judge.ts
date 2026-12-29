import {
  DEFAULT_GRAY_BAND_CONFIG,
  DEFAULT_JUDGE_MODEL,
  type ClusterEvaluation,
  type GrayBandConfig,
  type JudgeResult,
  type ShadowCard,
} from "./types";

/**
 * Strict Spanish journalistic prompt ported from
 * /workspace/noema-clustering-eval/gemini/run_llm_judge.py
 */
export const JUDGE_SYSTEM_PROMPT =
  "Eres un editor periodístico riguroso que decide si dos fichas de noticias argentinas " +
  "cubren EL MISMO HECHO ESPECÍFICO (mismo evento/acción concreta en el mismo momento), " +
  "y no solo el mismo tema general ni un seguimiento posterior distinto.\n" +
  'Responde SÓLO con JSON válido: {"same_event": true|false, "reason": "breve explicación"}.\n' +
  "Reglas:\n" +
  "- same_event=true: ambos reportes cuentan el mismo hecho/anuncio/incidente/decisión aunque distintos medios agreguen detalles menores o usen otro ángulo.\n" +
  "- same_event=false: es una etapa/acción distinta de una misma crisis o causa judicial (ej: anuncio vs protesta; investigación vs detención; viaje futuro vs declaración posterior; reacción de terceros vs fallo; ataque vs debate en ONU), o son alertas meteorológicas de provincias distintas sin aviso nacional común, o cotizaciones de distintos momentos.";

export function formatCardForJudgePrompt(card: ShadowCard): string {
  const facts = card.facts.slice(0, 3).join("; ");
  const ents = [...card.entities].sort().slice(0, 8).join(", ");
  return (
    `Medio: ${card.source_id} | Fecha evento: ${card.canonical_event_date ?? "desconocida"} (${card.date_precision}) ` +
    `| Ámbito: ${card.scope} | Categoría: ${card.category}\n` +
    `Titular: ${card.neutral_headline}\n` +
    `Entidades: ${ents}\n` +
    `Hechos: ${facts}`
  );
}

/**
 * Select the single best gray-band candidate cluster for LLM judge evaluation.
 * Returns null if no candidate qualifies (never calls judge for vetoed, oversized, or out-of-band clusters).
 */
export function selectGrayBandCandidate(
  evaluations: ClusterEvaluation[],
  config: GrayBandConfig = DEFAULT_GRAY_BAND_CONFIG,
): ClusterEvaluation | null {
  let best: ClusterEvaluation | null = null;
  for (const ev of evaluations) {
    if (ev.vetoed) continue;
    if (ev.size >= config.maxClusterSize) continue;
    if (ev.score < config.minClusterScore || ev.score >= config.maxClusterScore) {
      continue;
    }
    if (ev.best_neutral_sim < config.minNeutralSim) continue;
    if (ev.best_title_facts_sim < config.minTitleFactsSim) continue;
    if (!best || ev.score > best.score) {
      best = ev;
    }
  }
  return best;
}

/**
 * Fail-closed JSON parser for LLM judge response.
 * Any malformed, ambiguous, or missing `same_event` boolean returns false.
 */
export function parseJudgeResponse(raw: unknown): {
  same_event: boolean;
  reason: string;
  error?: string;
} {
  try {
    let parsed: Record<string, unknown> | null = null;
    if (raw && typeof raw === "object") {
      parsed = raw as Record<string, unknown>;
    } else if (typeof raw === "string") {
      const trimmed = raw.trim();
      const match = /\{[\s\S]*\}/.exec(trimmed);
      if (match) {
        const obj = JSON.parse(match[0]);
        if (obj && typeof obj === "object") {
          parsed = obj as Record<string, unknown>;
        }
      }
    }
    if (!parsed || typeof parsed.same_event !== "boolean") {
      return {
        same_event: false,
        reason: "parse_error:missing_same_event_boolean",
        error: "invalid_json_shape",
      };
    }
    const reason =
      typeof parsed.reason === "string" ? parsed.reason.slice(0, 200) : "";
    return {
      same_event: parsed.same_event,
      reason,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      same_event: false,
      reason: `parse_error:${msg.slice(0, 120)}`,
      error: msg.slice(0, 200),
    };
  }
}

/**
 * Call Workers AI LLM judge for a candidate pair.
 * Always fail-closed: on timeout, network/AI error, or parse failure, returns same_event=false.
 */
export async function callWorkersAiJudge(
  ai: Ai,
  existingCard: ShadowCard,
  newCard: ShadowCard,
  model = DEFAULT_JUDGE_MODEL,
  signal?: AbortSignal,
): Promise<JudgeResult> {
  const userMessage =
    `FICHA A (existente):\n${formatCardForJudgePrompt(existingCard)}\n\n` +
    `FICHA B (nueva):\n${formatCardForJudgePrompt(newCard)}`;

  try {
    const result = await ai.run(
      model as Parameters<Ai["run"]>[0],
      {
        messages: [
          { role: "system", content: JUDGE_SYSTEM_PROMPT },
          { role: "user", content: userMessage },
        ],
        temperature: 0.0,
        max_tokens: 90,
      } as Parameters<Ai["run"]>[1],
      signal ? { signal } : undefined,
    );

    const payload =
      result && typeof result === "object" && "response" in result
        ? (result as { response?: unknown }).response
        : result;
    const parsed = parseJudgeResponse(payload);
    return {
      ...parsed,
      model,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      same_event: false,
      reason: `ai_error:${msg.slice(0, 120)}`,
      model,
      error: msg.slice(0, 200),
    };
  }
}
