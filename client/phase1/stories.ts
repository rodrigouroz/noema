function key(article: HTMLElement) {
  return "noema:visto:" + article.dataset.story;
}

function updates(article: HTMLElement) {
  let saved;
  try {
    saved = localStorage.getItem(key(article));
  } catch {
    return;
  }
  if (!saved) return;
  const since = Date.parse(saved);
  if (!Number.isFinite(since)) return;
  const hour = new Date(since).toLocaleTimeString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const fresh = [...article.querySelectorAll<HTMLElement>("[data-at]")].filter(
    (el) => Number(el.dataset.at) > since,
  );
  if (!fresh.length) return;
  function tag(cls: string, text: string) {
    const span = document.createElement("span");
    span.className = cls;
    span.textContent = text;
    return span;
  }
  let outlets = 0;
  const singles = [];
  for (const el of fresh) {
    const source = el.closest("ol");
    if (source) outlets++;
    if (el.matches(".solo")) singles.push(el);
    (source ? el.lastElementChild! : el).append(tag("new", "Nuevo"));
  }
  const facts = fresh.length - outlets;
  const parts = [];
  if (outlets)
    parts.push("+" + outlets + (outlets === 1 ? " medio" : " medios"));
  if (facts) parts.push("+" + facts + (facts === 1 ? " dato" : " datos"));
  article.querySelector(".byline time")!.after(tag("upd", "Actualizada"));
  article
    .querySelector(".cnt")!
    .after(tag("since", parts.join(" y ") + " desde las " + hour));
  if (singles.length) {
    const section = article.querySelector(".solo-list")!;
    const title = section.querySelector(".subh")!;
    const heading = document.createElement("p");
    heading.className = "subh";
    heading.append("Nuevo desde las " + hour, tag("c", " · " + singles.length));
    const list = document.createElement("ul");
    list.className = "facts";
    list.append(...singles);
    const left = section.querySelectorAll("li").length;
    if (left) title.querySelector(".c")!.textContent = "· " + left;
    else if (!section.querySelector(".note")) title.remove();
    section.prepend(heading, list);
  }
}

export function initStories(
  container: HTMLElement,
  onStoryOpen?: (storyId: string, category: string) => void,
) {
  for (const article of container.querySelectorAll<HTMLElement>(
    "[data-story]:not([data-ready])",
  )) {
    article.dataset.ready = "";
    updates(article);
    const button = article.querySelector("button")!;
    const detail = article.querySelector<HTMLElement>(".detail")!;
    button.onclick = () => {
      const opening = detail.hidden;
      detail.hidden = !opening;
      button.setAttribute("aria-expanded", String(opening));
      if (opening) {
        try {
          localStorage.setItem(key(article), new Date().toISOString());
        } catch {
          /* storage disabled */
        }
        onStoryOpen?.(
          article.dataset.story ?? "",
          article.querySelector(".byline span")?.textContent ?? "",
        );
      } else if (article.getBoundingClientRect().top < 0)
        article.scrollIntoView({ block: "start" });
    };
  }
}
