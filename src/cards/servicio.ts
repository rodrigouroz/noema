import { fold } from "./search";

// Classify the format of the original headline, never the AI rewrite.
export function isServicio(title: string): boolean {
  const t = fold(title).replace(/^[^a-z0-9]+/, "");
  if (/\b(lleva mas de|apunta a cerrar|por que|analisis)\b/.test(t))
    return false;

  if (/\b(dolar|real|riesgo pais)\b/.test(t)) {
    return (
      /\ba cuanto (?:se vende|esta|cotizan?|cerro)\b/.test(t) ||
      /^(?:en vivo\W+)?(?:precio del |cotizacion del |el )?(?:dolar(?: blue| oficial| tarjeta| mep)?|real|riesgo pais) hoy(?:$|,| y dolar| en vivo| (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|: (?:precio|cotizacion|cuanto|a que valor))/.test(
        t,
      )
    );
  }

  // Weather bulletins lead with the forecast or warning. Interviews and
  // rolling coverage of an event often mention the forecast later on.
  if (
    /^(?:como estara el )?clima en\b|^(?:.*\? )?(?:el )?pronostico (?:del tiempo|meteorologico|amba|en el amba)\b/.test(
      t,
    )
  )
    return true;
  if (
    /\b(tormentas?|lluvias?|vientos?|nevadas?|calor|frio|granizo|rafagas|tiempo)\b/.test(
      t,
    ) &&
    /\balerta (amarilla|naranja|roja|por)\b/.test(t)
  ) {
    return (
      /^(?:hay |se activo una )?alerta\b|\bbajo alerta\b|\btormentas(?: electricas)? de alerta\b|^se aproxima/.test(
        t,
      ) &&
      (!t.startsWith("alerta ") ||
        !t.includes(":") ||
        /: (?:las |los |que |cuales |como |cuando |a que hora|se esperan|pronostican)/.test(
          t,
        ))
    );
  }
  return (
    /^se aproximan (fuertes )?tormentas/.test(t) ||
    /\bcalendario (?:escolar|lunar|(?:de )?(?:pagos?|cobros?|anses|feriados))\b/.test(
      t,
    ) ||
    (/\banses\b/.test(t) &&
      (/\b(calendario|fechas? de cobro|quienes cobran|quienes faltan cobrar)\b/.test(
        t,
      ) ||
        (/\bfechas? de pago\b/.test(t) &&
          /\b(?:cuando cobran|segun (?:su |el )?dni)\b/.test(t)) ||
        /\b(?:cobraran|pagara) el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo) \d{1,2}\b.*\b(?:dni|documento) terminado en \d\b/.test(
          t,
        ))) ||
    /\bquienes cobran (?:hoy|este|jubilaciones|pensiones)\b/.test(t) ||
    /\b(es feriado|se decreto feriado|cuando es el (?:proximo )?feriado|feriados? \d{4})\b|^(?:el )?feriado\b/.test(
      t,
    ) ||
    (/\b(quiniela|loteria)\b/.test(t) &&
      /\b(resultados?|sorteos?|numeros ganadores)\b/.test(t)) ||
    /^cronograma de (?:los )?bancos y sus servicios\b/.test(t) ||
    (/^a que hora (?:sale|pasa) el (?:ultimo |primer )?(?:tren|subte|colectivo)\b/.test(
      t,
    ) &&
      /\bcronograma especial\b/.test(t)) ||
    /\b(cronograma de servicios|como funcionan (?:los servicios|trenes|subtes|colectivos)|horarios? de atencion)\b/.test(
      t,
    ) ||
    (/\bhorarios?\b/.test(t) && /\b(atencion|turno|servicios)\b/.test(t)) ||
    /por (mes y por hora|hora y por mes)|altura de los rios/.test(t)
  );
}
