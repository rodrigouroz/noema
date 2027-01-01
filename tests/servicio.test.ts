import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isServicio } from "../src/cards/servicio";

it("retains precision and recall on both adjudicated sets", () => {
  const gold = readFileSync(new URL("./servicio.tsv", import.meta.url), "utf8")
    .trim()
    .split("\n");
  expect(gold).toHaveLength(300);
  const misses = [];
  for (const line of gold) {
    const [id, label, title] = line.split("\t");
    if (isServicio(title) !== (label === "servicio")) misses.push(id);
  }
  expect(misses).toEqual(["B067"]);
});

it.each([
  "Chile declaró alerta roja por incendio forestal en la región de Valparaíso",
  "Brasil amplió la alerta roja por ola de calor",
  "Inundaciones en Chaco: diez localidades están en alerta roja",
  "Cae el libertario Nápoli por la causa de las maniobras con el dólar blue",
  "BCRA no pudo sumar pero el dólar mantuvo la tendencia que solo se alteró en el mercado blue",
  "El dólar blue cayó $50 tras el anuncio de Caputo",
  "Fórmula 1: volvería a cambiar el calendario",
  "Deuda 2027: el calendario de compromisos",
  "La Junta Electoral reclama definiciones sobre el calendario electoral",
  "Cuándo empieza el TC2000 en 2027: todas las fechas del calendario",
  "Predicciones 2027: el alarmante pronóstico de Mhoni Vidente",
  "Pronóstico de reconocido economista sobre el carry trade",
  "Qué es el impactante fenómeno de la 'supercelda' que golpeó a Córdoba y dejó zonas cubiertas de granizo por 12 horas",
  "Las intensas lluvias y la crecida del río Paraná provocaron graves inundaciones en Entre Ríos",
  "Inundaciones en Corrientes: más de 1.100 personas tuvieron que dejar sus hogares",
  "Las impactantes imágenes de la crecida del Río de la Plata: superó los tres metros y provocó inundaciones",
  "Alerta por tormentas: 20 evacuados y decenas de casas sin luz",
  "Clima hoy: graves daños por el granizo y alerta naranja del SMN",
  "Súper Niño en Argentina, EN VIVO: las inundaciones y el pronóstico del tiempo",
  "Incidentes en la ruta durante el feriado largo",
  "ANSES investiga una estafa con las fechas de pago",
  "El Gobierno anunció un cronograma especial de obras",
  "ANSES pagará el lunes 28 una deuda con las provincias",
  "Allanaron una quiniela clandestina",
])("keeps news in the feed: %s", (title) =>
  expect(isServicio(title)).toBe(false),
);
it.each([
  "¿Es feriado mañana, jueves 31 de diciembre, en la Argentina?",
  "ANSES anticipó las fechas de pago de enero 2027: cuándo cobran jubilados y pensionados según su DNI",
  "Últimos pagos de ANSES en diciembre: quiénes faltan cobrar antes de fin de año",
  "ANSES: cobrarán el lunes 28 y martes 29 de diciembre los que tengan DNI terminado en 4, 5, 6 y 7",
  "ANSES pagará el miércoles 30 de diciembre a los desempleados que tengan documento terminado en 8 y 9",
  "Cronograma de los bancos y sus servicios durante Año Nuevo",
  "A qué hora sale el último tren en Fin de Año: cronograma especial",
  "Quiniela hoy: resultados del sorteo",
  "Dólar blue: a cuánto cotiza",
  "Un meteorólogo detalló el pronóstico del tiempo para el brindis de fin de año",
  "Pronóstico del tiempo en el AMBA",
  "Cómo va a estar el tiempo en Buenos Aires este 31 de diciembre y 1 de enero, según el SMN",
  "Cambio drástico: así estará el tiempo en Buenos Aires durante la cena de Año Nuevo",
  "Vuelve el calor al AMBA tras las lluvias: cuándo suben las temperaturas y qué día hará casi 40 grados",
  "Clima hoy 1° de enero: vuelve el calor al AMBA y rige alerta amarilla por tormentas y calor extremo",
  "Activan una alerta por tormentas y viento para este jueves 31 de diciembre: las provincias afectadas y los horarios...",
  "Llegan fuertes vientos del sudoeste...: se esperan ráfagas de viento que pueden superar los 90 km/h",
  "Alerta total de diluvio, con lluvias, ráfagas y granizo: a qué hora llegan las tormentas y qué dice la alerta",
])("recognizes service formats: %s", (title) =>
  expect(isServicio(title)).toBe(true),
);
