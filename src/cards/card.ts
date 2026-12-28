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
export const contentTypes = ["news", "opinion", "evergreen"] as const;
export const zone = "America/Argentina/Buenos_Aires";
const line = z
  .string()
  .trim()
  .overwrite((s) => s.replace(/\s+/g, " "));
const lines = (item: z.ZodType<string>) =>
  z.array(item).transform((items) => items.filter(Boolean));
const statement = line.or(
  z.object({ text: line }).transform((item) => item.text),
);
const statements = (limit: number) =>
  lines(statement)
    .transform((items) => items.slice(0, limit))
    .pipe(z.array(z.string().max(360)));
const month = /^\d{4}-(0[1-9]|1[0-2])$/;
const day = z.iso.date();

const shape = z
  .object({
    content_type: z.enum(contentTypes).default("news"),
    neutral_headline: line.min(1).max(180),
    facts: statements(5),
    attributions: statements(6),
    category: z.enum(categories),
    scope: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.enum(["argentina", "internacional"])),
    entities: lines(line).transform((items) => {
      const names = items
        .map((name) => name.normalize("NFC").toLowerCase())
        .filter((name) => name.length <= 100);
      return [...new Set(names)]
        .slice(0, 15)
        .sort((a, b) => a.localeCompare(b, "es"));
    }),
    canonical_event_date: z.string().trim().nullable(),
    date_precision: z.enum(["day", "month", "unknown"]),
  })
  .refine(({ facts, attributions }) => facts.length + attributions.length > 0)
  .transform((card) => {
    const date = card.canonical_event_date;
    if (!date || (card.date_precision === "unknown" && /^\d{4}$/.test(date))) {
      card.canonical_event_date = null;
      card.date_precision = "unknown";
    } else if (card.date_precision === "month") {
      card.canonical_event_date = date.replace(
        /^(\d{4}-(0[1-9]|1[0-2]))-01$/,
        "$1",
      );
    } else if (card.date_precision === "day" && month.test(date)) {
      card.date_precision = "month";
    }
    return card;
  })
  .refine(({ canonical_event_date: date, date_precision }) => {
    if (date_precision === "unknown") return date === null;
    if (date_precision === "month") return date !== null && month.test(date);
    return day.safeParse(date).success;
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
      raw = JSON.parse(
        raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"),
      );
    } catch {
      return null;
    }
  }
  return shape.safeParse(raw).data ?? null;
}
