export const FIRST_LIMIT = 12;

export function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function searchTerms(query: string) {
  return fold(query.trim().slice(0, 100)).split(/\s+/).filter(Boolean);
}

export function resolveCategory(raw: string, available: string[]): string {
  if (!raw) return "";
  if (available.includes(raw)) return raw;
  const target = fold(raw);
  const matches = available.filter((c) => fold(c) === target);
  return matches.length === 1 ? matches[0] : "";
}

export const periods = {
  "6h": "6 horas",
  hoy: "Hoy",
  ayer: "Ayer",
  todo: "Todo",
};
export type Period = keyof typeof periods;
export function period(raw: string | null): Period {
  return raw === "6h" || raw === "hoy" || raw === "ayer" ? raw : "todo";
}

export function selectedCategories(raw: string, available: string[]) {
  const selected = new Set(
    raw.split(",").map((s) => resolveCategory(s.trim(), available)),
  );
  return available.filter((c) => selected.has(c));
}

export function names(cats: string[]) {
  return cats.length < 2
    ? cats.join("")
    : cats.slice(0, -1).join(", ") + " y " + cats.at(-1);
}

export function periodText(p: Period) {
  return p === "todo" ? "" : p === "6h" ? "las últimas 6 horas" : p;
}

export function summary(category: string, p: Period) {
  return [category, periodText(p)].filter(Boolean).join(" · ");
}

export function news(n: number, category: string, p: Period, prep = "de") {
  return `${n.toLocaleString("es-AR")} ${n === 1 ? "noticia" : "noticias"}${category ? " " + prep + " " + category : ""}${p === "todo" ? "" : " de " + periodText(p)}`;
}

export function filterLabels(cats: string[], p: Period) {
  const count = cats.length + Number(p !== "todo");
  const full = summary(names(cats), p);
  return {
    count,
    full,
    toggle: count
      ? `Filtros, ${count} ${count === 1 ? "activo" : "activos"}: ${full}`
      : "Filtros",
    short: p === "todo" ? "" : (cats.length ? "· " : "") + periods[p],
  };
}
