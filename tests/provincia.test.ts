import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { provinceFirst, provinceOf, provinces } from "../src/cards/provincia";
import { datosProvincia, readForecast } from "../src/cards/pronostico";

// SMN pron5d, 31 Dec 2026 (CC BY 2.5 AR), trimmed to six stations and two days.
const zip = new Uint8Array(readFileSync("tests/fixtures/pron5d.zip")).buffer;
const now = Date.parse("2027-01-01T02:59Z");

it("maps all 24 jurisdictions by ISO code and name", () => {
  expect(new Set(provinces.map(([id]) => id)).size).toBe(24);
  for (const entry of provinces) {
    const [id, region] = entry;
    for (const regionCode of [id, "ar-" + id.toLowerCase()])
      expect(provinceOf({ country: "AR", regionCode })).toEqual(entry);
    expect(provinceOf({ country: "AR", region })).toEqual(entry);
  }
});

it.each([
  ["Cordoba", "", "Córdoba"],
  ["Rio Negro", "", "Río Negro"],
  ["Ciudad Autónoma de Buenos Aires", "", "CABA"],
  ["Buenos Aires F.D.", "", "CABA"],
  ["Buenos Aires", "Buenos Aires", "CABA"],
  ["Buenos Aires", "La Plata", "Buenos Aires"],
  ["Buenos Aires Province", "", "Buenos Aires"],
])("maps %s / %s", (region, city, name) => {
  expect(provinceOf({ country: "AR", region, city })?.[1]).toBe(name);
});

it("uses explicit province code for ambiguous city", () => {
  expect(
    provinceOf({
      country: "AR",
      regionCode: "B",
      region: "Buenos Aires",
      city: "Buenos Aires",
    })?.[1],
  ).toBe("Buenos Aires");
});

it("extracts the deflated SMN daily maxima and rejects stale and broken ZIPs", async () => {
  expect(await readForecast(zip, "2026-12-31")).toEqual({
    BUENOS_AIRES: 26.2,
    CORDOBA_OBSERVATORIO: 25.3,
    MENDOZA_OBSERVATORIO: 29.7,
    LA_PLATA_AERO: 26.9,
    SAN_LUIS_AERO: 28.9,
    "SAN_MARTIN_(MZA)": 31.5,
  });
  expect(await readForecast(zip, "2027-01-01")).toEqual({});
  await expect(readForecast(zip.slice(0, 100), "2026-12-31")).rejects.toThrow();
});

function setup() {
  const cache = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: async (key: Request) => cache.get(key.url)?.clone(),
      put: async (key: Request, value: Response) => cache.set(key.url, value),
    },
  });
  const fetch = vi.fn(async () => new Response(zip));
  vi.stubGlobal("fetch", fetch);
  return { fetch, cache };
}

async function get(region: string, country = "AR", time = now) {
  const req = new Request("https://example.org/api/datos-provincia", {
    headers: { "X-Test-Region": "Mendoza", "X-Test-SMN": "invalid" },
  });
  Object.defineProperty(req, "cf", { value: { country, region } });
  return (await datosProvincia(req, time)).json();
}

it("ignores test overrides outside localhost and shares only ART-day maxima", async () => {
  const { fetch, cache } = setup();
  expect(await get("Cordoba", "ES")).toEqual({});
  expect(await get("unknown")).toEqual({});
  expect(fetch).not.toHaveBeenCalled();
  expect(await get("Cordoba")).toMatchObject({
    provincia: "Córdoba",
    pronostico: { resumen: "Córdoba 25°", actualizado: "2026-12-31" },
  });
  expect(await get("CABA")).toMatchObject({
    pronostico: { valor: "Máxima 26°" },
  });
  expect(await get("Salta")).toEqual({ provincia: "Salta" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect([...cache.values()][0].headers.get("cache-control")).toContain(
    "max-age=3600",
  );
  expect(await get("CABA", "AR", now + 60000)).toEqual({ provincia: "CABA" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("keeps the province for alerts on SMN failure", async () => {
  const { fetch } = setup();
  fetch.mockRejectedValueOnce(new Error("offline"));
  expect(await get("Mendoza")).toEqual({ provincia: "Mendoza" });
  expect(await get("CABA")).toEqual({ provincia: "CABA" });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("moves only listed provinces within each alert", () => {
  const text =
    "Amarilla por tormentas en Salta, Córdoba y Santa Fe. Roja por viento en Jujuy. Por ejemplo, se emitió una alerta naranja en zonas de Salta y Córdoba.";
  expect(provinceFirst(text, "Córdoba")).toBe(
    "Amarilla por tormentas en Córdoba, Salta y Santa Fe. Roja por viento en Jujuy. Por ejemplo, se emitió una alerta naranja en zonas de Córdoba y Salta.",
  );
  expect(provinceFirst(text, "CABA")).toBe(text);
});
