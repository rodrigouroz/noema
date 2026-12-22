export function filterNoise({
  url,
  title,
  section = "",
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
  const sections = path.split("/");
  const blocked = [...sections, section]
    .map(normalize)
    .find((s) =>
      /^(estados unidos|en|horoscopos?|quiniela|loteria|espectaculos?|farandula|shows?|tv|gran hermano|deportes?|futbol|tenis|nba|f1|formula 1|recetas?|turismo|lifestyle|autos|juegos)$/.test(
        s,
      ),
    );
  if (blocked) return { keep: false, reason: blocked };
  const headline = normalize(title);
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
