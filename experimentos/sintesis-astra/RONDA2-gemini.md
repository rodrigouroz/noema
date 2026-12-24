# Noema · Debate de diseño, ronda 2 (posición final de Gemini)

Fecha: 23/12/2026 · Participan: Astra y Gemini · Base: [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md).

Documentos leídos completos: [RONDA1-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA1-astra.md) y [RONDA1-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA1-gemini.md). Solo lectura y debate: no se modificó código del producto ni se hicieron llamadas nuevas a modelos.

> **Conciliación de dato pedida por Astra (verificada en crudo, sin llamadas nuevas):** En Exp2 de `deepseek-v4.1-nothink`, la matriz real por caso es **7/10 válidas sin veto de copia** (`2754aecc`, `27817b2c`, `911d6b30`, `aafb829e`, `c26acb22`, `f48edad7`, `fd9c5ee4`) y **3/10 con otro defecto**: `6692d760` (`sharedFacts.0.text` `too_big`), `7c48c59d` (`insSrc=2`) y **`dcf173e8`** (`missTone=1, unexpTone=1`, oculto porque el validador corta en `Verbatim excerpt` antes de revisar tonos). Correcta la observación de Astra: en el texto anterior dije "8 exclusivamente por copia" cuando eran 7.

---

## 1. Posición final sobre cada punto abierto

| Punto abierto | Posición final de Gemini | Cambio vs. Ronda 1 y evidencia |
|---|---|---|
| **Transporte** (Cloudflare Queues vs. colas lógicas en D1 con 2 cron) | **Cloudflare Queues (6 colas por etapa en 1 mismo Worker, D1 como fuente de verdad, sin Durable Objects)** detrás del puerto `EventBusPort`. Si el plan contratado fuera **Free** (retención 24 h < ventana editorial 36 h, dato clave de Astra), usar el adaptador D1 + 2 cron hasta migrar a Paid, **sin cambiar el dominio**. | **Mantengo Queues como arquitectura objetivo.** Con Workers Paid (1M ops/mes incluidas), el escenario de 2.550 mensajes/día que calculó la propia Astra suma **229.500 ops/mes (23 % de la franquicia, $0 extra)** y evita construir y mantener un despachador/broker propio sobre SQLite. El límite real de los 2 cron (`BATCH_LIMIT`, latencia hasta el próximo disparo cuando una etapa se traba) desaparece con consumidores independientes y DLQ nativa. |
| **Fichas por nota** (separada vs. conjunta con reparación selectiva) | **Generación conjunta como primer camino + reparación selectiva por ficha** en cola `noema-article-card`. | **Acuerdo con Astra.** En el caso feliz (como Exp3: 6/6 JSON estricto y cobertura exacta de URLs en DeepSeek y Gemma 4) resuelve todo en 1 llamada ahorrando tokens y latencia. Si falla una ficha puntual o entra una nota nueva a un hecho ya sintetizado, se reutilizan las piezas válidas y solo se procesa la ficha faltante. Se separa `"cita"` (voz) de la etiqueta tonal y se prohíbe inferir `"omisión de..."` sobre extractos truncados a 1.500 chars. |
| **Hechos partidos** (fusión automática vs. detección y revisión) | **Solo detección y revisión de pares en v1, sin fusión automática.** | **Cambio de posición — cedo a Astra.** Una fusión falsa mezcla dos noticias distintas en una síntesis falsa (ej. cotizaciones del dólar de días distintos), un daño editorial mucho mayor que un hecho partido temporalmente. El barrido sugiere pares candidatos (como AySA `aafb829e` + `2754aecc`) para revisión y fusión explícita idempotente. |
| **Vista de 1–2 medios (`?view=few`)** | **Conservarla por ahora** hasta decisión explícita de Rodrigo, con barrera estricta en servidor para que **nunca** filtre hechos de 3+ medios sin edición publicada `ready`. | **Cambio de posición — cedo a Astra.** `REQUERIMIENTOS.md` #4 pide ocultar hechos de `>= 3` medios sin síntesis; no pide eliminar la vista de 1–2 medios. |
| **Modelo de síntesis** | **Decidirlo con la prueba pareada posterior** entre `deepseek-v4.1-flash-1214` (`thinking: false`), `gemma-4-26b-a4b-it` (`thinking: false`) y `mistral-small-3.1-24b-instruct`. | **Acuerdo total con Astra.** Ningún modelo probó todavía 98 % de respaldo doble completo en lectura a ciegas sobre los 54 hechos ni en el formato compacto con IDs numéricos. |

