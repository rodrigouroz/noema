import { SOURCES } from "./catalog";
// RSS URLs are absolute HTTP(S). Strip the authority before matching so a
// nested segment or a query parameter cannot be mistaken for an edition.
export function articleFilter(scope: string) {
  if (scope === "GLOBAL") return { sql: "1", params: [] };
  const params: string[] = [];
  const path = "substr(a.url, 8 + instr(substr(a.url, 9), '/'))";
  const cases = SOURCES.map(({ id, country, editions }) => {
    params.push(id);
    const rules = Object.entries(editions ?? {}).map(([segment, code]) => {
      params.push("/" + segment + "/%", code);
      return `WHEN replace(replace(${path}, '?', '/'), '#', '/') || '/' LIKE ? THEN ?`;
    });
    params.push(country);
    return rules.length
      ? `WHEN ? THEN CASE ${rules.join(" ")} ELSE ? END`
      : "WHEN ? THEN ?";
  });
  params.push(scope);
  return { sql: `CASE a.source_id ${cases.join(" ")} END = ?`, params };
}
