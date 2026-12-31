import { fold } from "./search";

// round4/servicio/clf_v2.py. Match the original headline, never the AI rewrite.
export function isServicio(title: string): boolean {
  const t = fold(title);
  if (/\b(lleva mas de|apunta a cerrar|por que|analisis)\b/.test(t))
    return false;
  return (
    (/\b(dolar|real|riesgo pais)\b/.test(t) &&
      /\b(hoy|cotiza|cotizacion|a cuanto|blue|en vivo)\b/.test(t)) ||
    /\b(clima en|alerta (amarilla|naranja|roja)|hay alerta|pronostico)\b/.test(
      t,
    ) ||
    /se aproximan (fuertes )?tormentas/.test(t) ||
    /\b(calendario|fechas de cobro|quienes cobran|feriado|quiniela|loteria)\b/.test(
      t,
    ) ||
    /\b(cronograma de servicios|como funcionan los servicios|horarios? de atencion)\b/.test(
      t,
    ) ||
    (/\bhorarios?\b/.test(t) && /\b(atencion|turno|servicios)\b/.test(t)) ||
    /por (mes y por hora|hora y por mes)|altura de los rios/.test(t)
  );
}