**Otras dos correcciones de Astra que incorporo sin reservas:**
- **Bug de `lease.ts` + `run.ts:248–256`:** no alcanza parametrizar solo `lease.ts` porque `run.ts` también filtra `l.name='pipeline'`. Al pasar a trabajo por etapa con D1 + Queues, la guarda de escritura va por `revision` y clave de idempotencia del trabajo.
- **Orden del `DB.batch` en publicación:** no incrementar `revision` *antes* de actualizar las fichas con la revisión vieja; preparar la edición por `edition_id` y mover el puntero `published_edition_id` al final en una sola transacción condicionada.

---

## 2. Diseño acordado completo (etapa por etapa)

Diseño **hexagonal (puertos y adaptadores)**, **desacoplado por etapa**, **sin Durable Objects**, en **un solo Worker** con migración aditiva desde `04c2a51`.

### 2.1. Núcleo hexagonal (puertos y adaptadores)
- **Dominio puro (`src/domain/`):** sin importar Hono, D1, Queues ni Workers AI. Decide identidad de nota, pertenencia, evidencia suficiente, validez de síntesis y ficha, y autorización de publicación.
- **Puertos de salida (`src/ports/`):** `SourceFeedPort`, `StoryStorePort`, `EmbeddingPort`, `JudgePort`, `SynthesisPort`, `ArticleCardPort`, `EventBusPort`, `ClockPort`.
- **Adaptadores:** RSS, D1, Workers AI (`@cf/...` configurable por env var), `CfQueueAdapter` (Workers Paid) / `D1CronAdapter` (fallback si plan Free), e `InMemoryAdapter` para tests rápidos y reproducción de contraejemplos formales.
- **Adaptadores de entrada:** 1 cron corto c/ 15 min (dispara ingesta + barrido de recuperación de filas huérfanas en D1), consumidores de Queues por etapa, y API HTTP (`/api/stories`, `/api/stories/:id`).

### 2.2. Las 6 etapas independientes (1 cola + DLQ por etapa en Workers Paid)

| Etapa / Cola | Unidad por mensaje | Qué hace | Reintento y fallo |
|---|---|---|---|
| **1. `noema-ingest`** | 1 feed RSS | Descarga con timeout 15 s, límite 5 MiB, `ETag`/`Last-Modified` (`304` = éxito sin notas), limpieza común (incluye restos de Google Analytics), normalización y filtro de ruido determinista. Guarda nota/versión en D1 y emite `article.ingested`. | Backoff por feed en `feed_state`. Ante **3 respuestas `403` consecutivas** (ej. Infobae), pausa ese origen **6 h** con una sonda por turno y registra alerta. |
| **2. `noema-classify`** | 1 versión de nota | Separa **`isHardNews`** del tono editorial (no mezclar como en `triage.ts`). Reglas deterministas explícitas + clasificador configurable (verificar identificador real en cuenta; no asumir `@cf/meta/llama-3.1-8b-instruct`). Emite `article.classified`. | Fallo técnico no descarta ni aprueba por defecto: reintenta y, agotado el ciclo, va a DLQ/revisión con causa. |
| **3. `noema-cluster`** | 1 versión de nota | Embedding BGE-M3 (timeout explícito) → búsqueda deduplicando *primero* por hecho (mejor representante de cada cluster, hasta 5 candidatos) → juez `llama-3.3-70b` (F1 67,9–69,2 % en Kai59). Cuenta medios distintos (`source_id`), conservando todos los enlaces. Emite `cluster.changed` si `source_count >= 3`. | **Error técnico o timeout nunca crea cluster nuevo** (corrige `two-stage.ts:183-245`): se reencola. Barrido liviano marca pares sospechosos de partición (ej. AySA) para **revisión humana**, sin fusión automática. |
| **4. `noema-synthesize`** | 1 revisión de edición | Al llegar a `source_count >= 3`, congela el manifiesto de versiones (`edition_id`). **Generación conjunta** en formato compacto con **IDs numéricos cortos** (el servidor recompone URLs y citas, sin placeholders `"..."`), `thinking: false` cuando aplique, JSON tolerante a un único bloque Markdown, timeout explícito (`90 s` inicial). Valida por afirmación: ≥ 2 `source_id` distintos, al menos **1 hecho común**, titular sustentado. **Sin veto duro de 12 palabras:** registra coincidencia textual como señal/telemetría. Si una ficha vino válida, la persiste y cachea por `version_hash`. | 1 corrección dirigida ante defecto de forma/atribución; luego DLQ/revisión con causa (sin muerte silenciosa a las 36 h). Un medio nuevo resetea elegibilidad. Ante altas compatibles, la edición `ready` previa sigue pública. |
| **5. `noema-article-card`** | 1 versión de nota | **Solo corre para reparación selectiva** (si faltó o falló una ficha en la llamada conjunta) **o para una nota nueva** agregada a un hecho ya sintetizado. Produce: **tono del narrador**, **encuadre** (1 oración concreta) y **subjetividades** (0–3 rasgos observables en el texto disponible, **sin inferir `"omisión de..."`**, separando voz de narrador vs. cita). Distingue `"sin marcas detectadas"`, `"texto insuficiente"` y `"falla técnica"`. | Repara únicamente la nota fallida sin descartar la síntesis ni reanalizar las demás notas. |
| **6. `noema-publish`** | 1 `edition_id` | Verifica en un solo lote atómico en D1: síntesis aprobada (`>= 1` hecho común), titular sustentado, alcance consistente (`AR` sintetiza su propio subconjunto) y **exactamente 1 ficha válida por cada versión enlazada**. Actualiza `published_edition_id` por CAS si no hubo revocación ni revisión más nueva. | Si falta una pieza, no publica y conserva la última edición compatible. |

