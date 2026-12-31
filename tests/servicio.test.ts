import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isServicio } from "../src/cards/servicio";

it("matches clf_v2 on both adjudicated sets, including its one missed market index", () => {
  const gold = readFileSync(new URL("./servicio.tsv", import.meta.url), "utf8")
    .trim()
    .split("\n");
  expect(gold).toHaveLength(300);
  const misses = [];
  for (const line of gold) {
    const [id, label, title] = line.split("\t");
    if (isServicio(title) !== (label === "servicio")) misses.push(id);
  }
  expect(misses).toEqual(["B067"]);
});
