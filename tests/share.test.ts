import { readFileSync } from "node:fs";
import { parse } from "@shuding/opentype.js";
import { expect, it } from "vitest";
import { layout } from "../src/cards/og";
import { payload, summary } from "../src/cards/share";

it("shares the full title and canonical, shortening only the X text by code point", () => {
  const start = "Café & 🌎 ".repeat(26).trim();
  const title = start + " Argentina y Uruguay";
  const data = payload("historia", "a b", title);
  const url = "https://noema.ar/historia/a%20b";
  expect(data.native).toEqual({ title, text: title + " · Noema", url });
  expect(data.x).toBe(
    "https://x.com/intent/tweet?text=" +
      encodeURIComponent(start + "…") +
      "&url=" +
      encodeURIComponent(url),
  );
  expect(data.whatsapp).toBe(
    "https://wa.me/?text=" + encodeURIComponent(title + "\n\n" + url),
  );
});

it("prefers complete sentences and removes dangling words from long summaries", () => {
  const sentence = "🌎".repeat(100) + ". Otra oración.";
  expect(summary([sentence, "Texto ".repeat(20)], "")).toBe(sentence);
  const prefix = "a".repeat(143);
  expect(summary([prefix + ", de la declaración de hoy"], "")).toBe(
    prefix + "…",
  );
  expect(summary(["🌎".repeat(160)], "")).toBe("🌎".repeat(154) + "…");
  expect(summary(["<b>Una</b>  nota.\n", "Otra."], "")).toBe("Una nota. Otra.");
  expect(summary([], "1 ene 2027")).toBe(
    "1 ene 2027. Leé este hecho y compará los titulares de cada medio en Noema.",
  );
});

it("matches the prototype line breaks using the shipped TTF and caps overflow", () => {
  const font = parse(
    Uint8Array.from(readFileSync("public/fonts/og/Newsreader-570.ttf")).buffer,
  );
  for (const [size, lines] of [
    [88, ["Tensión entre", "Estados Unidos y Cuba"]],
    [88, ["Mensajes del papa", "León XIV"]],
    [76, ["Villarruel y su", "distanciamiento del Gobierno", "de Milei"]],
    [
      58,
      [
        "Raúl Castro difundió un mensaje por el",
        "68º aniversario de la Revolución cubana",
        "en medio de la tensión",
        "con Estados Unidos",
      ],
    ],
  ] as const)
    expect(layout(lines.join(" "), font)).toMatchObject({ size, lines });
  const long = layout("informe ".repeat(60), font);
  expect(long.size).toBe(48);
  expect(long.lines).toHaveLength(4);
  expect(long.lines[3]).toMatch(/informe…$/);
});