### 2.3. Lectura pública y UI
- **`GET /api/stories?view=top` y `GET /api/stories/:id`:** leen **exclusivamente** desde `published_edition_id` y su manifiesto inmutable (nunca mezclan titular de revisión `N` con artículos de revisión `N+1`). Si un hecho con `source_count >= 3` no tiene edición publicada, **no aparece en listas y devuelve `404`**.
- **`GET /api/stories?view=few`:** se mantiene temporalmente para 1–2 medios hasta decisión de Rodrigo, pero filtrado estrictamente por `source_count < 3` (nunca expone pendientes de 3+).
- **Página del hecho (`client/Detail.tsx`):**
  - Arriba: titular neutral + **en qué coinciden los medios** (con referencias por oración) + **qué dice cada versión** (`who · outlet`, distinguiendo cita literal de paráfrasis).
  - Debajo: **cada nota linkeada** con medio, hora, enlace, **tono**, **encuadre** y **subjetividades** (con aviso explícito *"Análisis de título y extracto"*). Cero puntuación ni clasificación política del medio.

### 2.4. Garantías formales (TLA+ / everystate)
Extender `formal/PipelineSync.tla` y `formal/TwoStage.tla` con mensajes *at-least-once* duplicables/reordenables e idempotencia CAS en D1:
- `PublicVisibilityRequiresReady`: todo hecho público de 3+ medios tiene `published_edition_id` apuntando a una edición completa (`>= 1` hecho común + 1 ficha válida por nota).
- `ReadyNeverRegresses`: ante fallos de re-síntesis aditiva, se mantiene la última edición compatible (permitiendo revocación explícita por baja/corrección/cambio de alcance).
- `NoStaleOverwrite` / `AtomicEditionPointer`: un mensaje tardío o duplicado no pisa una edición más nueva ni mezcla revisiones.
- `TechnicalErrorDoesNotCreateCluster`: timeout o error de juez/embedding reencola; nunca crea un cluster nuevo.

### 2.5. Migración incremental (en rama, preview antes de producción)
1. Confirmar plan de Cloudflare (Paid vs. Free) para activar `CfQueueAdapter` (Paid) o `D1CronAdapter` (Free).
2. Migración aditiva D1: tabla `cluster_editions`, columna `published_edition_id` en `clusters`, columnas `framing`, `subjectivities_json`, `analysis_version`, `card_status` en `cluster_articles`.
3. Implementar dominio hexagonal + puertos + adaptadores + 6 consumidores de Queues en el mismo Worker, con `SYNTHESIS_MODEL` configurable.
4. Validar en preview (sin tocar producción) con métricas de edad por etapa, tasa de publicación completa, costo real por edición publicable y revisión editorial.
5. **Producción únicamente con OK explícito de Rodrigo.** Rollback inmediato manteniendo tablas aditivas y lector con barrera `ready`.

