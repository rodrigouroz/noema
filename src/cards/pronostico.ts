import { provinceOf } from "./provincia";
import { periodRange } from "./period";

const smn = "https://ssl.smn.gob.ar/dpd/zipopendata.php?dato=pron5d";
const months = "ENE FEB MAR ABR MAY JUN JUL AGO SEP OCT NOV DIC".split(" ");
type Maxima = Record<string, number>;

// SMN provides one deflated text file with sizes in the ZIP local header.
export async function readForecast(
  zip: ArrayBuffer,
  day: string,
): Promise<Maxima> {
  const header = new DataView(zip);
  if (
    header.getUint32(0, true) !== 0x04034b50 ||
    header.getUint16(8, true) !== 8
  )
    throw new Error("Invalid SMN archive");
  const length = header.getUint16(26, true);
  const name = new TextDecoder().decode(new Uint8Array(zip, 30, length));
  if (name !== `pronostico_5dias${day.replaceAll("-", "")}.txt`) return {};
  const offset = 30 + length + header.getUint16(28, true);
  const compressed = new Uint8Array(zip, offset, header.getUint32(18, true));
  const stream = new Response(compressed).body!.pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  const bytes = await new Response(stream).arrayBuffer();
  if (bytes.byteLength !== header.getUint32(22, true))
    throw new Error("Truncated forecast");

  const [year, month, date] = day.split("-");
  const today = `${date}/${months[+month - 1]}/${year}`;
  const highs: Maxima = {};
  let station = "";
  let previous = "";
  for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const text = line.trim();
    if (text.startsWith("====") && previous !== "(DIR | KM/H)")
      station = previous;
    previous = text;
    const row = text.match(/^(\S+)\s+\d{1,2}Hs\.\s+(-?\d+(?:\.\d+)?)\s/);
    if (station && row?.[1] === today)
      highs[station] = Math.max(highs[station] ?? -Infinity, Number(row[2]));
  }
  return highs;
}

async function maxima(origin: string, day: string) {
  const key = new Request(`${origin}/_smn/pron5d/${day}`);
  const cache = (caches as CacheStorage & { default: Cache }).default;
  const hit = await cache.match(key);
  if (hit) return hit.json() as Promise<Maxima>;
  let highs: Maxima = {};
  try {
    const response = await fetch(smn, { signal: AbortSignal.timeout(5000) });
    if (response.ok)
      highs = await readForecast(await response.arrayBuffer(), day);
  } catch {
    // Briefly cache failures too, so an outage doesn't trigger a fetch per visit.
  }
  const ttl = Object.keys(highs).length ? 3600 : 300;
  await cache
    .put(
      key,
      Response.json(highs, {
        headers: { "Cache-Control": "public, max-age=" + ttl },
      }),
    )
    .catch(() => {});
  return highs;
}

export async function datosProvincia(request: Request, now = Date.now()) {
  const url = new URL(request.url);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  const override = local && request.headers.get("X-Test-Region");
  const province = provinceOf(
    override
      ? { country: "AR", region: override }
      : (request.cf as IncomingRequestCfProperties | undefined),
  );
  const json = (body: unknown) =>
    Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  if (!province) return json({});
  const [, provincia, station] = province;
  try {
    // Local Playwright fixture bypasses the shared cache entirely.
    const fixture = override && request.headers.get("X-Test-SMN");
    const day =
      (fixture && request.headers.get("X-Test-Day")) ||
      new Date(periodRange("hoy", now)![0]).toISOString().slice(0, 10);
    const highs = fixture
      ? await readForecast(
          Uint8Array.from(atob(fixture), (c) => c.charCodeAt(0)).buffer,
          day,
        )
      : await maxima(url.origin, day);
    if (Number.isFinite(highs[station])) {
      const degrees = Math.round(highs[station]) + "°";
      return json({
        provincia,
        pronostico: {
          titulo: "Pronóstico " + provincia,
          valor: "Máxima " + degrees,
          resumen: provincia + " " + degrees,
          actualizado: day,
        },
      });
    }
  } catch {
    // Keep the national alerts usable even when the forecast is unavailable.
  }
  return json({ provincia });
}
