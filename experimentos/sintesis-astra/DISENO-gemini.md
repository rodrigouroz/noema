# Noema · Diseño integral del pipeline (v2)

Fecha: 23/12/2026 · Base: [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md) y evidencia de [PROPUESTA-sintesis.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PROPUESTA-sintesis.md).

> **Alcance:** Solo diseño. No se modifica código del producto ni se toca producción, preview o bases remotas. La implementación se hará en una rama y se validará en preview antes de pedir el OK de Rodrigo.

---

## 1. Por qué la arquitectura actual es frágil

Con base en el código (`04c2a51`), los logs de producción ([rechazos-por-cluster.json](file:///home/box/orca/workspaces/noema/sintesis-gemini/rechazos-por-cluster.json)) y las 92 llamadas medidas:

1. **Todo compite dentro de un único cron cada 15 minutos con `RUN_BUDGET_MS = 90_000`** ([run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L16-L18)): feeds, backlog de embeddings, triage, clustering, reparación de vectores y *recién al final* la síntesis. Una corrida lenta de feeds o reparación deja a la síntesis con 0 segundos reales (solo `admitSynthesis` permite intentar 1 hecho).
2. **La síntesis está en estado terminal `failed` a los 3 intentos.** Un pico transitorio de latencia o un rechazo falso de `Verbatim excerpt` deja un hecho importante (Insfrán `6692d760`, AySA `2754aecc`/`aafb829e`, Cuba `f48edad7`) muerto hasta que entre otro medio distinto.
3. **Se exponen hechos sin síntesis.** Hoy `/api/stories` ([index.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/index.ts#L86-L103)) devuelve `source_count >= 3` incluso en estado `pending` o `failed`. Esto incumple el requerimiento #4 confirmado por Rodrigo.
4. **El modelo y el validador actuales sabotearon la síntesis:** `llama-3.3-70b-instruct-fp8-fast` con `json_schema` tarda **103,2 s de mediana** (colapsos a `[]`, eco de `"..."`, loops de `4096` tokens) y el filtro de 12 palabras consecutivas rechazó síntesis objetivas.
5. **La metadata por nota es insuficiente:** solo guarda un `headline_tone` que en producción colapsó a **89,2 % `descriptivo`** (`91/102`), sin `encuadre` ni `subjetividades`.
6. **El modelo `triage.ts` usa `@cf/meta/llama-3.1-8b-instruct`** ([triage.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/triage.ts#L9)), que **no figura entre los 27 modelos de texto disponibles** en esta cuenta de Workers AI, por lo que cae silenciosamente a las reglas locales de fallback.

---

## 2. Arquitectura propuesta: dos lazos desacoplados con la síntesis en el centro

La regla de diseño es **pocas piezas, sólidas y con presupuestos independientes**. En vez de un único cron monolítico donde todo bloquea a la síntesis, separamos el trabajo en **dos disparadores cron independientes** (soportado nativamente por Cloudflare Workers `triggers.crons`), coordinados vía **D1 con leases separados**:

```mermaid
flowchart LR
  subgraph CronA["Cron Ingesta (cada 15 min)"]
    F["Poll RSS (paralelo)"] --> N["Normalizar + filtro ruido"]
    N --> T["Triage noticias duras"]
    T --> E["Embedding + Agrupado two-stage"]
    E --> D1A[("D1: articles, clusters, cluster_articles")]
  end

  subgraph CronB["Cron Síntesis (cada 5 min)"]
    Q["Cola de síntesis priorizada"] --> G["Llamada única LLM v2 (DeepSeek V4.1 / Gemma 4)"]
    G --> V["Validador v2 (schema + URLs + >=2 medios + telemetría)"]
    V --> CAS["Commit atómico CAS por revision"]
    CAS --> D1B[("D1: synthesis + article_analysis")]
  end

  D1A --> Q
  D1B --> API["API /api/stories (solo status='ready' si source_count>=3)"]
  API --> UI["UI: síntesis arriba + análisis por nota abajo"]
```

### Por qué esta separación resuelve la raíz del problema

- **La síntesis nunca se pausa ni queda hambrienta (no starvation):** tiene su propio lease (`synthesis_lease`), su propio cron cada 5 minutos y su propio presupuesto de tiempo (`SYNTHESIS_BUDGET_MS = 240_000`, 4 minutos — Cloudflare Cron Triggers permiten hasta 15 min de wall-clock en Workers Paid).
- **Concurrencia controlada:** el cron de síntesis procesa hasta **3 hechos en paralelo** (con `deepseek-v4.1-flash-1214` a ~13 s/hecho, drena **~40–50 hechos en una sola corrida** si hay backlog; en régimen normal drena cada hecho nuevo en **< 5 minutos**).
- **Re-síntesis limpia:** cuando entra un medio nuevo que suma `RESYNTH_SOURCE_DELTA = 2` (o el cluster crece de 3 → 5 → 7 medios), la síntesis anterior **sigue visible y `ready`** mientras la nueva versión se genera en segundo plano. Si la nueva falla, **nunca pisa ni oculta la `ready` existente**.
- **Sin `vector_repair` bloqueante:** la ingesta mantiene solo poll RSS + triage + embedding + agrupado. Cualquier reparación puntual de vectores corre en un script manual/administrativo o con presupuesto residual que nunca toca el cron de síntesis.

---

## 3. Pipeline paso a paso (ingesta → página del hecho)

### Etapa 1: Ingesta RSS (Cron A, cada 15 min)
- Se mantiene `pollFeeds` ([feeds.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/feeds.ts)) con concurrencia 4 y backoff independiente por feed (`feed_state`).
- Se mantiene `filterNoise` determinista y normalización de URL (`url_hash`).
- **Triage:** reemplazar la llamada rota a `@cf/meta/llama-3.1-8b-instruct` en [triage.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/triage.ts#L9) por reglas locales deterministas (o un modelo realmente listado en la cuenta si se valida en preview), dejando explícito qué se usa.

### Etapa 2: Embeddings y agrupado (Cron A, cada 15 min)
- Se mantiene el pipeline `two-stage` (embedding + coseno ≥ 0,65 + juez LLM sobre candidatas) ya validado en `/workspace/noema-kai60/modelos-juez.md` (juez: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, F1 67,9–69,2 %).
- Al agregar un artículo a un cluster:
  - Si `source_count >= 3` y el cluster no tiene síntesis `ready`, queda automáticamente en `status = 'pending'` con `next_synthesis_at = 0` (elegible de inmediato para el próximo Cron B).
  - Si ya está `ready` y `source_count >= synthesized_source_count + RESYNTH_SOURCE_DELTA` (2), se vuelve elegible para re-síntesis (`needs_resynth`) **manteniendo `status = 'ready'` visible en el sitio**.
  - Si el cluster recibe un medio nuevo y estaba en `cooldown` / `failed_exhausted`, se resetea `synthesis_attempts = 0` y `next_synthesis_at = 0`.

### Etapa 3: Selección y cola de síntesis (Cron B, cada 5 min)
Orden de prioridad en la cola (hasta `BATCH_LIMIT = 6` hechos por corrida, concurrencia `3`):
1. Hechos **nuevos** (`status = 'pending'`, `source_count >= 3`) ordenados por `source_count DESC, updated_at DESC` (los hechos más importantes salen primero).
2. Hechos **en re-síntesis** (`status = 'ready'` y `source_count >= synthesized_source_count + 2` y `synthesized_at + RESYNTH_COOLDOWN_MS <= now`).
3. Hechos **con fallo temporal** (`status = 'retrying'`, `next_synthesis_at <= now`).

### Etapa 4: Generación v2 (una sola llamada por hecho)
- **Modelo primario recomendado (Opción A):** `@cf/deepseek-ai/deepseek-v4.1-flash-1214` con `chat_template_kwargs: { thinking: false }`, **sin `response_format: json_schema`**, `temperature: 0`, `max_tokens: 4096`.
- **Alternativa / fallback automático (Opción C o B):** `@cf/google/gemma-4-26b-a4b-it` con `chat_template_kwargs: { enable_thinking: false, thinking: false }`, sin `json_schema`.
- **Reintento inteligente dentro del intento:** si la llamada falla validación de esquema/URLs/fuentes, se reintenta 1 vez con el motivo concreto en el prompt; si falla por timeout/5xx, pasa al modelo de fallback (si está habilitado) o agenda backoff (`5m → 15m → 45m → 2h`, nunca muerte permanente mientras el hecho siga dentro de la ventana de 36 h).

### Etapa 5: Validación v2
Se **mantiene** todo lo que protege objetividad y trazabilidad, y se **corrige** lo que rompía síntesis buenas:
1. **Parser JSON tolerante:** intenta `JSON.parse(raw)` y, si falla, extrae bloque ` ```json ... ``` ` o substring `{ ... }`.
2. **Esquema Zod v2** (sin usar `"..."` literales como ejemplo en el prompt):
   - `headline`: `string` trim, 1..200 chars.
   - `sharedFacts`: array de `{ text: 1..400 chars, urls: url[].min(2) }`.
   - `attributedClaims`: array de `{ who: 1..140 chars, outlet: 1..80 chars, claim: 1..400 chars, sourceUrl: url }`.
   - `articles`: array de `{ url, tone: enum("descriptivo"|"critico"|"favorable"|"alarmista"|"cita"), framing: 1..200 chars, subjectivities: string[0..3] (cada uno ≤ 200 chars) }`.
3. **`Unknown URL` (estricto):** toda URL en `sharedFacts`, `attributedClaims` y `articles` debe pertenecer exactamente al conjunto de URLs de entrada.
4. **`Insufficient sources` (estricto):** cada `sharedFact` debe tener ≥ 2 `source_id` distintos.
5. **Cobertura completa de notas (`articles`):** exactamente una entrada por cada URL del cluster (ni faltantes ni duplicadas ni inventadas).
6. **Control de copia (reemplaza el bloqueo de 12 palabras):**
   - **Opción recomendada:** registrar `max_verbatim_run` en logs/métrica (telemetría) **sin rechazar síntesis objetivas** cuando coincidan nombres propios, cifras, cargos o citas.
   - **Si se desea un guardrail duro:** rechazar únicamente si un texto *no citado entre comillas* repite **≥ 25 palabras consecutivas** de un solo extracto (en nuestras pruebas, `0` falsos positivos en `deepseek-v4.1-nothink` salvo 1 caso de 29 palabras en `fd9c5ee4` y `0` en `gemma-4-26b-nothink`).

### Etapa 6: Commit atómico CAS y publicación
- En un único `DB.batch(...)` condicionado por `revision`:
  - Actualiza `clusters` (`canonical_headline`, `shared_facts_json`, `attributed_claims_json`, `status = 'ready'`, `prompt_version`, `model_id`, `synthesized_source_count`, `synthesized_at`, `revision = revision + 1`).
  - Actualiza `cluster_articles` (`headline_tone`, `framing`, `subjectivities_json`) para cada nota del hecho **con la misma guarda `EXISTS (SELECT 1 FROM clusters WHERE id=? AND revision=?)`**.
- **Visibilidad pública (requerimiento #4):**
  - `GET /api/stories?view=top`: filtra estrictamente `WHERE source_count >= 3 AND status = 'ready'` (para clusters mixtos fuera de scope, no se muestran como `pending` en la portada principal; solo cuando todos sus miembros en scope están cubiertos y `status = 'ready'`).
  - `GET /api/stories/:id`: si `source_count >= 3` y `status !== 'ready'`, devuelve `404` (o `pending` solo bajo flag interno/admin, nunca en el sitio público).
  - La vista `?view=few` (1–2 medios) puede mantenerse separada como hoy o apagarse si Rodrigo prefiere mostrar solo hechos sintetizados.

---

## 4. Cómo se producen el tono, el encuadre y las subjetividades por nota

Cumple literalmente [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md) (#2 y #3): **cero puntuación ni orientación política del medio**.

### Qué se guarda en D1 (`cluster_articles`)
Agregar tres columnas nuevas (compatibles hacia atrás, todas nullable para filas previas):
```sql
ALTER TABLE cluster_articles ADD COLUMN framing TEXT;
ALTER TABLE cluster_articles ADD COLUMN subjectivities_json TEXT;
ALTER TABLE cluster_articles ADD COLUMN analysis_version TEXT;
```
(`headline_tone` ya existe; ahora acepta también `'cita'`, que [Detail.tsx](file:///home/box/orca/workspaces/noema/sintesis-gemini/client/Detail.tsx#L103-L109) ya sabía renderizar.)

### Reglas editoriales del prompt v2
- `tone` (cómo está escrita la nota/titular): uno de `descriptivo`, `critico`, `favorable`, `alarmista`, `cita`.
- `framing` (qué enfoque le da al hecho): una oración neutral y descriptiva (máx. 160–200 chars) sobre qué ángulo prioriza la nota (ej. *"Pone el acento en el historial de subsidios y los perfiles de los nuevos directivos"*).
- `subjectivities` (0 a 3 rasgos concretos): **solo rasgos observables en el titular o extracto recibido** (adjetivos valorativos, metáforas, frases textuales cargadas entre comillas, énfasis de cifras). **Prohibido** inferir `"omisión de..."` porque los extractos RSS vienen truncados a 1.500 caracteres. Si el texto es puramente descriptivo, devolver `[]`.
- `attributedClaims` separa `who` (vocero o institución citada) y `outlet` (nombre del medio) para evitar la ambigüedad actual de `source`.

### Cómo se muestra en `client/Detail.tsx`
- **Arriba:** titular neutral (`canonical_headline`) → **En qué coinciden los medios** (`sharedFacts` con links) → **Qué dice cada versión** (`attributedClaims` mostrando `who · outlet`).
- **Debajo:** tabla/tarjetas **"Cómo lo contó cada medio"** con una fila por nota linkeada: Medio | Titular original + link | Hora | **Tono** (chip) | **Encuadre** (1 línea) | **Subjetividades** (lista corta de chips/viñetas si hay, o *"Sin rasgos marcados"* si es `[]`).

---

## 5. Modelo de estados e invariantes formales (TLA+ / everystate)

### Estados del ciclo de vida de un cluster (`source_count >= 3`)

```mermaid
stateDiagram-v2
  [*] --> gathering: "source_count < 3"
  gathering --> pending: "source_count >= 3"
  pending --> synthesizing: "ClaimSynthesis (CAS lease)"
  synthesizing --> ready: "CommitSynthesis (CAS revision)"
  synthesizing --> pending: "RetryableFailure (backoff, attempts < max)"
  synthesizing --> deferred: "ExhaustedInWindow (retry lento c/ 2h)"
  deferred --> pending: "Nuevo medio (reset) o vence ventana"
  ready --> ready: "Nuevo medio (+2): re-síntesis en background (visible)"
  pending --> [*]: "Expira ventana sin volver a elegible"
```

*(Nota: si una re-síntesis de un hecho `ready` falla, **nunca** cambia `status` de `ready` a `pending`/`deferred`; solo incrementa `synthesis_attempts` y agenda `next_synthesis_at`.)*

### Invariantes para `formal/PipelineSync.tla` y `everystate`

| Invariante | Propiedad | Qué garantiza |
|---|---|---|
| `SingleIngestionLease` | Safety | A lo sumo un worker posee el lease `ingest`. |
| `SingleSynthesisLease` | Safety | A lo sumo un worker posee el lease `synthesis` (independiente de `ingest`). |
| `NoStaleOverwrite` | Safety | `CommitSynthesis` solo tiene éxito si `cluster.revision == wReadRev`; nunca pisa un commit más nuevo ni membresía modificada. |
| `AtomicArticleAnalysisCommit` | Safety | Si `status = 'ready'`, **todas** las notas del snapshot de la síntesis commiteada tienen `headline_tone`, `framing` y `subjectivities_json` no nulos para esa `analysis_version`. |
| `PublicVisibilityRequiresReady` | Safety (NUEVO, req. #4) | Para todo cluster con `source_count >= 3`: `IsPublic(c) => (c.status = 'ready' /\ c.shared_facts_json /= NULL)`. |
| `ReadyNeverRegresses` | Safety (NUEVO) | Una vez que un hecho alcanzó `status = 'ready'`, ningún fallo de re-síntesis lo vuelve invisible ni degrada `status`. |
| `NewSourceRevives` | Liveness / Safety | Si entra un `source_id` nuevo a un hecho `deferred`, `synthesis_attempts` vuelve a `0` y `next_synthesis_at` vuelve a `0`. |
| `SynthesisEventuallyRuns` | Liveness (con fairness) | Con `ingest` y `synthesis` en leases separados, un hecho `pending` siempre es reclamado en un número acotado de ticks aunque `ingest` esté ocupado o saturado. |

---

## 6. Costo estimado por día (medido vs. supuesto)

| Componente | Base de cálculo | Tipo | Opción A (DeepSeek V4.1) | Opción B (Gemma 4 26B) | Opción C (Híbrida) |
|---|---|---|---:|---:|---:|
| **Síntesis + metadata v2** | 80 llamadas/día (~2.600–3.500 in / ~1.800–2.400 out) | **Medido** (Exp3 por hecho) + **supuesto** (80/día) | **$0,31 / día** *(~$9,40/mes)* | **$0,07 / día** *(~$2,10/mes)* | **~$0,12 / día** *(~$3,60/mes)* |
| **Juez de agrupado** (`llama-3.3-70b`) | ~7.467 neuronas / 1.202 notas (ref. `modelos-juez.md`) | **Medido** (corpus previo) + **supuesto** (~400 notas/día) | ~$0,03 / día *(~$0,90/mes)* | ~$0,03 / día | ~$0,03 / día |
| **Embeddings** (`bge-m3` o actual) | ~400 notas/día × ~400 tokens | **Supuesto** | ~$0,002 / día | ~$0,002 / día | ~$0,002 / día |
| **Workers / D1 / Vectorize** | Plan Workers Paid ($5/mes base) | **Supuesto** (dentro de cuota incluida) | $0,17 / día *(prorrateo)* | $0,17 / día | $0,17 / día |
| **Total estimado (con base Workers Paid)** | | | **~$0,51 / día (~$15,30/mes)** | **~$0,27 / día (~$8,00/mes)** | **~$0,32 / día (~$9,50/mes)** |

*(Conversión Workers AI: `$0,011` por 1.000 neuronas. Los valores por llamada de DeepSeek V4.1 y Gemma 4 provienen de las llamadas reales medidas en Exp2/Exp3; el volumen diario de 80 síntesis/día y 400 notas/día es supuesto a partir del snapshot de 54 hechos en ~24 h.)*

---

## 7. Plan de migración incremental (desde `04c2a51`)

Todo ocurre en una **rama nueva** y se valida en **preview** antes de pedir aprobación de Rodrigo para producción:

1. **Migración D1 `0006_synthesis_v2.sql` (aditiva, reversible):**
   - Agregar `framing`, `subjectivities_json`, `analysis_version` a `cluster_articles`.
   - Agregar `model_id` a `clusters`.
   - Soportar leases por nombre (`'ingest'` y `'synthesis'` — la tabla `pipeline_leases` ya tiene `name PRIMARY KEY`, **no requiere cambio de esquema**).
2. **Desacoplar `runPipeline` en dos entrypoints:**
   - `runIngest(env)` (Cron `*/15 * * * *`)
   - `runSynthesis(env)` (Cron `*/5 * * * *`)
   - Reutilizar `pipelineLease(env.DB, run, name)` con lease parametrizable.
3. **Implementar `neutral-synthesis.ts` v2:**
   - Modelo configurable por env var (`SYNTHESIS_MODEL`), default `deepseek-v4.1-flash-1214` (con `thinking: false`, sin `json_schema`).
   - Parser tolerante a fences Markdown + prompt v2 (sin `"omisión de..."`, sin placeholders `"..."`, separando `who` y `outlet`).
   - Reemplazar bloqueo de 12 palabras por telemetría (o umbral duro ≥ 25 palabras excluyendo citas).
4. **Actualizar API y UI:**
   - `GET /api/stories?view=top`: filtrar `source_count >= 3 AND status = 'ready'`.
   - `GET /api/stories/:id`: devolver `framing` y `subjectivities` por artículo; ocultar hechos de 3+ medios que no estén `ready`.
   - `client/Detail.tsx`: renderizar Tono, Encuadre y Subjetividades en la tabla inferior.
5. **Actualizar specs formales y tests:**
   - `formal/PipelineSync.tla`: modelar los 2 leases, `PublicVisibilityRequiresReady`, `ReadyNeverRegresses`, y verificar con TLC.
   - `tests/core.test.ts` y `tests/sync.test.ts`: cubrir parser v2, visibilidad `ready`, y re-síntesis sin regresión.
6. **Validación en preview (criterios de salida antes de pedir OK de Rodrigo):**
   - Correr backfill sobre los 54 hechos reales en preview.
   - Meta: **≥ 95 %** de hechos de 3+ medios en `status = 'ready'`, **0** hechos sin síntesis visibles en portada, latencia p95 < 25 s (DeepSeek) o < 60 s (Gemma 4), revisión editorial manual de 10 hechos completos (cifras, atribución, encuadre, subjetividades).
   - **Rollback:** mantener `SYNTHESIS_PROMPT_VERSION` y columnas aditivas permite volver al commit anterior en un solo redeploy sin pérdida de datos.
