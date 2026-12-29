import { useState, useEffect, useRef } from "react";
import type { ArticleCard } from "../../src/cards/card";

const timeZone = "America/Argentina/Buenos_Aires";
const date = new Intl.DateTimeFormat("es-AR", { timeZone, dateStyle: "full" });
const time = new Intl.DateTimeFormat("es-AR", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const eventDay = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const eventMonth = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

function formatEventDate(c: ArticleCard) {
  if (!c.canonical_event_date || c.date_precision === "unknown") return null;
  const [y, m, d] = c.canonical_event_date.split("-").map(Number);
  if (c.date_precision === "month")
    return eventMonth.format(new Date(Date.UTC(y, m - 1, 15, 12)));
  return eventDay.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function Story({ card: c }: { card: ArticleCard }) {
  const eventDate = formatEventDate(c);
  return (
    <article>
      <div className="byline">
        <time dateTime={new Date(c.published_at).toISOString()}>
          {time.format(c.published_at)}
        </time>
        <span>{c.category}</span>
        {c.scope === "internacional" && c.category !== "Internacional" && (
          <span className="scope">Internacional</span>
        )}
      </div>
      <div>
        <h3>{c.neutral_headline}</h3>
        <div className="meta">
          <a href={c.source_url} target="_blank" rel="noreferrer">
            {c.facts.length > 0 ? "Hechos según" : "Declaraciones según"}{" "}
            {c.outlet} <span aria-hidden>↗</span>
          </a>
          {eventDate && (
            <time className="event-date" dateTime={c.canonical_event_date!}>
              {c.facts.length > 0 ? "Hecho:" : "Fecha:"} {eventDate}
            </time>
          )}
        </div>
        {c.facts.length > 0 && (
          <ul>
            {c.facts.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        )}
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
function Feed({
  filters,
  onCategories,
}: {
  filters: string;
  onCategories: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  const [cards, setCards] = useState<ArticleCard[]>();
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState<string | null>();
  const [failed, fail] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(filters);
    if (cursor) params.set("cursor", cursor);
    async function load() {
      const response = await fetch("/api/cards?" + params, {
        signal: controller.signal,
      });
      if (!response.ok) throw Error();
      const page: ArticleCard[] = await response.json();
      if (controller.signal.aborted) return;
      const categories = response.headers.get("X-Categories");
      if (categories) onCategories(JSON.parse(categories));
      else
        onCategories((previous) => [
          ...new Set([...previous, ...page.map((c) => c.category)]),
        ]);
      setCards((previous) => [
        ...new Map(
          [...(previous ?? []), ...page].map((c) => [c.id, c]),
        ).values(),
      ]);
      setNext(response.headers.get("X-Next-Cursor"));
    }
    load().catch(() => {
      if (!controller.signal.aborted) fail(true);
    });
    return () => controller.abort();
  }, [filters, cursor, onCategories]);

  useEffect(() => {
    if (!next || !sentinel.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setNext(undefined);
          setCursor(next);
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [next]);

  return (
    <>
      {cards &&
        Array.from(groupByDate(cards)).map(([day, rows]) => (
          <section key={day}>
            <h2>{day}</h2>
            {rows.map((c) => (
              <Story key={c.id} card={c} />
            ))}
          </section>
        ))}
      {failed ? (
        <p role="alert">
          No pudimos cargar las noticias.{" "}
          <button onClick={() => location.reload()}>Reintentar</button>
        </p>
      ) : !cards ? (
        <p role="status">Cargando noticias…</p>
      ) : !cards.length ? (
        <p role="status">
          {new URLSearchParams(filters).has("q")
            ? "Sin resultados."
            : "Todavía no hay noticias."}
        </p>
      ) : next ? (
        <div className="feed-sentinel" ref={sentinel} />
      ) : (
        <p role="status">
          {next === undefined ? "Cargando más…" : "No hay más noticias."}
        </p>
      )}
    </>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => setVisible(window.scrollY > 500);
    update();
    window.addEventListener("scroll", update);
    return () => window.removeEventListener("scroll", update);
  }, []);
  return (
    visible && (
      <button
        className="back-to-top"
        aria-label="Volver arriba"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      >
        Volver arriba
      </button>
    )
  );
}

export function Reader() {
  const [category, select] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);

  const params = new URLSearchParams({ limit: "30" });
  if (category) params.set("category", category);
  if (query) params.set("q", query);
  const filters = params.toString();
  return (
    <main>
      <header>
        <h1>Noema</h1>
        <span>Argentina · Hora local</span>
      </header>
      <div className="tools">
        <p>Una fuente por nota. Resúmenes con IA.</p>
        <input
          type="search"
          aria-label="Buscar"
          placeholder="Buscar"
          maxLength={100}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <select
          aria-label="Categoría"
          value={category}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">Todas las categorías</option>
          {categories
            .toSorted((a, b) => a.localeCompare(b, "es"))
            .map((c) => (
              <option key={c}>{c}</option>
            ))}
        </select>
      </div>
      <Feed key={filters} filters={filters} onCategories={setCategories} />
      <BackToTop />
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
