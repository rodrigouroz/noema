import { useEffect, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export type Story = {
  id: string;
  canonical_headline: string;
  votes_count: number;
  source_count: number;
  updated_at: number;
};
// Keep a compact edition readable even if the leading fact repeats
// the headline exactly. Preserve its links and attributed context.
export function repeatsHeadline(headline: string, text: string) {
  const key = (s: string) =>
    s.trim().replace(/\.$/u, "").replace(/\s+/gu, " ").toLowerCase();
  const title = key(headline),
    body = key(text).replace(/\b(reabrió|abrió|cerró) sus puertas$/u, "$1");
  const withoutArticle = (s: string) => s.replace(/^(?:la|las|el|los)\s+/u, "");
  if (title === key(text) || withoutArticle(title) === withoutArticle(body))
    return true;
  // A common short headline puts just the verb first. Keep the order
  // of every other word, including negations, roles and qualifiers.
  const [verb, ...rest] = title.split(" ");
  return /(?:ó|aron|ieron)$/u.test(verb) && [...rest, verb].join(" ") === body;
}
export const zone = "America/Argentina/Buenos_Aires";
export const fewUrl = "/?vista=pocos";
export const isFew = () =>
  new URLSearchParams(location.search).get("vista") === "pocos";
export async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    "/api/" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!res.ok) throw res.status;
  return res.json();
}
export function useData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<number>();
  const [attempt, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setError(undefined);
    load().then(
      (value) => {
        if (active) setData(value);
      },
      (e) => {
        if (active) setError(typeof e === "number" ? e : 500);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, load]);
  return { data, error, retry: () => reload((n) => n + 1) };
}
export function Loading() {
  return (
    <div aria-busy="true" aria-label="Cargando">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="sk-row">
          <div className="sk sk-vote" />
          <div>
            {["100%", "70%", "90%", "28%"].map((width, j) => (
              <div
                key={width}
                style={{ width }}
                className={j < 2 ? "sk sk-title" : "sk sk-line"}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
export function Failure({ retry }: { retry: () => void }) {
  return (
    <section role="alert" className="state">
      <h2>No pudimos cargar la edición</h2>
      <p>Falló la conexión con Noema. Revisá tu conexión y volvé a intentar.</p>
      <button className="btn btn-primary" onClick={retry}>
        Reintentar
      </button>
    </section>
  );
}
export function External({
  url,
  label,
  children,
  className,
}: {
  url: string;
  label: string;
  children?: ReactNode;
  className?: string;
}) {
  if (!/^https?:\/\//i.test(url)) return null;
  return (
    <a
      className={className}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label + " (se abre en una pestaña nueva)"}
    >
      {children ?? label}
    </a>
  );
}
export function Modal({
  trigger,
  children,
}: {
  trigger: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className="btn btn-quiet">{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dlg dlg-in" aria-describedby={undefined}>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function ago(time: number) {
  const min = Math.max(0, Math.floor((Date.now() - time) / 60000));
  return min < 60 ? min + " min" : Math.floor(min / 60) + " h";
}
export function Meta({ story: s }: { story: Story }) {
  return (
    <p className="fact-meta">
      <span className="mono">{s.source_count}</span>{" "}
      {s.source_count === 1 ? "medio" : "medios"} · actualizado hace{" "}
      <span className="mono">{ago(s.updated_at)}</span>
    </p>
  );
}
export function useVotes() {
  const [changes, setChanges] = useState<Record<string, number>>({});
  const [failure, setFailure] = useState(0);
  useEffect(() => {
    if (failure) {
      const timer = setTimeout(() => setFailure(0), 4500);
      return () => clearTimeout(timer);
    }
  }, [failure]);
  function voteButton(s: Story, detail = false) {
    const key = "noema.vote." + s.id;
    let saved = false;
    try {
      saved = localStorage.getItem(key) === "1";
    } catch {}
    const voted = saved || key in changes;
    const count = s.votes_count + (changes[key] ?? 0);
    async function submit() {
      if (voted) return;
      setChanges((old) => ({ ...old, [key]: 1 }));
      try {
        const response = await request<{ ok: boolean; added: boolean }>(
          "stories/" + encodeURIComponent(s.id) + "/vote",
          {},
        );
        if (!response.ok) throw Error();
        if (!response.added) setChanges((old) => ({ ...old, [key]: 0 }));
        try {
          localStorage.setItem(key, "1");
        } catch {}
      } catch {
        setChanges((old) => {
          const next = { ...old };
          delete next[key];
          return next;
        });
        setFailure(Date.now());
      }
    }
    const label = voted ? "Votado" : "Votar";
    return (
      <button
        disabled={voted}
        aria-pressed={voted}
        aria-label={label + ", " + count + " votos, " + s.canonical_headline}
        onClick={submit}
        className={
          "vote " + (detail ? "vote-lg " : "") + (changes[key] ? "bump" : "")
        }
      >
        <span className="tri" />
        {detail && label}
        <span className="n">{count}</span>
      </button>
    );
  }
  return {
    voteButton,
    toast: failure ? (
      <div className="toast" role="alert">
        No pudimos registrar tu voto. Probá de nuevo.
      </div>
    ) : null,
  };
}
