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
