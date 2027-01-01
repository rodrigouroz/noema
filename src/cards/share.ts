export const origin = "https://noema.ar";
export const canonical = (type: string, id: string) =>
  origin + "/" + type + "/" + encodeURIComponent(id);

function cut(text: string, limit: number) {
  const chars = Array.from(text);
  let prefix = chars.slice(0, limit - 1).join("");
  const space = prefix.lastIndexOf(" ");
  if (chars[limit - 1] !== " " && space > 0) prefix = prefix.slice(0, space);
  return prefix.replace(/[\s,;:.\-–—]+$/u, "");
}

export function truncate(text: string, limit: number) {
  text = text.replace(/\s+/g, " ").trim();
  return Array.from(text).length <= limit ? text : cut(text, limit) + "…";
}

export function summary(facts: string[], date: string) {
  const text = facts
    .join(" ")
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text)
    return (
      date + ". Leé este hecho y compará los titulares de cada medio en Noema."
    );
  const chars = Array.from(text);
  if (chars.length <= 155) return text;
  const sentences = chars
    .slice(0, 156)
    .join("")
    .matchAll(/[.!?…]["'»”)]*(?=\s)/gu);
  const end = Array.from(sentences).at(-1);
  if (end) {
    const sentence = text.slice(0, end.index + end[0].length);
    if (Array.from(sentence).length >= 100) return sentence;
  }
  let prefix = cut(text, 155);
  while (
    /\s(?:a|al|de|del|el|la|los|las|un|una|en|y|o|con|por|para|que|su|sus)$/i.test(
      prefix,
    )
  )
    prefix = prefix
      .slice(0, prefix.lastIndexOf(" "))
      .replace(/[\s,;:.!?\-–—]+$/u, "");
  return prefix + "…";
}

export function payload(type: string, id: string, title: string) {
  const url = canonical(type, id);
  return {
    native: { title, text: title + " · Noema", url },
    x:
      "https://x.com/intent/tweet?text=" +
      encodeURIComponent(truncate(title, 240)) +
      "&url=" +
      encodeURIComponent(url),
    whatsapp: "https://wa.me/?text=" + encodeURIComponent(title + "\n\n" + url),
  };
}
