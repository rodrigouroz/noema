import { provinceFirst } from "../../src/cards/provincia";

export async function localizeDatos(grid: HTMLElement) {
  const response = await fetch("/api/datos-provincia", { credentials: "omit" });
  if (!response.ok) return;
  const { provincia, pronostico } = await response.json();
  const alert = grid.querySelector('[data-tipo="alerta"] p');
  if (alert && provincia)
    alert.textContent = provinceFirst(alert.textContent!, provincia);
  if (!pronostico) return;

  const row = document.createElement("div");
  row.className = "dato";
  const title = document.createElement("h3");
  title.textContent = pronostico.titulo;
  const credit = document.createElement("small");
  credit.textContent = " · Fuente: SMN";
  title.append(credit);
  const value = document.createElement("p");
  value.textContent = pronostico.valor;
  row.append(title, value);
  const dollar = grid.querySelector<HTMLElement>('[data-tipo="dolar"]');
  const payments = grid.querySelector<HTMLElement>(
    '[data-tipo="pagos"]:only-child',
  );
  grid.insertBefore(row, dollar ? dollar.nextSibling : grid.firstChild);
  document.querySelector(".datos-sum")!.textContent = [
    dollar?.dataset.resumen,
    pronostico.resumen,
    alert?.parentElement?.dataset.resumen,
    payments?.dataset.resumen,
  ]
    .filter(Boolean)
    .join(" · ");
}
