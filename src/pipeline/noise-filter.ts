const BLOCKED_BY_SOURCE: Record<string, Set<string>> = {
  perfil: new Set(["entretenimiento"]),
  tn: new Set([
    "estilo",
    "musica",
    "jardineria",
    "cocina",
    "mascotas",
    "running",
    "increible",
  ]),
  c5n: new Set(["ratingcero", "astrologia"]),
  eldestape: new Set(["atr", "centroatras", "motor"]),
  lanacion: new Set([
    "revista hola",
    "revista jardin",
    "revista living",
    "revista lugares",
    "que sale",
  ]),
  cronista: new Set(["clase", "brand strategy", "contenido patrocinado"]),
};

export function filterNoise({
  url,
  title,
  section = "",
  sourceId,
}: {
  url: string;
  title: string;
  section?: string;
  sourceId?: string;
}): { keep: boolean; reason?: string } {
  const normalize = (s: string) =>
    s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  let path = "";
  try {
    path = decodeURI(new URL(url).pathname);
  } catch {
    // Still check the section and headline for malformed paths.
  }
  const sourceBlocked = sourceId ? BLOCKED_BY_SOURCE[sourceId] : undefined;
  const sections = [...path.split("/"), section].map(normalize);
  const blocked = sections.find(
    (s) =>
      /^(horoscopos?|quiniela|loterias?|espectaculos?|farandula|shows?|tv|gran hermano|deportes?|futbol|tenis|nba|f1|formula 1|recetas?|turismo|lifestyle|autos|juegos)$/.test(
        s,
      ) || sourceBlocked?.has(s),
  );
  if (blocked) return { keep: false, reason: blocked };
  const headline = normalize(title);
  if (
    sourceId === "tn" &&
    sections.includes("clima") &&
    !sections.includes("alertas") &&
    !/\balerta\b/.test(headline)
  ) {
    const forecast = headline.match(/^(clima en|como estara el clima en)\b/);
    if (forecast) return { keep: false, reason: forecast[0] };
  }
  const lottery = headline.match(/\b(quini 6|telekino)\b/);
  if (
    lottery &&
    (/^(quini 6|telekino)\b/.test(headline) ||
      /\b(sorteo|resultados?|ganadores?|pozo|numeros|boleta|carton|tradicional|revancha|siempre sale|premio)\b/.test(
        headline,
      ))
  )
    return { keep: false, reason: lottery[0] };
  const match = headline.match(
    /\b(horoscopos?|quiniela|loto plus|gran hermano|receta de)\b/,
  );
  if (match) return { keep: false, reason: match[0] };
  const english = headline.match(
    /\b(the|and|with|for|from|that|this|senate|passes|budget|says|after|over|amid|who|what|how|why|where|when|will|are|your|in|on|to)\b/g,
  );
  const spanish = headline.match(
    /\b(el|la|los|las|un|una|en|de|del|al|a|que|por|para|con|y)\b/g,
  );
  if (english && english.length >= 2 && english.length > (spanish?.length ?? 0))
    return { keep: false, reason: "English" };
  return { keep: true };
}
