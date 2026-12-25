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
  repeatsHeadline,
  useData,
  useVotes,
  isFew,
  fewUrl,
  zone,
  type Story,
} from "./shared";

type FullStory = Story & {
  status: string;
  sharedFacts: {
    text: string;
    urls: string[];
    evidence: {
      url: string;
      field: string;
      quote?: string;
      titleContext?: { passage: number; phrase: string };
      aliasContext?: {
        passage: number;
        field: string;
        phrase: string;
        value: string;
      };
    }[];
  }[];
  attributedClaims: {
    source: string;
    claim: string;
    sourceUrl: string;
    kind: keyof typeof attribution;
    evidence: {
      field: string;
      quote?: string;
      context?: { role: "actor" | "time" | "period"; phrase: string };
    };
  }[];
  articles: {
    source_id?: string;
    url: string;
    name: string;
    title: string;
    headline_tone: string | null;
    focus?: string;
    focusEvidence?: { phrase: string; field?: string };
    origin?: number;
    wording?: { kind: string; text: string } | null;
    published_at: number | null;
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
const attribution = {
  declaracion: "Declaración",
  pronostico: "Pronóstico",
  discrepancia: "Versiones en conflicto",
  dato: "Dato atribuido",
};
const date = (time: number, full = false) =>
  new Intl.DateTimeFormat("es-AR", {
    timeZone: zone,
    day: "2-digit",
    month: full ? "long" : "2-digit",
    year: full ? "numeric" : undefined,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
const toneLabels = new Map([
  ["pregunta", "Pregunta"],
  ["cita", "Comillas"],
  ["cifras", "Cifras"],
  ["exclamacion", "Exclamación"],
  ["enunciativo", "Enunciado"],
]);
function HeadlineTone({ tone: key }: { tone: string | null }) {
  const label = key && toneLabels.get(key);
  if (!label)
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Sin marca destacada</span>
      </>
    );
  return (
    <span className="tone" data-tone={key}>
      {label}
    </span>
  );
}
function Original({ article }: { article: FullStory["articles"][number] }) {
  const evidence = article.focusEvidence;
  const phrase =
    evidence?.field && evidence.field !== "título"
      ? undefined
      : evidence?.phrase;
  const at = phrase ? article.title.indexOf(phrase) : -1;
  if (!phrase || at < 0) return <>{article.title}</>;
  return (
    <>
      {article.title.slice(0, at)}
      <mark>{phrase}</mark>
      {article.title.slice(at + phrase.length)}
    </>
  );
}
function Excerpts({
  references,
  outlet,
}: {
  references: { url: string; quote?: string }[];
  outlet: (url: string) => string;
}) {
  const quoted = references.filter((ref) => ref.quote);
  if (!quoted.length) return null;
  return (
    <details className="excerpts">
      <summary>
        {quoted.length > 1 ? "Ver citas originales" : "Ver cita original"}
      </summary>
      {quoted.map(({ url, quote }) => (
        <blockquote cite={url} key={url}>
          <strong>{outlet(url)}</strong> · «{quote}»
        </blockquote>
      ))}
    </details>
  );
}
// A source's publication date is not the date of the event or the cutoff
// of a statistic. Display it as provenance right beside its own claim.
const publicationDate = new Intl.DateTimeFormat("es-AR", {
  timeZone: zone,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function SourceDate({ time }: { time: number | null | undefined }) {
  if (time == null || !Number.isFinite(time))
    return <span className="source-date">Nota sin fecha informada</span>;
  return (
    <span className="source-date">
      Nota del{" "}
      <time dateTime={new Date(time).toISOString()}>
        {publicationDate.format(time)} ART
      </time>
    </span>
  );
}
function Comparison({ articles }: { articles: FullStory["articles"] }) {
  const byOutlet = new Map<string, FullStory["articles"]>();
  for (const a of articles) {
    const key = a.source_id ?? a.name;
    const group = byOutlet.get(key) ?? [];
    group.push(a);
    byOutlet.set(key, group);
  }
  const sharedOrigin = (a: FullStory["articles"][number]) => {
    if (!a.origin) return;
    const others = new Set(
      articles
        .filter((b) => b.origin === a.origin && b.name !== a.name)
        .map((b) => b.name),
    );
    return others.size ? [...others].join(", ") : undefined;
  };
  return (
    <section className="block">
      <h2>Cómo lo cubrió cada medio</h2>
      <p className="block-note">
        {articles.some((a) => a.focusEvidence?.phrase)
          ? "El subrayado señala las palabras que sustentan cada enfoque. "
          : ""}
        Las horas corresponden a la Argentina.
      </p>
      <table className="cmp">
        <thead>
          <tr>
            {[
              "Medio",
              "Enfoque y titular",
              "Fecha y hora",
              "Forma",
              "Nota original",
            ].map((label, i) => (
              <th scope="col" key={label}>
                {i === 4 ? <span className="sr-only">{label}</span> : label}
              </th>
            ))}
          </tr>
        </thead>
        {[...byOutlet].map(([key, group]) => (
          <tbody key={key}>
            {group.map((a, i) => (
              <tr key={a.url}>
                {i === 0 && (
                  <th
                    className="c-medio"
                    scope="rowgroup"
                    rowSpan={group.length}
                  >
                    {a.name}
                    {group.length > 1 && (
                      <span className="article-count">
                        {group.length} notas
                      </span>
                    )}
                  </th>
                )}
                <td className="orig-cell">
                  {a.focus && <p className="focus">{a.focus}</p>}
                  {a.focusEvidence?.field &&
                    a.focusEvidence.field !== "título" && (
                      <p className="focus-quote">
                        {a.focusEvidence.field === "bajada"
                          ? "Bajada"
                          : "Extracto"}{" "}
                        · «<mark>{a.focusEvidence.phrase}</mark>»
                      </p>
                    )}
                  <span className="orig">
                    <Original article={a} />
                  </span>
                  {a.wording && (
                    <p className="same-origin">
                      {a.wording.kind === "comillas"
                        ? "Entre comillas"
                        : "Expresión destacada"}{" "}
                      · «{a.wording.text}»
                    </p>
                  )}
                  {sharedOrigin(a) && (
                    <p className="same-origin">
                      Posible origen común con {sharedOrigin(a)}. Se cuenta una
                      sola vez.
                    </p>
                  )}
                </td>
                <td className="c-hora">
                  {a.published_at === null ? (
                    <span className="mono">Sin fecha informada</span>
                  ) : (
                    <time
                      className="mono"
                      dateTime={new Date(a.published_at).toISOString()}
                    >
                      {date(a.published_at)}
                    </time>
                  )}
                </td>
                <td className="c-tono">
                  <HeadlineTone tone={a.headline_tone} />
                </td>
                <td className="c-link">
                  <External
                    className="ext"
                    label={
                      "Leer en " +
                      a.name +
                      (group.length > 1
                        ? ", nota " + (i + 1) + " de " + group.length
                        : "")
                    }
                    url={a.url}
                  >
                    <ExternalLink size={17} />
                  </External>
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}
// Also rendered offline from accepted evaluations. This component has no
// access to publication state, voting or the public API.
export function EditionContent({
  story: s,
}: {
  story: Pick<
    FullStory,
    "canonical_headline" | "sharedFacts" | "attributedClaims" | "articles"
  >;
}) {
  const titleIsFact =
    s.sharedFacts.length > 0 &&
    repeatsHeadline(s.canonical_headline, s.sharedFacts[0].text);
  const outlet = (url: string) =>
    s.articles.find((a) => a.url === url)?.name ?? "Fuente";
  return (
    <>
      {s.sharedFacts.length > 0 ? (
        <section className="block">
          <h2>
            {titleIsFact && s.sharedFacts.length === 1
              ? "Fuentes del hecho"
              : "Hechos corroborados"}
          </h2>
          <div className="agree">
            {s.sharedFacts.map(({ text, evidence }, index) => (
              <div key={text}>
                {!titleIsFact || index > 0 ? (
                  <p>{text}</p>
                ) : s.sharedFacts.length > 1 ? (
                  <span className="block-note">Fuentes del titular</span>
                ) : null}
                <div className="citations">
                  {evidence.map(
                    ({ url, field, titleContext, aliasContext }, i) => (
                      <Fragment key={url}>
                        {i > 0 && <span className="separator"> · </span>}
                        <External
                          className="src"
                          url={url}
                          label={
                            outlet(url) +
                            " (" +
                            field +
                            (titleContext
                              ? " y título «" + titleContext.phrase + "»"
                              : aliasContext
                                ? " y " +
                                  aliasContext.field +
                                  " con equivalencia «" +
                                  aliasContext.value +
                                  "»"
                                : "") +
                            ")"
                          }
                        />
                      </Fragment>
                    ),
                  )}
                </div>
                <Excerpts references={evidence} outlet={outlet} />
              </div>
            ))}
          </div>
        </section>
      ) : (
        <p className="block">
          Cobertura limitada. Todavía no hay una síntesis corroborada.
        </p>
      )}
      {s.attributedClaims.length > 0 && (
        <section className="block">
          <h2>
            {s.attributedClaims.every((c) => c.kind === "dato")
              ? "Contexto"
              : "Versiones atribuidas"}
          </h2>
          <div className="versions">
            {s.attributedClaims.map((c) => (
              <figure className="version" key={c.sourceUrl + c.claim}>
                <figcaption>
                  <span className="kind">{attribution[c.kind]}</span> ·{" "}
                  {c.source !== outlet(c.sourceUrl) && (
                    <>
                      <span className="who">{c.source}</span> en{" "}
                    </>
                  )}
                  <External
                    url={c.sourceUrl}
                    label={outlet(c.sourceUrl) + " (" + c.evidence.field + ")"}
                  />{" "}
                  <SourceDate
                    time={
                      s.articles.find((a) => a.url === c.sourceUrl)
                        ?.published_at
                    }
                  />
                </figcaption>
                <p>{c.claim}</p>
                {c.evidence.context && (
                  <small>
                    {c.evidence.context.role === "actor" ? "Sujeto" : "Período"}{" "}
                    en la frase anterior de la misma nota · «
                    {c.evidence.context.phrase}»
                  </small>
                )}
                <Excerpts
                  references={[{ url: c.sourceUrl, quote: c.evidence.quote }]}
                  outlet={outlet}
                />
              </figure>
            ))}
          </div>
        </section>
      )}
      <Comparison articles={s.articles} />
    </>
  );
}

export function Detail({ id }: { id: string }) {
  const {
    data: s,
    error,
    retry,
  } = useData(useCallback(() => request<FullStory>("stories/" + id), [id]));
  const { voteButton, toast } = useVotes();
  const archive =
    new URLSearchParams(location.search).get("vista") === "archivo";
  const back = (
    <a className="back" href={archive ? "/archivo" : isFew() ? fewUrl : "/"}>
      <ChevronLeft size={18} />
      {archive ? "Volver al archivo" : "Volver a la portada"}
    </a>
  );
  if (
    error === 404 ||
    (s &&
      s.source_count >= 3 &&
      (s.status !== "ready" ||
        !s.sharedFacts.length ||
        !s.articles.every((a) => a.focus)))
  )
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
  return (
    <>
      {back}
      <header className="fact-head">
        <time
          className="edition-time"
          dateTime={new Date(s.updated_at).toISOString()}
        >
          {date(s.updated_at, true)} ART
        </time>
        <h1>{s.canonical_headline}</h1>
        <div className="fact-actions">
          {voteButton(s, true)}
          <Meta story={s} />
        </div>
      </header>
      <EditionContent story={s} />
      <div className="report-row">
        <Modal trigger="Reportar error o duplicado">
          <Report id={id} />
        </Modal>
      </div>
      {toast}
    </>
  );
}
