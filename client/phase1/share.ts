import { payload } from "../../src/cards/share";

export function initShare() {
  const share = document.querySelector<HTMLElement>(".share")!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    share.querySelector<T>(selector)!;
  const btn = find(".share-btn"),
    pop = find(".share-pop"),
    toast = find(".share-toast"),
    copy = find("[data-copy]"),
    error = find(".share-error"),
    input = find<HTMLInputElement>("input"),
    live = find('[role="status"]');
  const data = payload(
    share.dataset.type!,
    share.dataset.id!,
    share.dataset.title!,
  );
  find<HTMLAnchorElement>("[data-x]").href = data.x;
  find<HTMLAnchorElement>("[data-wa]").href = data.whatsapp;
  input.value = data.native.url;
  let timer: number,
    sharing = false;
  function hideToast() {
    window.clearTimeout(timer);
    toast.hidden = true;
    live.textContent = "";
  }
  function open() {
    hideToast();
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    copy.focus({ preventScroll: true });
  }
  function close(restore = false) {
    pop.hidden = error.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (restore) btn.focus({ preventScroll: true });
  }
  btn.addEventListener("click", async () => {
    if (!pop.hidden) return close(true);
    if (sharing) return;
    if (matchMedia("(pointer: coarse)").matches && navigator.share) {
      try {
        if (navigator.canShare && !navigator.canShare(data.native))
          return open();
        sharing = true;
        await navigator.share(data.native);
        return;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
      } finally {
        sharing = false;
      }
    }
    open();
  });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(data.native.url);
      close(true);
      hideToast();
      toast.hidden = false;
      requestAnimationFrame(() => {
        if (!toast.hidden) live.textContent = "Link copiado";
      });
      timer = window.setTimeout(hideToast, 2500);
    } catch {
      if (pop.hidden) return;
      error.hidden = false;
      input.focus();
      input.select();
      live.textContent = "No se pudo copiar. Copiá el link de acá.";
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!pop.hidden) {
      e.preventDefault();
      close(true);
    }
    hideToast();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!share.contains(e.target as Node)) {
      close();
      hideToast();
    }
  });
  share.addEventListener("focusout", (e) => {
    if (
      !pop.hidden &&
      e.relatedTarget &&
      !share.contains(e.relatedTarget as Node)
    )
      close();
  });
  pop.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(pop.querySelectorAll<HTMLElement>(".share-item"));
    const index = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items
      .at((index + (e.key === "ArrowDown" ? 1 : -1)) % items.length)!
      .focus();
  });
  share.hidden = false;
}
