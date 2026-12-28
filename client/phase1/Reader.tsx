import { useState, useEffect } from "react";
import { ArrowUpRight } from "lucide-react";
import type { ArticleCard } from "../../src/cards/card";

const timeZone = "America/Argentina/Buenos_Aires";
const date = new Intl.DateTimeFormat("es-AR", { timeZone, dateStyle: "full" });
const time = new Intl.DateTimeFormat("es-AR", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function Story({ card: c }: { card: ArticleCard }) {
  return (
    <article>
      <div className="byline">
        <time dateTime={new Date(c.published_at).toISOString()}>
          {time.format(c.published_at)}
        </time>
        <span>{c.category}</span>
      </div>
      <div>
        <h3>{c.neutral_headline}</h3>
        <a href={c.source_url} target="_blank" rel="noreferrer">
          Hechos según {c.outlet} <ArrowUpRight size={15} aria-hidden />
        </a>
        <ul>
          {c.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        {c.attributions.length > 0 && (
          <aside>
            <strong>Declaraciones</strong>
            {c.attributions.map((a, i) => (
              <p key={i}>{a}</p>
            ))}
          </aside>
        )}
      </div>
    </article>
  );
}
export function Reader() {
  const [cards, setCards] = useState<ArticleCard[]>();
  const [category, select] = useState("");
  const [failed, fail] = useState(false);
  useEffect(() => {
    fetch("/api/cards")
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setCards)
      .catch(() => fail(true));
  }, []);
  const categories = [...new Set(cards?.map((c) => c.category))].sort((a, b) =>
    a.localeCompare(b, "es"),
  );
  const shown = cards?.filter((c) => !category || c.category === category);
  return (
    <main>
      <header>
        <h1>Noema</h1>
        <span>Argentina · Hora local</span>
      </header>
      <div className="tools">
        <p>Una fuente por nota. Resúmenes con IA.</p>
        <select
          aria-label="Categoría"
          value={category}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      {failed ? (
        <p role="alert">
          No pudimos cargar las noticias.{" "}
          <button onClick={() => location.reload()}>Reintentar</button>
        </p>
      ) : !shown ? (
        <p role="status">Cargando noticias…</p>
      ) : !shown.length ? (
        <p role="status">Todavía no hay noticias.</p>
      ) : (
        Array.from(groupByDate(shown)).map(([day, rows]) => (
          <section key={day}>
            <h2>{day}</h2>
            {rows.map((c) => (
              <Story key={c.id} card={c} />
            ))}
          </section>
        ))
      )}
    </main>
  );
}

function groupByDate(cards: ArticleCard[]) {
  const groups = new Map<string, ArticleCard[]>();
  for (const c of cards) {
    const day = date.format(c.published_at);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(c);
  }
  return groups;
}
