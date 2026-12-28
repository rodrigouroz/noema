import { z } from "zod";

export const categories = [
  "Economía",
  "Política",
  "Sociedad",
  "Judiciales",
  "Internacional",
  "Deportes",
  "Tecnología",
  "Cultura",
  "Salud",
  "Otros",
] as const;
export const zone = "America/Argentina/Buenos_Aires";
const line = z.string().trim().min(8).max(220);
const shape = z.strictObject({
  neutral_headline: line.max(140).regex(/^[^¡!¿?]+$/),
  facts: z
    .array(line.regex(/^(?!Según )/i))
    .min(3)
    .max(5),
  attributions: z.array(line.regex(/^Según [^,]+, .+/)).max(4),
  canonical_event_date: z.iso.date().nullable(),
  date_precision: z.enum(["day", "month", "unknown"]),
  category: z.enum(categories),
  scope: z.enum(["argentina", "internacional"]),
  entities: z.array(z.string().trim().min(1).max(100)).max(15),
  evidence: z.array(z.string().trim().min(8).max(320)).min(3).max(5),
});
export type Card = Omit<z.infer<typeof shape>, "evidence">;
export type ArticleCard = Card & {
  id: string;
  outlet: string;
  source_url: string;
  published_at: number;
};
const normalize = (text: string) =>
  text.normalize("NFC").replace(/\s+/g, " ").trim();
const key = (text: string) => normalize(text).toLowerCase().replace(/[.]$/, "");
const numbers = (text: string): string[] =>
  text.match(/\d+(?:[.,]\d+)*%?/g) ?? [];

export function parseCard(raw: unknown, source: string): Card | null {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const parsed = shape.safeParse(raw);
  if (!parsed.success) return null;
  const { evidence, ...card } = parsed.data;
  const { facts, date_precision, canonical_event_date: date } = card;
  if (
    (date_precision === "unknown") !== (date === null) ||
    (date_precision === "month" && !date?.endsWith("-01"))
  )
    return null;
  const text = normalize(source);
  if (
    card.attributions.some((claim) => {
      const speaker = claim.slice("Según ".length, claim.indexOf(",")).trim();
      return !speaker || !key(text).includes(key(speaker));
    })
  )
    return null;
  if (
    evidence.length !== facts.length ||
    new Set(facts.map(key)).size !== facts.length ||
    facts.some(
      (fact, i) =>
        !text.includes(normalize(evidence[i])) ||
        numbers(fact).some((n) => !numbers(evidence[i]).includes(n)),
    ) ||
    [card.neutral_headline, ...card.attributions].some((line) =>
      numbers(line).some((n) => !numbers(text).includes(n)),
    )
  )
    return null;
  card.entities = [...new Set(card.entities.map(key))].sort();
  return card;
}
