import { expect, it } from "vitest";
import { candidates, contentInput } from "../src/pipeline/two-stage";

it("cleans scripts, datelines and Perfil links and falls back on an empty or repeated excerpt", () => {
  const input = (excerpt: string | null) =>
    contentInput({ title: "Titular", description: "Bajada", excerpt });
  expect(input("Texto (function(i,s,o,g,r,a,m){ basura")).toBe(
    "Titular\nTexto",
  );
  expect(
    input(
      "Buenos Aires, 22 de diciembre de 2026 (NA) - Texto Leer más https://perfil.com/nota",
    ),
  ).toBe("Titular\nTexto");
  for (const excerpt of [
    null,
    "Leer más",
    "Titular",
    "(function(i,s,o,g,r,a,m)",
  ])
    expect(input(excerpt)).toBe("Titular\nBajada");
  expect(input("texto ".repeat(100))).toHaveLength(607);
});

it("ranks by best member, filters low scores and offers up to five different facts", () => {
  const member = (id: string, x: number) => ({
    id,
    source_id: "a",
    title: "t",
    description: null,
    cluster_id: id,
    vector: new Float32Array([x, Math.sqrt(1 - x * x)]),
  });
  const vector = new Float32Array([1, 0]);
  const rows = [
    member("a", 0.7),
    member("b", 0.64),
    member("c", 0.65),
    member("a", 1),
  ];
  expect(candidates(rows, vector).map((h) => h.id)).toEqual(["a", "c"]);
  const copies = Array.from({ length: 20 }, () => member("a", 0.9));
  expect(candidates([...copies, ...rows], vector).map((h) => h.id)).toEqual([
    "a",
    "c",
  ]);
  expect(
    candidates(
      [...rows, ...Array.from("defgh", (id) => member(id, 0.8))],
      vector,
    ),
  ).toHaveLength(5);
});
