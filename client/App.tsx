import { useEffect, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import * as Dialog from "@radix-ui/react-dialog";
import { Sun, Moon, Search, X } from "lucide-react";
import { Detail } from "./Detail";
import {
  External,
  Failure,
  Loading,
  Meta,
  Modal,
  request,
  repeatsHeadline,
  useData,
  useVotes,
  isFew,
  fewUrl,
  zone,
  ago,
  type Story,
} from "./shared";

type Row = Story & { summary: string | null; sources: string[] };
const tabs = { top: "Relevantes hoy", few: "Cubierto por pocos" };
const views = ["top", "few"] as const;
async function edition() {
  const [top, few] = await Promise.all(
    views.map((view) =>
      request<{ stories: Row[] }>(
        "stories?view=" + view + "&limit=100&edition=24h",
      ),
    ),
  );
  return { top: top.stories, few: few.stories };
}
const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function Stories({
  rows,
  voteButton,
  suffix = "",
  lead = false,
}: {
  rows: Row[];
  voteButton: ReturnType<typeof useVotes>["voteButton"];
  suffix?: string;
  lead?: boolean;
}) {
  return (
    <ol className="stories">
      {rows.map((s, i) => (
        <li key={s.id} className={"story" + (lead && !i ? " lead" : "")}>
          {voteButton(s)}
          <div className="story-body">
            <h2>
              <a href={"/hecho/" + encodeURIComponent(s.id) + suffix}>
                {s.canonical_headline}
              </a>
            </h2>
            {s.summary && !repeatsHeadline(s.canonical_headline, s.summary) && (
              <p className="dek">{s.summary}</p>
            )}
            <Meta story={s} />
          </div>
        </li>
      ))}
    </ol>
  );
}

const archive = () => request<{ stories: Row[] }>("stories?view=top&limit=100");
function Archive() {
  const { data, error, retry } = useData(archive);
  const { voteButton, toast } = useVotes();
  return (
    <>
      <section className="edition">
        <a className="back" href="/">
          Volver a la portada
        </a>
        <h1>Archivo</h1>
      </section>
      {error ? (
        <Failure retry={retry} />
      ) : !data ? (
        <Loading />
      ) : data.stories.length ? (
        <Stories
          rows={data.stories}
          voteButton={voteButton}
          suffix="?vista=archivo"
        />
      ) : (
        <p className="state">Todavía no hay noticias publicadas.</p>
      )}
      {toast}
    </>
  );
}

function Cover() {
  const { data, error, retry } = useData(edition);
  const [few, setFew] = useState(isFew);
  const [query, setQuery] = useState("");
  const { voteButton, toast } = useVotes();
  useEffect(() => {
    function sync() {
      setFew(isFew());
      setQuery("");
    }
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const view = few ? "few" : "top";
  const filter = normalize(query.trim());
  const rows = data?.[view].filter((s) =>
    normalize(
      [s.canonical_headline, s.summary, ...s.sources].join(" "),
    ).includes(filter),
  );
  const date = new Date().toLocaleDateString("es-AR", {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const latest = data && Math.max(...data[view].map((s) => s.updated_at));
  return (
    <>
      <section className="edition">
        <h1>Lo que pasó en las últimas 24 horas</h1>
        <div className="subbar">
          <p className="edition-meta">
            {date[0].toUpperCase() + date.slice(1)} · 14 medios en el catálogo{" "}
            {latest && latest > 0 ? (
              <>
                · actualizado hace <span className="mono">{ago(latest)}</span>
              </>
            ) : null}
          </p>
          <div className="search">
            <Search size={16} />
            <input
              aria-label="Buscar por tema o medio"
              placeholder="Buscar por tema o medio"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button aria-label="Borrar búsqueda" onClick={() => setQuery("")}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>
      </section>
      <Tabs.Root
        value={view}
        onValueChange={(v) => {
          history.pushState(null, "", v === "few" ? fewUrl : "/");
          setFew(v === "few");
          setQuery("");
        }}
      >
        <Tabs.List className="tabs" aria-label="Edición">
          {views.map((v) => (
            <Tabs.Trigger key={v} className="tab" value={v}>
              {tabs[v]} <span className="count">{data?.[v].length}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {views.map((v) => (
          <Tabs.Content key={v} value={v}>
            {few && (
              <p className="tab-help">
                Titulares originales de uno o dos medios. Todavía no hay una
                síntesis corroborada.
              </p>
            )}
            {error ? (
              <Failure retry={retry} />
            ) : !rows ? (
              <Loading />
            ) : !rows.length ? (
              <section className="state">
                {filter ? (
                  <>
                    <h2>No hay resultados para esa búsqueda</h2>
                    <button
                      className="btn btn-quiet"
                      onClick={() => setQuery("")}
                    >
                      Limpiar búsqueda
                    </button>
                  </>
                ) : (
                  <>
                    <h2>Todavía no hay hechos en esta edición</h2>
                    <p>
                      Estamos comparando las notas recibidas. Actualizamos la
                      edición cada 15 minutos.
                    </p>
                    <button className="btn btn-primary" onClick={retry}>
                      Actualizar
                    </button>
                  </>
                )}
              </section>
            ) : (
              <>
                <Stories
                  rows={rows}
                  voteButton={voteButton}
                  suffix={few ? "?vista=pocos" : ""}
                  lead={!few && !filter}
                />
                {!filter && (
                  <div className="edition-close">
                    <div className="rule">
                      <span />
                    </div>
                    <p>
                      {rows.length === 1
                        ? "1 noticia"
                        : rows.length + " noticias"}{" "}
                      en esta edición
                    </p>
                    <p className="next">
                      Próxima actualización en{" "}
                      <span className="mono">~15 min</span> ·{" "}
                      <a href={few ? "/" : fewUrl}>
                        {tabs[few ? "top" : "few"]} →
                      </a>
                    </p>
                  </div>
                )}
              </>
            )}
          </Tabs.Content>
        ))}
      </Tabs.Root>
      {toast}
    </>
  );
}
const sources = () =>
  request<{ sources: { domain: string; name: string }[] }>("sources");
function Catalog() {
  const { data, error, retry } = useData(sources);
  return (
    <>
      <Dialog.Title>Los 14 medios</Dialog.Title>
      {error ? (
        <Failure retry={retry} />
      ) : (
        <div className="catalog">
          {data?.sources.map((s) => (
            <External
              key={s.domain}
              url={"https://" + s.domain}
              label={s.name}
            />
          )) ?? "Cargando…"}
        </div>
      )}
      <Dialog.Close className="btn btn-primary">Cerrar</Dialog.Close>
    </>
  );
}
const github = "https://github.com/rodrigouroz/noema";
function BuildInfo() {
  const version = import.meta.env.NOEMA_VERSION;
  const commit = import.meta.env.NOEMA_COMMIT;
  const editorial = import.meta.env.NOEMA_EDITORIAL;
  return (
    <p className="footer-build">
      <span>
        {version && commit ? (
          <>
            Aplicación {version} ·{" "}
            <External
              url={github + "/commit/" + commit}
              label={"Ver commit " + commit.slice(0, 7) + " en GitHub"}
              className="mono"
            >
              {commit.slice(0, 7)}
            </External>
          </>
        ) : (
          "Compilación local"
        )}
      </span>
      {editorial && <span>Motor editorial {editorial}</span>}
    </p>
  );
}
export function App() {
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#121317" : "#FAF9F6");
  }, [dark]);
  const id = location.pathname.match(/^\/hecho\/([^/]+)\/?$/)?.[1];
  return (
    <>
      <a className="skip" href="#main">
        Saltar al contenido
      </a>
      <header className="site-header">
        <div className="wrap header-in">
          <a className="brand" href="/">
            <span className="brand-name">Noema</span>
            <span className="brand-tag">Noticias argentinas, cruzadas</span>
          </a>
          <div className="flex items-center gap-2">
            <button
              className="icon"
              aria-label="Modo oscuro"
              aria-pressed={dark}
              onClick={() => {
                setDark(!dark);
                try {
                  localStorage.theme = dark ? "light" : "dark";
                } catch {}
              }}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <External className="gh" url={github} label="Código abierto">
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                aria-hidden="true"
              >
                <path
                  fill="currentColor"
                  d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.74-3.65 3.94.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
                />
              </svg>{" "}
              Código abierto
            </External>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="wrap">
        {id ? (
          <Detail id={id} />
        ) : /^\/archivo\/?$/.test(location.pathname) ? (
          <Archive />
        ) : (
          <Cover />
        )}
      </main>
      <footer className="site-footer">
        <div className="wrap footer-in">
          <div className="footer-about">
            <p className="footer-brand">Noema</p>
            <p>
              Agrupa las notas de 14 medios argentinos sobre un mismo hecho y
              muestra los hechos corroborados, las versiones atribuidas y el
              enfoque de cada medio.
            </p>
            <BuildInfo />
          </div>
          <nav className="footer-links">
            <a href="/archivo">Archivo</a>
            <External url={github} label="Código en GitHub · AGPL-3.0" />
            <Modal trigger="Los 14 medios">
              <Catalog />
            </Modal>
          </nav>
        </div>
      </footer>
    </>
  );
}
