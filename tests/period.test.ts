import { expect, it } from "vitest";
import { periodRange } from "../src/cards/period";
import { period } from "../src/cards/search";

it.each(["2026-01-01", "2026-07-01", "2028-03-01"])(
  "uses ART midnight without DST on %s",
  (date) => {
    const midnight = Date.parse(date + "T03:00:00Z");
    expect(periodRange("hoy", midnight - 1)).toEqual([
      midnight - 86400000,
      midnight,
    ]);
    expect(periodRange("hoy", midnight)).toEqual([midnight, midnight + 1]);
    expect(periodRange("ayer", midnight)).toEqual([
      midnight - 86400000,
      midnight,
    ]);
    expect(periodRange("ayer", midnight + 86399999)).toEqual([
      midnight - 86400000,
      midnight,
    ]);
  },
);
it("rolls six hours across midnight and ignores unknown periods", () => {
  const now = Date.parse("2026-12-30T04:15Z");
  expect(periodRange("6h", now)).toEqual([
    Date.parse("2026-12-29T22:15Z"),
    now + 1,
  ]);
  expect(periodRange(period("mes"), now)).toBeUndefined();
});
