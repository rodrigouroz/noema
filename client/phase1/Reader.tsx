import { useState, useEffect, useRef, useCallback, type ReactNode } from "react";
import type { ArticleCard } from "../../src/cards/card";

const FIRST_LIMIT = 12;
const PAGE_LIMIT = 10;
const DEBOUNCE_MS = 250;

const timeZone = "America/Argentina/Buenos_Aires";
const date = new Intl.DateTimeFormat("es-AR", { timeZone, dateStyle: "full" });
const shortDate = new Intl.DateTimeFormat("es-AR", {
  timeZone,
  day: "numeric",
  month: "long",
});
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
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

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function foldedWithMap(value: string) {
  let out = "";
  const map: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const f = fold(value[i]);
    for (const ch of f) {
      out += ch;
      map.push(i);
    }
  }
  return { out, map };
}

function searchTerms(q: string) {
  return fold(q.trim()).split(/\s+/).filter(Boolean);
}

export function highlightText(text: string, query: string): ReactNode {
  const ts = searchTerms(query);
  if (!ts.length) return text;
  const { out, map } = foldedWithMap(text);
  const ranges: [number, number][] = [];
  for (const t of ts) {
    let i = 0;
    while ((i = out.indexOf(t, i)) !== -1) {
      ranges.push([map[i], map[i + t.length - 1] + 1]);
      i += t.length;
    }
  }
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const parts: ReactNode[] = [];
  let pos = 0;
  for (let i = 0; i < merged.length; i++) {
    const [a, b] = merged[i];
    if (a > pos) parts.push(text.slice(pos, a));
    parts.push(<mark key={i}>{text.slice(a, b)}</mark>);
    pos = b;
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

function formatEventDate(c: ArticleCard) {
  if (!c.canonical_event_date || c.date_precision === "unknown") return null;
  const [y, m, d] = c.canonical_event_date.split("-").map(Number);
  if (c.date_precision === "month")
    return eventMonth.format(new Date(Date.UTC(y, m - 1, 15, 12)));
  return eventDay.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get("q") ?? "",
    category: params.get("categoria") ?? "",
  };
}

function syncUrlState(q: string, category: string) {
  const params = new URLSearchParams(window.location.search);
  if (q) params.set("q", q);
  else params.delete("q");
  if (category) params.set("categoria", category);
  else params.delete("categoria");
  const qs = params.toString();
  const nextUrl = window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
  window.history.replaceState(null, "", nextUrl);
}

function endText(cards: ArticleCard[], query: string, category: string) {
  const n = cards.length;
  if (searchTerms(query).length > 0) {
    return `No hay más resultados · ${n} ${n === 1 ? "noticia" : "noticias"}`;
  }
  const nounBase = n === 1 ? "noticia" : "noticias";
  const noun = category ? `${nounBase} de ${category}` : nounBase;
  const dayKeys = new Set(cards.map((c) => dayKeyFmt.format(c.published_at)));
  if (dayKeys.size <= 1) {
    const onlyDay = dayKeys.values().next().value;
    const today = dayKeyFmt.format(Date.now());
    if (!onlyDay || onlyDay === today) {
      return `Llegaste al final · ${n} ${noun} de hoy`;
    }
    return `Llegaste al final · ${n} ${noun} del ${shortDate.format(cards[0].published_at)}`;
  }
  return `Llegaste al final · ${n} ${noun} de los últimos ${dayKeys.size} días`;
}

function SkeletonRows({ label }: { label: string }) {
  return (
    <div className="more">
      <div className="sk-list" aria-hidden="true">
        <div className="sk-row">
          <div className="sk-byline">
            <span className="sk w-10" />
            <span className="sk w-16" />
          </div>
          <div className="sk-body">
            <span className="sk sk-h w-90" />
            <span className="sk sk-h w-60" />
            <span className="sk w-40 sk-meta" />
            <span className="sk w-95" />
            <span className="sk w-80" />
            <span className="sk w-70" />
          </div>
        </div>
        <div className="sk-row">
          <div className="sk-byline">
            <span className="sk w-10" />
            <span className="sk w-16" />
          </div>
          <div className="sk-body">
            <span className="sk sk-h w-80" />
            <span className="sk sk-h w-50" />
            <span className="sk w-40 sk-meta" />
            <span className="sk w-90" />
            <span className="sk w-75" />
          </div>
        </div>
      </div>
      <p className="more-label">{label}</p>
    </div>
  );
}

function Story({ card: c, query }: { card: ArticleCard; query: string }) {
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
        <h3>{highlightText(c.neutral_headline, query)}</h3>
        <div className="meta">
          <a href={c.source_url} target="_blank" rel="noreferrer">
            {c.facts.length > 0 ? "Hechos según" : "Declaraciones según"}{" "}
            {highlightText(c.outlet, query)} <span aria-hidden>↗</span>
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
              <li key={i}>{highlightText(f, query)}</li>
            ))}
          </ul>
        )}
        {c.attributions.length > 0 && (
          <aside>
            <strong>Declaraciones</strong>
            {c.attributions.map((a, i) => (
              <p key={i}>{highlightText(a, query)}</p>
            ))}
          </aside>
        )}
      </div>
    </article>
  );
}

