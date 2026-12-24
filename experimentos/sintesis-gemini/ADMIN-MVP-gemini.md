# Noema · Panel de administración para el MVP (Gemini)

Fecha: 23/12/2026 · Base: [ADMIN-MVP.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/ADMIN-MVP.md), [DEBATE-DISENO-ronda5.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/DEBATE-DISENO-ronda5.md) y [RONDA4-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA4-astra.md). Solo diseño: sin código del producto, sin commits ni llamadas nuevas a modelos.

> **Sí, simplifica de verdad el MVP.** En vez de construir heurísticas frágiles para resolver ambigüedades editoriales desde el día 1, cada etapa deriva los casos dudosos a una **cola única de revisión (`review_items`)** donde Rodrigo decide en segundos con evidencia a la vista. Además, cada decisión humana se guarda estructurada y sirve como **dataset etiquetado real** para automatizar después.

---

## 1. Qué decisiones pasan al panel en el MVP

| Tipo de caso (`kind`) | Qué decide Rodrigo | Qué lógica automática evita o posterga |
|---|---|---|
| **`merge_clusters`** (hechos partidos) | **Fusionar / No son el mismo hecho** viendo titulares y medios de ambos (ej. AySA `aafb829e` + `2754aecc`). | Posterga fusión automática, grafos de alias complejos y reglas finas de desempate. |
| **`split_or_reassign`** (pertenencia dudosa) | **Dejar / Quitar nota / Mover a otro hecho** cuando el juez duda o entra un reporte `misleading`. | Evita un segundo juez automático o re-clustering agresivo en cadena. |
| **`synthesis_failed`** (síntesis agotada tras 3 intentos) | **Reintentar (opcionalmente con otro modelo) / Descartar oración dudosa / Ocultar hecho**. | Elimina el estado muerto silencioso (`failed` sin salida) y evita un segundo LLM árbitro permanente. |
| **`card_failed`** (ficha agotada tras 3 intentos) | **Reintentar ficha / Marcar «texto insuficiente»**. | Evita perder la síntesis o bloquear un hecho indefinidamente por una sola nota problemática. |
| **`classify_ambiguous`** (interés público dudoso) | **Es noticia dura / Descartar**. | Evita afinar un modelo clasificador dedicado antes de tener ejemplos reales de borde. |
| **`user_report`** (tabla `reports` ya existente) | **Confirmar / Descartar** reportes de error o duplicado. | Ya existe en D1 (`migrations/0001_init.sql`); solo faltaba UI para resolverlos. |

**Qué NO mandaría al panel:** notas claramente descartadas por sección/idioma, hechos que pasaron todas las validaciones automáticas, ni ajustes de tono/subjetividades de fichas válidas (eso volvería inviable el uso diario).

---

## 2. ¿Simplifica de verdad? Costo en decisiones/día para Rodrigo

