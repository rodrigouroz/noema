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
  const text = [url.split("?")[0], section, title]
    .join(" ")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
  const match = text.match(
    /\b(horoscopos?|quiniela|loteria|espectaculos?|farandula|shows?|tv|gran hermano|deportes?|futbol|tenis|nba|f1|formula 1|recetas?|turismo|lifestyle|autos|juegos)\b/,
  );
  if (match) return { keep: false, reason: match[0] };
  if (sourceId === "lanacion" || /lanacion\.com\.ar\//i.test(url)) {
    if (
      /\/(estados-unidos|en)\//i.test(url) ||
      /\b(the|with|from|how|what|why|where|when|and|for|will|new|after|this|are|your|says)\b/i.test(
        title,
      )
    )
      return { keep: false, reason: "US/EN" };
  }
  return { keep: true };
}