function Feed({
  category,
  query,
  searchPending,
  onCategories,
  onDropCategory,
  onResetAll,
  onBackToTop,
  onAnnounce,
}: {
  category: string;
  query: string;
  searchPending: boolean;
  onCategories: React.Dispatch<React.SetStateAction<string[]>>;
  onDropCategory: () => void;
  onResetAll: () => void;
  onBackToTop: () => void;
  onAnnounce: (message: string) => void;
}) {
  const [cards, setCards] = useState<ArticleCard[]>();
  const [totalCount, setTotalCount] = useState<number>();
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState<string | null>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorFirst, setErrorFirst] = useState(false);
  const [errorMore, setErrorMore] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const searching = searchTerms(query).length > 0;

  useEffect(() => {
    const controller = new AbortController();
    const isFirstPage = cursor === "";
    const params = new URLSearchParams({
      limit: String(isFirstPage ? FIRST_LIMIT : PAGE_LIMIT),
    });
    if (category) params.set("category", category);
    if (query) params.set("q", query);
    if (cursor) params.set("cursor", cursor);

    loadingRef.current = true;
    if (isFirstPage) {
      setErrorFirst(false);
    } else {
      setLoadingMore(true);
      setErrorMore(false);
      onAnnounce("Cargando más noticias");
    }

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

      const nextCursor = response.headers.get("X-Next-Cursor");
      const totalHeader = response.headers.get("X-Total-Count");
      const parsedTotal =
        totalHeader !== null && /^\d+$/.test(totalHeader)
          ? Number(totalHeader)
          : undefined;

      setCards((previous) => {
        const prev = isFirstPage ? [] : (previous ?? []);
        const merged = [
          ...new Map([...prev, ...page].map((c) => [c.id, c])).values(),
        ];
        const added = merged.length - prev.length;
        if (isFirstPage) {
          const count = parsedTotal ?? merged.length;
          setTotalCount(count);
          if (searching) {
            onAnnounce(
              count === 0
                ? `Sin resultados para ${query}`
                : `${count} ${count === 1 ? "resultado" : "resultados"} para ${query}`,
            );
          }
        } else {
          if (parsedTotal !== undefined) setTotalCount(parsedTotal);
          onAnnounce(
            nextCursor === null
              ? `Se cargaron ${added} noticias más. Llegaste al final de la lista`
              : `Se cargaron ${added} noticias más`,
          );
        }
        return merged;
      });
      setNext(nextCursor);
      setLoadingMore(false);
      loadingRef.current = false;
    }

    load().catch(() => {
      if (controller.signal.aborted) return;
      loadingRef.current = false;
      setLoadingMore(false);
      if (isFirstPage) {
        setErrorFirst(true);
      } else {
        setErrorMore(true);
        onAnnounce("No pudimos cargar más noticias");
      }
    });

    return () => {
      controller.abort();
      loadingRef.current = false;
    };
  }, [category, query, cursor, retryToken, onCategories, onAnnounce, searching]);

  useEffect(() => {
    if (
      !next ||
      loadingMore ||
      errorMore ||
      searchPending ||
      !sentinel.current
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          !loadingRef.current
        ) {
          observer.disconnect();
          setLoadingMore(true);
          setCursor(next);
        }
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [next, loadingMore, errorMore, searchPending]);

  const handleRetryFirst = () => {
    setErrorFirst(false);
    setRetryToken((n) => n + 1);
  };

  const handleRetryMore = () => {
    setErrorMore(false);
    setRetryToken((n) => n + 1);
  };

  if (searchPending) {
    return (
      <>
        <div className="results-bar">
          <p>Buscando…</p>
        </div>
        <SkeletonRows label="Buscando…" />
      </>
    );
  }

  if (errorFirst) {
    return (
      <div className="more-error" role="alert">
        <p>No pudimos cargar las noticias.</p>
        <button type="button" onClick={handleRetryFirst}>
          Reintentar
        </button>
      </div>
    );
  }

  if (!cards) {
    return (
      <>
        {searching && (
          <div className="results-bar">
            <p>Buscando…</p>
          </div>
        )}
        <SkeletonRows label={searching ? "Buscando…" : "Cargando noticias…"} />
      </>
    );
  }

  if (!cards.length) {
    if (searching) {
      return (
        <div className="empty">
          <h2>No encontramos noticias para “{query}”</h2>
          <p>
            {category ? "Puede que esté en otra categoría. " : ""}Revisá la
            ortografía o probá con una palabra más general.
          </p>
          <div className="empty-actions">
            {category && (
              <button type="button" className="primary" onClick={onDropCategory}>
                Buscar “{query}” en todas las categorías
              </button>
            )}
            <button type="button" onClick={onResetAll}>
              Ver todas las noticias
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="empty">
        <p role="status">Todavía no hay noticias.</p>
      </div>
    );
  }

  const displayTotal = totalCount ?? cards.length;
  const done = next === null;

  return (
    <>
      {searching && (
        <div className="results-bar">
          <p>
            <strong>{displayTotal}</strong>{" "}
            {displayTotal === 1 ? "resultado" : "resultados"} para{" "}
            <strong>“{query}”</strong>
            {category && (
              <>
                {" "}
                en <strong>{category}</strong>
              </>
            )}
          </p>
        </div>
      )}
      <div className="feed">
        {Array.from(groupByDate(cards)).map(([day, rows]) => (
          <section key={day}>
            <h2>{day}</h2>
            {rows.map((c) => (
              <Story key={c.id} card={c} query={query} />
            ))}
          </section>
        ))}
      </div>
      {!done && !loadingMore && !errorMore && (
        <div className="sentinel" ref={sentinel} aria-hidden="true" />
      )}
      {loadingMore && <SkeletonRows label="Cargando más noticias…" />}
      {errorMore && (
        <div className="more-error" role="alert">
          <p>No pudimos cargar más noticias.</p>
          <button type="button" onClick={handleRetryMore}>
            Reintentar
          </button>
        </div>
      )}
      {done && (
        <div className="list-end">
          <p>{endText(cards, query, category)}</p>
          <button type="button" className="link-btn" onClick={onBackToTop}>
            Volver arriba
          </button>
        </div>
      )}
    </>
  );
}

function BackToTop({ onClick }: { onClick: () => void }) {
  const [rendered, setRendered] = useState(false);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let ticking = false;
    const update = () => {
      ticking = false;
      const show = window.scrollY > window.innerHeight * 1.5;
      if (show) {
        if (hideTimer.current) {
          clearTimeout(hideTimer.current);
          hideTimer.current = null;
        }
        setRendered(true);
        requestAnimationFrame(() => setVisible(true));
      } else {
        setVisible(false);
        const reduce = prefersReducedMotion();
        if (hideTimer.current) clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(
          () => setRendered(false),
          reduce ? 0 : 180,
        );
      }
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  return (
    <button
      type="button"
      className={`totop${visible ? " is-visible" : ""}`}
      aria-label="Volver arriba, a la búsqueda y los filtros"
      hidden={!rendered}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 19V5.5M6 11.5l6-6 6 6" />
      </svg>
      <span className="totop-label">Arriba</span>
    </button>
  );
}

export function Reader() {
  const initial = readUrlState();
  const [category, setCategory] = useState(initial.category);
  const [categories, setCategories] = useState<string[]>([]);
  const [input, setInput] = useState(initial.q);
  const [query, setQuery] = useState(initial.q.trim());
  const [searchPending, setSearchPending] = useState(false);
  const [liveMessage, setLiveMessage] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const announce = useCallback((message: string) => {
    setLiveMessage(message);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readUrlState();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      setInput(next.q);
      setQuery(next.q.trim());
      setCategory(next.category);
      setSearchPending(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    };
  }, []);

  const handleInputChange = (value: string) => {
    setInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = value.trim();
    if (trimmed && trimmed !== query) {
      setSearchPending(true);
    } else if (!trimmed) {
      setSearchPending(false);
    }
    debounceRef.current = setTimeout(() => {
      setQuery(trimmed);
      setSearchPending(false);
      syncUrlState(trimmed, category);
    }, DEBOUNCE_MS);
  };

  const clearSearch = (focusInput: boolean, clearCategory = false) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const nextCategory = clearCategory ? "" : category;
    setInput("");
    setQuery("");
    setSearchPending(false);
    if (clearCategory) setCategory("");
    syncUrlState("", nextCategory);
    announce("Búsqueda borrada");
    if (focusInput) inputRef.current?.focus({ preventScroll: true });
  };

  const handleCategoryChange = (nextCategory: string) => {
    setCategory(nextCategory);
    syncUrlState(query, nextCategory);
  };

  const handleDropCategory = () => {
    setCategory("");
    syncUrlState(query, "");
  };

  const handleBackToTop = useCallback(() => {
    const reduce = prefersReducedMotion();
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    const focusTools = () => toolsRef.current?.focus({ preventScroll: true });
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    if (reduce) focusTools();
    else focusTimerRef.current = setTimeout(focusTools, 450);
  }, []);

  const sortedCategories = categories.toSorted((a, b) =>
    a.localeCompare(b, "es"),
  );

  return (
    <>
      <main>
        <header>
          <h1>Noema</h1>
          <span>Argentina · Hora local</span>
        </header>
        <div
          className="tools"
          id="tools"
          ref={toolsRef}
          tabIndex={-1}
          aria-label="Búsqueda y filtros"
        >
          <p className="tagline">Una fuente por nota. Resúmenes con IA.</p>
          <form
            className="search"
            role="search"
            action="#"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              inputRef.current?.blur();
            }}
          >
            <label className="sr-only" htmlFor="q">
              Buscar en las noticias
            </label>
            <svg
              className="search-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="6.5" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input
              ref={inputRef}
              id="q"
              name="q"
              type="search"
              maxLength={100}
              placeholder="Buscar en las noticias"
              enterKeyHint="search"
              spellCheck={false}
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && input) {
                  e.preventDefault();
                  clearSearch(true);
                }
              }}
            />
            <button
              type="button"
              className="search-clear"
              aria-label="Limpiar búsqueda"
              hidden={!input}
              onClick={() => clearSearch(true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </button>
          </form>
          <select
            aria-label="Categoría"
            value={category}
            onChange={(e) => handleCategoryChange(e.target.value)}
          >
            <option value="">Todas las categorías</option>
            {sortedCategories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <Feed
          key={`${category}\0${query}`}
          category={category}
          query={query}
          searchPending={searchPending}
          onCategories={setCategories}
          onDropCategory={handleDropCategory}
          onResetAll={() => clearSearch(true, true)}
          onBackToTop={handleBackToTop}
          onAnnounce={announce}
        />
        <p className="sr-only" role="status" aria-live="polite">
          {liveMessage}
        </p>
      </main>
      <BackToTop onClick={handleBackToTop} />
    </>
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
