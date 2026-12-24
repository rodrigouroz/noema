import { EDITORIAL } from "../src/prompts/neutral-synthesis";

export function generateEdition(
  input: { max_completion_tokens?: number; max_tokens?: number },
  n: number,
  headline = "Presupuesto aprobado",
  statement = "El Congreso aprueba el presupuesto.",
  step = 2,
) {
  const senate = step === 1;
  const references = Array.from({ length: n }, (_, i) => 1 + i * 2);
  const text = senate ? "El Senado aprueba" : "Congreso aprueba presupuesto";
  const detail = senate
    ? "La reforma tributaria modifica el sistema de impuestos a las empresas."
    : "El debate legislativo sobre la reforma tributaria incluyó los salarios de los trabajadores.";
  if (input.max_completion_tokens === EDITORIAL.extractTokens) {
    const raw = (input as { messages?: { content: string }[] }).messages?.[0]
      .content;
    const rows = JSON.parse(
      raw!.split("\n").find((s) => s.startsWith("[{"))!,
    ) as { note: number; passages: [number, string, string][] }[];
    return {
      response: {
        lecturas: rows.flatMap(({ note, passages }) => {
          const main = [
            note,
            passages[0][0],
            senate ? "El Senado" : "Congreso",
            "aprueba",
            senate ? "la reforma tributaria" : "presupuesto",
            "",
            "hecho",
            "",
          ];
          return note === 1
            ? [
                main,
                [
                  note,
                  passages[1][0],
                  senate ? "la reforma tributaria" : "debate legislativo",
                  senate ? "modifica" : "incluyó",
                  senate
                    ? "el sistema de impuestos a las empresas"
                    : "los salarios de los trabajadores",
                  "",
                  "hecho",
                  "",
                ],
              ]
            : [main];
        }),
      },
    };
  }
  if (input.max_completion_tokens === EDITORIAL.compareTokens)
    return {
      response: { coinciden: [[1, 3]], contexto: [2], diferencias: [] },
    };
  if (input.max_completion_tokens === EDITORIAL.leadTokens)
    return {
      response: { titular: headline, texto: statement, nucleo: statement },
    };
  if (input.max_completion_tokens === EDITORIAL.coverageTokens)
    return {
      response: {
        fichas: references.map((id, i) => ({
          nota: i + 1,
          pasaje: id,
          enfoque: "Destaca la aprobación.",
          apoyo: text,
        })),
      },
    };
  if (input.max_completion_tokens === EDITORIAL.proofTokens) {
    const payload = JSON.parse(
      (input as { messages: { content: string }[] }).messages[0].content
        .split("\n")
        .at(-1)!,
    );
    return {
      response: {
        cita:
          payload.texto === detail
            ? senate
              ? "modifica el sistema de impuestos"
              : "debate legislativo sobre la reforma"
            : text,
        faltan: [],
      },
    };
  }
  if (input.max_completion_tokens === EDITORIAL.reviewTokens)
    return {
      response: {
        titular: true,
        hechos: [text, text],
        versiones: [
          senate
            ? "modifica el sistema de impuestos"
            : "debate legislativo sobre la reforma",
        ],
        enfoques: references.map(() => true),
        conflictoOmitido: false,
      },
    };
  return {
    response: {
      hechos: [],
      versiones: [{ id: 2, tipo: "dato", texto: detail, vocero: "" }],
    },
  };
}