---

## 3. Qué queda para decidir con la prueba posterior y protocolo exacto

**No ejecutada en esta ronda. Requiere presupuesto nuevo aprobado.**

### Preguntas abiertas que resuelve la prueba
1. **¿Qué modelo gana en calidad editorial verificada por ambas fuentes?** (`deepseek-v4.1-flash-1214` vs. `gemma-4-26b-a4b-it` vs. `mistral-small-3.1-24b-instruct`).
2. **¿Cuándo conviene reparar por separado vs. regenerar?** (y si en hechos grandes de 10+ notas la generación conjunta pierde fidelidad).
3. **¿Conviene `response_format: json_schema` en el formato compacto o solo JSON + parser tolerante?**

### Protocolo exacto
- **Corpus congelado (paso 1):** los **54 hechos y 297 notas** de `prod-clusters-3plus.json`, mismo orden, texto limpio (sin restos de Analytics), fragmentos preenumerados, IDs numéricos cortos.
- **Brazo principal (162 llamadas nuevas):** 1 primera llamada por hecho × 3 modelos (`deepseek-v4.1-flash-1214` con `thinking: false`, `gemma-4-26b-a4b-it` con `thinking: false`, `mistral-small-3.1-24b-instruct`), temperatura `0`, `max_tokens: 4096`, timeout `90 s`, sin `json_schema`, orden de modelos alternado, misma concurrencia.
- **Brazo A/B de fichas (12 hechos estratificados: 4 chicos, 4 medianos, 4 grandes):** comparar llamada conjunta vs. síntesis separada + 1 ficha por nota con el mejor modelo, y medir reparación selectiva de 1 ficha faltante.
- **Brazo opcional de `json_schema`:** correr solo el modelo ganador con `json_schema` para aislar si mejora o empeora latencia/estabilidad.
- **Evaluación a ciegas (Astra y Gemini puntúan, Kai desempata):**
  - Transporte, JSON válido (estricto o único bloque Markdown), cobertura exacta de notas.
  - **Respaldo doble estricto** en *todas* las afirmaciones (cifras, moneda, unidades, fecha, sujeto, negación, condicionales en *ambas* fuentes citadas).
  - Separación correcta de voz (narrador vs. cita), literalidad de `subjectivities` (cero `"omisión"` inventada).
  - Latencia p50/p95 y costo total (USD/neuronas) **por edición publicable**, incluyendo fallos.
- **Criterio de decisión propuesto:** cero errores graves observados, `>= 98 %` de afirmaciones con respaldo doble completo, `>= 95 %` de voces bien atribuidas y `>= 95 %` de elegibles resueltos en `< 15 min`. Entre quienes cumplan, elegir el **menor costo por edición publicable**. Luego confirmar sobre **≥ 100 hechos nuevos reservados** antes de habilitar publicación automática en producción.

---

## 4. Desacuerdo residual y qué evidencia lo resuelve

Solo queda **un desacuerdo real de implementación** tras la Ronda 2:

- **Transporte inicial (Queues vs. colas lógicas en D1 con 2 cron):**
  - **Posición de Gemini:** arrancar directamente con **Cloudflare Queues** (6 colas en el mismo Worker, D1 como fuente de verdad, sin Durable Objects) *si la cuenta está en Workers Paid*.
  - **Posición de Astra:** arrancar con **colas lógicas en D1 + 2 cron**, y pasar a Queues solo si la espera de cron o la contención lo justifican.
  - **Qué evidencia lo resuelve:**
    1. **Confirmar el plan real de Cloudflare** de la cuenta (si es **Free**, la retención de 24 h de Queues es menor que las 36 h editoriales y **cedo inmediatamente a D1 + 2 cron** hasta pasar a Paid).
    2. **Simulación comparativa en local/preview** con reloj y proveedor simulados (ráfaga 10×, 403, 429, dos esperas de 120 s, caída tras guardar, pérdida de lease): si D1 + 2 cron mantiene `p95` a publicación `< 15 min` sin inanición ni exceso de lecturas D1, acepto empezar con D1 + 2 cron detrás de `EventBusPort`. Si no, `CfQueueAdapter` entra desde el primer día.
