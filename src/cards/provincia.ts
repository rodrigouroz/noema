import { fold } from "./search";

// ISO 3166-2:AR, display name and representative SMN station.
export const provinces = [
  ["C", "CABA", "BUENOS_AIRES"],
  ["B", "Buenos Aires", "LA_PLATA_AERO"],
  ["K", "Catamarca", "CATAMARCA_AERO"],
  ["H", "Chaco", "RESISTENCIA_AERO"],
  ["U", "Chubut", "TRELEW_AERO"], // Closest station to Rawson.
  ["X", "Córdoba", "CORDOBA_OBSERVATORIO"],
  ["W", "Corrientes", "CORRIENTES_AERO"],
  ["E", "Entre Ríos", "PARANA_AERO"],
  ["P", "Formosa", "FORMOSA_AERO"],
  ["Y", "Jujuy", "JUJUY_AERO"],
  ["L", "La Pampa", "SANTA_ROSA_AERO"],
  ["F", "La Rioja", "LA_RIOJA_AERO"],
  ["M", "Mendoza", "MENDOZA_OBSERVATORIO"],
  ["N", "Misiones", "POSADAS_AERO"],
  ["Q", "Neuquén", "NEUQUEN_AERO"],
  ["R", "Río Negro", "VIEDMA_AERO"],
  ["A", "Salta", "SALTA_AERO"],
  ["J", "San Juan", "SAN_JUAN_AERO"],
  ["D", "San Luis", "SAN_LUIS_AERO"],
  ["Z", "Santa Cruz", "RIO_GALLEGOS_AERO"],
  ["S", "Santa Fe", "SAUCE_VIEJO_AERO"],
  ["G", "Santiago del Estero", "SANTIAGO_DEL_ESTERO_AERO"],
  ["V", "Tierra del Fuego", "USHUAIA_AERO"],
  ["T", "Tucumán", "TUCUMAN_AERO"],
];

type Geo = {
  country?: string;
  region?: string;
  regionCode?: string;
  city?: string;
};

export function provinceOf(cf?: Geo) {
  if (cf?.country !== "AR") return;
  const code = cf.regionCode?.trim().toUpperCase().replace(/^AR-/, "");
  const byCode = provinces.find(([id]) => id === code);
  if (byCode) return byCode;
  const region = fold(cf.region ?? "").trim();
  if (
    /^(ciudad (autonoma )?de buenos aires|buenos aires (f\.d\.|city)|capital federal|autonomous city of buenos aires)$/.test(
      region,
    ) ||
    (region === "buenos aires" && fold(cf.city ?? "") === "buenos aires")
  )
    return provinces.find(([id]) => id === "C");
  const name = region.replace(/^provincia de | province$/g, "");
  return provinces.find(([, label]) => fold(label) === name);
}

// Only reorder explicit lists emitted by alertSummary, including its scoped example.
export function provinceFirst(text: string, province: string) {
  return text.replace(
    /( en (?:zonas de )?)([^.]+)/g,
    (match, prefix, list: string) => {
      const names = list.split(/, | y /);
      const index = names.indexOf(province);
      if (index <= 0) return match;
      names.unshift(...names.splice(index, 1));
      return prefix + new Intl.ListFormat("es").format(names);
    },
  );
}