Estimación basada en la exportación actual (`prod-clusters-3plus.json`: **54 hechos de 3+ medios, 297 notas, ~24 h**) y [rechazos-por-cluster.json](file:///home/box/orca/workspaces/noema/sintesis-gemini/rechazos-por-cluster.json) (sin llamadas nuevas).

- **Medido hoy (pipeline viejo con `llama-3.3-70b` + `json_schema` + veto de 12 palabras):** 6 hechos `failed`, 11 con rechazos registrados, **1 par partido confirmado** (AySA `aafb829e` + `2754aecc`), y 18 hechos con notas repetidas del mismo medio.
- **Supuesto con el diseño acordado** (Queues, sin veto de 12 palabras, fichas separadas):
  - `merge_clusters`: **1–3 / día** *(observado: 1 par confirmado en 54 hechos)*.
  - `split_or_reassign`: **2–5 / día** *(supuesto: solo casos dudosos del juez o reportes)*.
  - `synthesis_failed` + `card_failed`: **1–4 / día** *(supuesto; hoy sería ~6–11/día hasta cambiar modelo/validador)*.
  - `classify_ambiguous`: **1–3 / día** *(supuesto: solo si el filtro + regla no alcanza)*.
  - **Total estimado MVP:** **~5–15 decisiones / día (~5–10 minutos diarios de Rodrigo)**.

**Veredicto:** totalmente manejable en el MVP y **ahorra semanas** de ajustar umbrales a ciegas, porque las decisiones reales de Rodrigo son mucho mejor señal que cualquier heurística temprana.

---

## 3. Diseño mínimo del panel (y encaje hexagonal)

### Protección
- **Cloudflare Access** delante de `/admin` y `/api/admin/*` (correo único autorizado de Rodrigo), **fail-closed**: en el Worker, además validar el header `Cf-Access-Jwt-Assertion` (o rechazar con `401/403` si falta). Sin tabla de usuarios ni contraseñas propias.

### Una sola tabla nueva en D1
```sql
CREATE TABLE review_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('merge_clusters','split_or_reassign','synthesis_failed','card_failed','classify_ambiguous','user_report')),
  dedupe_key TEXT NOT NULL UNIQUE,   -- idempotencia: (kind, target_id, revision)
  payload_json TEXT NOT NULL,        -- IDs, extractos y motivo tipado (snapshot mínimo)
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
  decision TEXT,                     -- acción elegida (merge, keep, retry, split, drop, etc.)
  decided_by TEXT,                   -- email desde Cloudflare Access
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
```

### Pantallas mínimas (1 sola vista con tabs/filtros)
1. **Resumen (header):** contadores por `kind`, hechos ocultos pendientes de síntesis, DLQ no vacías y edad máxima.
2. **Bandeja de decisión (ordenada por antigüedad e impacto en medios):** cada tarjeta muestra el contexto exacto (ej. en `merge_clusters`: los dos titulares, medios y fechas lado a lado; en `synthesis_failed`: motivo, último borrador y fuentes) y **2–3 botones de acción directa**. Sin editores complejos de texto en la v1.

### Encaje en la arquitectura hexagonal y de 6 colas
- El panel es un **adaptador de entrada más** (`AdminHttpAdapter`), igual que Cron y los consumidores de Queues.
- Llama a los mismos casos de uso del dominio (`MergeClusters`, `ReassignArticle`, `RetrySynthesis`, `RetryCard`, `ResolveClassification`).
- **Idempotencia y concurrencia:** cada `POST /api/admin/reviews/:id/resolve` corre en un solo lote CAS en D1:
  1. Comprueba `status = 'open'` y la `revision` vigente del/los cluster(s) involucrados (si cambió, devuelve `409 Conflict` para refrescar la tarjeta).
  2. Guarda `decision`, `decided_by`, `decided_at`, aplica el cambio de dominio y encola el evento sucesor en la Queue correspondiente (`noema-cluster`, `noema-synthesize`, `noema-article-card` o `noema-publish`).
  3. Un doble clic o reintento de red no duplica fusiones ni inferencias (`dedupe_key` + guarda `status = 'open'`).

---

## 4. Qué pasa mientras una decisión está pendiente

- **Regla estricta sin excepciones:** un hecho con `source_count >= 3` sin edición completa `ready` **NO aparece en portada y devuelve `404` por ID**.
- **`merge_clusters` pendiente:** cada hecho sigue su curso normal por separado (si alguno ya tiene edición publicada `ready`, sigue visible; al confirmar la fusión, se invalida lo incompatible y se genera una nueva edición con la unión exacta).
- **`split_or_reassign` pendiente:** la edición vigente compatible no se altera hasta que Rodrigo decida; si él quita o mueve la nota, se dispara una nueva edición.
- **`synthesis_failed` / `card_failed` pendiente:** el hecho queda **oculto** (si nunca fue `ready`) o **mantiene la última edición compatible** (si era una actualización aditiva), visible en el panel para que no muera en silencio.
- **`classify_ambiguous` pendiente:** la nota no entra a `noema-cluster` hasta que Rodrigo diga «es noticia dura».

---

## 5. Camino para sacarlo o automatizarlo cuando escale

1. **Medir desde el día 1:** `review_items` ya guarda `(kind, payload_json, decision, decided_at)` — es un corpus etiquetado limpio y gratuito con el criterio real de Rodrigo.
2. **Automatizar por tipo, no todo junto:** cuando un `kind` supere ~30 decisiones/día o tenga **≥ 95–98 % de acuerdo** entre una regla/modelo en sombra y las decisiones históricas de Rodrigo, se activa automático para ese `kind` y el panel solo recibe los casos de baja confianza.
3. **Orden natural de salida:** primero `classify_ambiguous` (fácil de automatizar con reglas/clasificador), luego `synthesis_failed` / `card_failed` (al estabilizar el modelo ganador), después `merge_clusters` (al pasar la prueba en sombra de 300 positivos + 100 negativos de `RONDA2-astra.md`), y por último `user_report`.
4. **Limpieza sin romper el dominio:** como el panel es solo un adaptador de entrada sobre los mismos puertos y colas, apagar un `kind` no toca la arquitectura hexagonal ni las invariantes formales.
