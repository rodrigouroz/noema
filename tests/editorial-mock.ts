import { EDITORIAL } from "../src/prompts/neutral-synthesis";

export function generateEdition(
  input: { max_completion_tokens?: number; max_tokens?: number },
  n: number,
  headline = "Presupuesto aprobado",
  statement = "El Congreso aprueba el presupuesto.",
  step = 2,
) {
  const references = Array.from({ length: n }, (_, i) => 1 + i * step);
  if (input.max_completion_tokens === EDITORIAL.extractTokens)
    return {
      response: {
        lecturas: references.map((id, i) => ({
          nota: i + 1,
          pasaje: id,
          afirmacion: statement,
          tipo: "hecho",
        })),
      },
    };
  if (input.max_completion_tokens === EDITORIAL.coverageTokens)
    return {
      response: {
        fichas: references.map((_, i) => ({
          nota: i + 1,
          enfoque: "Destaca la aprobación.",
          apoyo: step === 1 ? "Senado aprueba" : "Congreso aprueba",
        })),
      },
    };
  if (input.max_completion_tokens === EDITORIAL.proofTokens)
    return {
      response: {
        cita: step === 1 ? "El Senado aprueba" : "Congreso aprueba presupuesto",
        faltan: [],
      },
    };
  if (input.max_completion_tokens === EDITORIAL.reviewTokens)
    return {
      response: {
        titular: true,
        hechos: references
          .slice(0, 4)
          .map(() =>
            step === 1 ? "El Senado aprueba" : "Congreso aprueba presupuesto",
          ),
        versiones: [],
        enfoques: references.map(() => true),
        conflictoOmitido: false,
      },
    };
  return {
    response: {
      titular: headline,
      hecho: { texto: statement, pasajes: references.slice(0, 4) },
      primera: null,
      segunda: null,
    },
  };
}
