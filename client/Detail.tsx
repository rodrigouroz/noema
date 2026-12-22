import { Fragment, useCallback, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ExternalLink, ChevronLeft } from "lucide-react";
import {
  External,
  Failure,
  Loading,
  Meta,
  Modal,
  request,
  useData,
  useVotes,
  isFew,
  fewUrl,
  zone,
  type Story,
} from "./shared";

type FullStory = Story & {
  status: string;
  sharedFacts: { text: string; urls: string[] }[];
  attributedClaims: { source: string; claim: string; sourceUrl: string }[];
  articles: {
    url: string;
    name: string;
    title: string;
    headline_tone: string | null;
    published_at: number;
  }[];
};
const reasons = [
  ["error", "Hay un error en la síntesis"],
  ["duplicate", "Este hecho está duplicado"],
  ["misleading", "Una nota está agrupada en el hecho equivocado"],
  ["other", "Otro motivo"],
];
function Report({ id }: { id: string }) {
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  if (sent)
    return (
      <>
        <Dialog.Title>Recibimos tu reporte</Dialog.Title>
        <p>
          Lo revisamos y, si corresponde, corregimos la síntesis o unimos los
          hechos duplicados.
        </p>
        <Dialog.Close autoFocus className="btn btn-primary">
          Cerrar
        </Dialog.Close>
      </>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const reason = form.get("reason");
        if (!reason) {
          setError("Elegí un motivo para enviar el reporte.");
          return;
        }
        const details = String(form.get("details") ?? "");
        setSending(true);
        setError("");
        try {
          await request("stories/" + id + "/report", {
            reason: reason === "other" ? "error" : reason,
            details:
              reason === "other"
                ? `[Otro motivo] ${details.trim()}`.slice(0, 500).trimEnd()
                : details,
          });
          setSent(true);
        } catch {
          setError("No pudimos enviar el reporte. Probá de nuevo.");
        } finally {
          setSending(false);
        }
      }}
    >
      <Dialog.Title>Reportar error o duplicado</Dialog.Title>
      <fieldset className="opts">
        <legend>Elegí un motivo</legend>
        {reasons.map(([value, label]) => (
          <label className="opt" key={label}>
            <input type="radio" name="reason" value={value} />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="lbl">
        Detalle opcional (máximo 500 caracteres)
        <textarea maxLength={500} name="details" />
      </label>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="dlg-actions">
        <Dialog.Close type="button" className="btn btn-ghost">
          Cancelar
        </Dialog.Close>
        <button className="btn btn-primary" disabled={sending}>
          Enviar reporte
        </button>
      </div>
    </form>
  );
}
const toneLabels = new Map([
  ["descriptivo", "Descriptivo"],
  ["critico", "Énfasis crítico"],
  ["cita", "Cita textual"],
  ["alerta", "Alerta"],
  ["favorable", "Énfasis positivo"],
]);

function HeadlineTone({ tone }: { tone: string | null }) {
  const key = tone === "alarmista" ? "alerta" : tone;
  const label = key && toneLabels.get(key);
  if (!label)
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Sin clasificar</span>
      </>
    );
  return (
    <span className="tone" data-tone={key}>
      {label}
    </span>
  );
}
function Comparison({ articles }: { articles: FullStory["articles"] }) {
  return (
    <section className="block">
      <h2>Cómo lo tituló cada medio</h2>
      <p className="block-note">
        Titulares originales, tal como los publicó cada medio. El tono describe
        cómo está escrito el titular, no la postura del medio.
      </p>
      <table className="cmp">
        <thead>
          <tr>
            {[
              "Medio",
              "Titular original",
              "Hora",
              "Tono del titular",
              "Nota original",
            ].map((label, i) => (
              <th scope="col" key={label}>
                {i === 4 ? <span className="sr-only">{label}</span> : label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {articles.map((a) => (
            <tr key={a.url}>
              <td className="c-medio">{a.name}</td>
              <td className="orig-cell">
                <span className="orig">{a.title}</span>
              </td>
              <td className="c-hora">
                <span className="mono">
                  {new Date(a.published_at).toLocaleTimeString("es-AR", {
                    timeZone: zone,
                    hourCycle: "h23",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </td>
              <td className="c-tono">
                <HeadlineTone tone={a.headline_tone} />
              </td>
              <td className="c-link">
                <External
                  className="ext"
                  label={"Leer en " + a.name}
                  url={a.url}
                >
                  <ExternalLink size={17} />
                </External>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
export function Detail({ id }: { id: string }) {
  const {
    data: s,
    error,
    retry,
  } = useData(useCallback(() => request<FullStory>("stories/" + id), [id]));
  const { voteButton, toast } = useVotes();
  const back = (
    <a className="back" href={isFew() ? fewUrl : "/"}>
      <ChevronLeft size={18} />
      Volver a la portada
    </a>
  );
  if (error === 404)
    return (
      <section className="state">
        <h1>No encontramos este hecho</h1>
        {back}
      </section>
    );
  if (!s)
    return (
      <>
        {back}
        {error ? <Failure retry={retry} /> : <Loading />}
      </>
    );
  const outlet = (url: string) =>
    s.articles.find((a) => a.url === url)?.name ?? "Fuente";
  return (
    <>
      {back}
      <header className="fact-head">
        <h1>{s.canonical_headline}</h1>
        <div className="fact-actions">
          {voteButton(s, true)}
          <Meta story={s} />
        </div>
      </header>
      <section className="block">
        <h2>En qué coinciden los medios</h2>
        {s.sharedFacts.length ? (
          <ul className="agree">
            {s.sharedFacts.map(({ text, urls }) => (
              <li key={text}>
                {text}{" "}
                {urls.map((url, i) => (
                  <Fragment key={url}>
                    {i > 0 && <span className="separator"> · </span>}
                    <External className="src" url={url} label={outlet(url)} />
                  </Fragment>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p>Todavía no hay coincidencias confirmadas por dos medios.</p>
        )}
      </section>
      <section className="block">
        <h2>Qué dice cada versión</h2>
        {s.attributedClaims.length ? (
          <div className="versions">
            {s.attributedClaims.map((c) => (
              <figure className="version" key={c.claim}>
                <blockquote>{c.claim}</blockquote>
                <figcaption>
                  <span className="who">{c.source}</span> /{" "}
                  <External url={c.sourceUrl} label={outlet(c.sourceUrl)} />
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p>
            {s.source_count === 1
              ? "Solo un medio publicó este hecho."
              : s.status === "pending"
                ? "Todavía no hay versiones comparadas."
                : `Los ${s.source_count} medios cuentan el hecho de la misma manera: no hay versiones distintas para comparar.`}
          </p>
        )}
      </section>
      <Comparison articles={s.articles} />
      <div className="report-row">
        <Modal trigger="Reportar error o duplicado">
          <Report id={id} />
        </Modal>
      </div>
      {toast}
    </>
  );
}
