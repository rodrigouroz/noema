import { fold } from "./search";

// Classify the format of the original headline, never the AI rewrite.
export function isServicio(title: string): boolean {
  const t = fold(title).replace(/^[^a-z0-9]+/, "");
  if (/\b(lleva mas de|apunta a cerrar|por que|analisis)\b/.test(t))
    return false;

  // A report of actual harm takes precedence over any accompanying forecast.
  if (
    /\b(inundacion(?:es)?|inundad[oa]s?|crecidas?|superceldas?|evacua\w*|damnificad[oa]s?|danos?|destrozos?|destruccion|victimas?|muert[oa]s?|murio|murieron|herid[oa]s?|desaparecid[oa]s?|sin luz|cortes? de luz|voladura de techos|golpeo|azoto|arraso)\b/.test(
      t,
    )
  )
    return false;

  if (
    /^(?:como estara el )?clima (?:en|hoy|manana)\b|\bpronostico (?:del tiempo|meteorologico|amba|en el amba)\b/.test(
      t,
    ) ||
    /\b(?:como|asi) (?:va a estar|estara|se presenta) (?:el )?(?:tiempo|clima)\b/.test(
      t,
    )
  )
    return true;

  const weather =
    /\b(tormentas?|lluvias?|vientos?|nevadas?|calor|frio|granizo|rafagas|diluvio|temperaturas?|heladas?)\b/.test(
      t,
    );
  if (
    weather &&
    (/\b(se esperan|se preven|pronostican|cuando (?:suben|bajan|vuelven|llegan)|a que hora (?:llega|empieza|llueve)|hara (?:casi )?\d+ grados)\b/.test(
      t,
    ) ||
      (/\balertas? (amarilla|naranja|roja|por|meteorologica|total)\b/.test(t) &&
        /^(?:hay |se activo una )?alerta\b|\b(?:activan|emiten|rige|lanza|emitio|activo) (?:una |la )?alerta\b|\bbajo alerta\b|\btormentas(?: electricas)? de alerta\b|^se aproxima|\bsmn\b/.test(
          t,
        )))
  )
    return true;

  if (/\b(dolar|real|riesgo pais)\b/.test(t)) {
    return (
      /\ba cuanto (?:se vende|esta|cotizan?|cerro)\b/.test(t) ||
      /^(?:en vivo\W+)?(?:precio del |cotizacion del |el )?(?:dolar(?: blue| oficial| tarjeta| mep)?|real|riesgo pais) hoy(?:$|,| y dolar| en vivo| (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|: (?:precio|cotizacion|cuanto|a que valor))/.test(
        t,
      )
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
