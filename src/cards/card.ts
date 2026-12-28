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
const line = z.string().trim().min(1).max(220);
const shape = z
  .strictObject({
    neutral_headline: line.max(140),
    facts: z.array(line).min(3).max(5),
    attributions: z.array(line).max(4),
    category: z.enum(categories),
    scope: z.enum(["argentina", "internacional"]),
    entities: z.array(line.max(100)).max(15),
    canonical_event_date: z.string().nullable(),
    date_precision: z.enum(["day", "month", "unknown"]),
  })
  .refine(({ canonical_event_date: date, date_precision }) => {
    if (date_precision === "unknown") return date === null;
    if (date_precision === "month")
      return date !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(date);
    return z.iso.date().safeParse(date).success;
  });

export type Card = z.infer<typeof shape>;
export type ArticleCard = Card & {
  id: string;
  outlet: string;
  source_url: string;
  published_at: number;
};

export function parseCard(raw: unknown): Card | null {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const parsed = shape.safeParse(raw);
  if (!parsed.success) return null;
  const card = parsed.data;
  const names = card.entities.map((name) =>
    name.normalize("NFC").toLowerCase().replace(/\s+/g, " "),
  );
  card.entities = [...new Set(names)].sort();
  return card;
}
