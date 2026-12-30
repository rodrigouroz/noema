import type { Period } from "./search";

// Buenos Aires uses ART (UTC−03:00) year-round. Upper bounds are exclusive.
export function periodRange(p: Period, now = Date.now()) {
  const hour = 3600000;
  const day = 24 * hour;
  const midnight = Math.floor((now - 3 * hour) / day) * day + 3 * hour;
  switch (p) {
    case "ayer":
      return [midnight - day, midnight];
    case "hoy":
      return [midnight, now + 1];
    case "6h":
      return [now - 6 * hour, now + 1];
    case "todo":
      return undefined;
  }
}
