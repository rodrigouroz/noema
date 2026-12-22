import { it, expect } from "vitest";
import { SOURCES } from "../src/sources/catalog";
import { articleCountry, inScope, parseScope } from "../src/sources/scope";

it("defaults to Argentina and validates country codes", () => {
  for (const value of [undefined, "", " ", "ar"])
    expect(parseScope(value)).toBe("AR");
  expect(parseScope(" global ")).toBe("GLOBAL");
  expect(parseScope("us")).toBe("US");
  for (const value of ["ARG", "ZZ", "12", "Argentina"])
    expect(() => parseScope(value)).toThrow("NOEMA_SCOPE");
  expect(inScope("GLOBAL", "AR")).toBe(true);
  expect(inScope("GLOBAL", "GLOBAL")).toBe(true);
  expect(inScope("AR", "GLOBAL")).toBe(false);
  expect(inScope("US", "US")).toBe(true);
  expect(inScope("AR", "US")).toBe(false);
});

it.each([
  ["cronista", "usa/irs-creditos-reembolsables", "US"],
  ["cronista", "espana/zbe-madrid", "ES"],
  ["cronista", "mexico/nota", "MX"],
  ["cronista", "uruguay/nota", "UY"],
  ["cronista", "en/story", "US"],
  ["cronista", "economia/usa/nota", "AR"],
  ["lanacion", "estados-unidos/nota", "US"],
  ["lanacion", "en/story", "US"],
  ["lanacion", "el-mundo/nota", "AR"],
  ["clarin", "mundo/nota", "AR"],
  ["tn", "internacional/nota", "AR"],
  ["eldestape", "internacionales/nota", "AR"],
  ["na", "internacionales/nota", "AR"],
])("classifies %s/%s as %s", (id, path, country) => {
  const source = SOURCES.find((s) => s.id === id)!;
  expect(
    articleCountry(source, "https://www." + source.domain + "/" + path),
  ).toBe(country);
});
