# Propuesta Ronda 1 — Robustez de la base de Noema

**Autor:** Gemini  
**Fecha:** 23/12/2026  
**Alcance:** Análisis de diseño de solo lectura sobre el commit `04c2a51` (`feat/cluster-two-stage`). No se modificó código ni se tocó producción, bases de datos o servicios pagos.

## Resumen ejecutivo

La base actual se siente frágil por **dos problemas estructurales** que explican casi todos los síntomas:

1. **Los límites de tiempo son cooperativos (solo de admisión) y no tienen timeout real por llamada de IA.** El Worker no se defiende contra llamadas lentas de `Llama 3.3 70B` (síntesis, con `max_tokens: 4096` y reintento interno), `Llama 3.1 8B` (triage) ni `BGE-M3` (embeddings). Además, la síntesis siempre admite al menos 1 cluster aunque `RUN_BUDGET_MS` (90 s) ya esté agotado (`run.ts:219`). Cuando ese cluster es grande y reintenta internamente, la corrida supera el lease de 240 s y explota con `NOT NULL constraint failed: pipeline_leases.owner_id`.
2. **Demasiadas responsabilidades acopladas en un mismo cron y un mismo prompt.** Un solo tick cada 15 min hace: descarga de feeds + triage + embeddings + carga completa de ventana de 36 h desde D1 + juez LLM + síntesis (todo o nada con 4 validaciones estrictas en un solo JSON) + limpieza de shadow. Y cualquier fallo de un feed externo (Infobae 403) o de un cluster difícil (Insfrán) contamina el estado global de la corrida (`partial` / `failed`).

La prioridad de Rodrigo —**pocas funcionalidades pero robustas**— lleva a una estrategia clara: **sacar piezas antes de agregar nuevas**, poner timeouts duros con `AbortSignal` y reserva real dentro del lease, dar *fairness* a las colas (síntesis y pendientes), y simplificar la síntesis antes de pensar en fusiones automáticas de clusters.

---

## 1. Diagnóstico de causa raíz por problema (1 al 10)

### 1. Corridas que superan el lease de 240 s y terminan `failed`
- **Verificado en código/datos:**
  - `src/pipeline/lease.ts:3`: `LEASE_TTL_MS = 240_000`, sin renovación/heartbeat.
  - `src/pipeline/lease.ts:28-38`: cuando el lease expira, `write()` inserta `owner_id = NULL` a propósito, provocando `D1_ERROR: NOT NULL constraint failed: pipeline_leases.owner_id` (error exacto observado en las 17 corridas `failed`).
  - `src/pipeline/run.ts:219`: `const admitSynthesis = () => attempted === 0 || admit();`. Fuerza al menos 1 síntesis aunque ya hayan pasado los 90 s de `RUN_BUDGET_MS`.
  - `src/prompts/neutral-synthesis.ts:28-38` y `:125-138`: `generateSynthesis()` no tiene timeout ni `AbortSignal`, pide `max_tokens: 4096` y `synthesizeCluster()` hace **hasta 2 llamadas secuenciales** a Llama 3.3 70B.
  - `src/pipeline/triage.ts:37-43`: la llamada a Workers AI (`llama-3.1-8b-instruct`) tampoco tiene timeout (a diferencia del `fetch` a `JEV_API_URL` en línea 30 que sí tiene `AbortSignal.timeout(5000)`).
  - `src/pipeline/two-stage.ts:226-228`: `ai.run("@cf/baai/bge-m3", ...)` no tiene timeout.
  - `src/pipeline/run.ts:336-339`: el `catch` reemplaza cualquier causa por el string genérico `"pipeline"`, ocultando en `pipeline_runs.error_message` en qué etapa y por qué falló.
  - `src/pipeline/run.ts:66, 201`: en `CLUSTER_MODE=on` (`apply = true`), ni `clusterer` ni `repairVectors` se ejecutan. Por lo tanto, `repairVectors` **no es** la causa de las corridas lentas en producción.
- **Hipotético (requiere medición):**
  - El problema empezó a las 23:45 (y no a las 22:35) porque recién con el paso de las horas se acumularon clusters con `source_count >= 3` y muchos artículos con extractos de hasta 1500 chars (`src/pipeline/rss.ts:48`), disparando síntesis largas con reintentos internos.
  - Falta loguear duración desglosada por etapa (`feeds`, `pending`, `loadWindow`, `synthesis`, `expireShadow`) en `run.ts:375-391` para confirmar cuánto tiempo exacto consume cada fase.

### 2. Presupuestos de tiempo encadenados (90 s, 60 s, 75 s)
- **Verificado en código:**
  - `src/pipeline/run.ts:16-18`: `PENDING_BUDGET_MS = 60_000`, `REPAIR_BUDGET_MS = 75_000`, `RUN_BUDGET_MS = 90_000`.
  - Son solo predicados booleanos de admisión (`Date.now() - started < ...`); no abortan nada en vuelo.
  - `REPAIR_BUDGET_MS = 75_000` es código muerto cuando `CLUSTER_MODE=on` (`run.ts:201`).
  - `pollFeeds()` (`src/pipeline/feeds.ts:159-161`) espera `Promise.allSettled` de los 4 workers en vuelo, cada uno con `AbortSignal.timeout(15000)` (`rss.ts:127`). Si los feeds consumen ~55 s, `pending` solo recibe ~5 s antes de los 60 s.
  - En `two-stage.ts:62-119`, `loadWindow()` recarga en cada corrida **toda la ventana de 36 h** desde D1 (paginada de a 100) y parsea todos los JSON de embeddings de 1024 floats (`JSON.parse(embedding)`). Si excede el budget, tira `Error("Window load exceeded budget")` (`two-stage.ts:118`).
- **Hipotético:**
  - Con ~895 notas, `loadWindow` implica ~9 queries D1 + parsear ~9 MB de JSON en cada corrida con al menos 1 nota `is_hard_news=1`, lo que probablemente explique una porción relevante del `budget_reached: true` aun antes de síntesis.

### 3. Síntesis frágil (rechazos, 6 `failed`, 25 `pending` con 0 intentos, corridas `partial`)
- **Verificado en código/datos:**
  - **Starvation confirmada de los 25 clusters `pending`:** `src/pipeline/run.ts:221-232` consulta `LIMIT 10 ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END, source_count DESC, updated_at DESC`. Como `admitSynthesis` suele procesar solo 1 cluster por corrida (por el budget agotado), y los clusters grandes que fallan vuelven a ser elegibles a los 15 min (backoff inicial = `900_000 ms`, igual al intervalo del cron) o se resetean a `synthesis_attempts=0, next_synthesis_at=0` apenas entra un medio nuevo (`run.ts:169-172`), los clusters grandes monopolizan la cabeza de la cola. Los 25 clusters chicos nunca llegan al primer lugar antes de salir de la ventana de 36 h.
  - **Fragilidad de validación todo-o-nada:** `src/prompts/neutral-synthesis.ts:5-22` y `:72-104` exigen en una sola llamada JSON estricta: `headline` + `sharedFacts` (>=2 URLs de medios distintos) + `attributedClaims` + `tones` (exactamente 1 entrada por cada URL del cluster, ni una más ni una menos). Un solo desliz tira abajo todo el cluster (`Missing tones`, `Unexpected tone URL`, `Unknown URL`, `Insufficient sources`, `Schema`).
  - **Regla `"Verbatim excerpt"` demasiado estricta (48 rechazos):** `src/prompts/neutral-synthesis.ts:62-70` y `:92-100` rechaza **toda** la síntesis si **cualquier** n-grama de 12 palabras coincide con **cualquier** extracto de hasta 1500 chars. Con cables de agencia (NA) repetidos entre medios y hasta 10 artículos por cluster, las colisiones ocurren casi inevitablemente.
  - **Caja negra en `"Generation failed"` (25 rechazos):** `src/prompts/neutral-synthesis.ts:47-59` colapsa todo error no-Zod/no-lista-blanca a `"Generation failed"` sin distinguir timeout, límite de tokens, 429 o error 5xx del proveedor.
  - **Contaminación del estado de corrida:** `src/pipeline/run.ts:292` agrega `"synthesis " + id` a `errors`, marcando toda la corrida como `partial` (`run.ts:342-346`) por un problema de un único cluster.
- **Hipotético:**
  - `response_format: { type: "json_schema" }` con `z.toJSONSchema(schema)` y prompts grandes (10 artículos × 1500 chars) puede estar aumentando la tasa de `Generation failed` y la latencia en Llama 3.3 70B.

### 4. Hechos partidos que nunca se fusionan
- **Verificado en código/datos:**
  - En `CLUSTER_MODE=on`, no existe ningún paso de fusión entre clusters existentes (`run.ts:66, 201`; `two-stage.ts` solo decide sobre notas nuevas).
  - En `two-stage.ts:218-221`, cada cluster tiene un único representante (`rep`) para el juez (por defecto el primer artículo del cluster). Si ese primero fue una nota atípica ("Fotogaleria NA...", "Se terminó la pesadilla..."), las notas siguientes se comparan mal.
  - El dato `no_candidate 502` sobre ~895 decisiones (~56%) indica que más de la mitad de las notas ni siquiera llegan al juez porque no alcanzan coseno `>= 0.65` (`two-stage.ts:126`).
- **Hipotético:**
  - No se midió aún qué porcentaje de los hechos partidos (cadena nacional, Maradona, AySA, Bolsonaro) falló en la etapa de candidatos (`< 0.65`) vs en el juez (`reject`). Esa diferencia define si el problema está en el embedding/umbral o en el prompt/representante.

### 5. Notas que vencen en la cola de pendientes
- **Verificado en código:**
  - `src/pipeline/run.ts:112-123` selecciona `is_hard_news IS NULL AND published_at >= now - WINDOW` ordenado por `rn ASC, published_at DESC, id ASC` (`ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY published_at DESC, id ASC)`).
  - Es LIFO por medio: cuando se agota el `PENDING_BUDGET_MS` de 60 s, las notas nuevas que siguen llegando desplazan hacia atrás a las más viejas sin procesar, hasta que vencen las 36 h (`WINDOW`, `cluster.ts:2`).
  - Las 2 notas pendientes de LPO y Cronista confirman este modo de fallo.

### 6. Notas que quedan solas para siempre tras `timeout` o `budget` del juez
- **Verificado en código/datos:**
  - `src/pipeline/two-stage.ts:171-190, 229-240`: ante `timeout` (4000 ms) o `remaining === 0` / `!admit()`, devuelve `id = a.id` (cluster singleton) con `outcome = 'timeout' | 'budget'`.
  - `src/pipeline/run.ts:149-180` y `two-stage.ts:255`: se persiste con `is_hard_news = 1` y `embedding_version = 4` (protegido contra `repairVectors`, `reembed.ts:34-38`).
  - No existe ninguna cola de reintento para `timeout`, `budget` o `judge_error`. Dato acumulado: `11 timeout + 1 budget = 12` notas permanentemente huérfanas.

### 7. Títulos canónicos mal armados
- **Verificado en código:**
  - `src/pipeline/run.ts:154` usa literalmente `a.title` de la **primera** nota que creó el cluster como `canonical_headline`.
  - Solo se actualiza cuando una síntesis logra pasar todas las validaciones (`run.ts:310-317`).
  - `src/pipeline/rss.ts:41-49` (`clean`) no remueve emojis, prefijos de formato (`Fotogaleria NA...`) ni puntuación inicial rota (`, el neurocirujano...`).
  - Como 25 clusters están `pending` sin intentos y 6 `failed`, quedan expuestos con el titular crudo inicial.

### 8. Uniones dudosas (columnas de opinión, notas parecidas de otro hecho)
- **Verificado en código:**
  - `src/pipeline/noise-filter.ts:28-36` no bloquea secciones ni paths `/opinion`, `/columnistas`, `/editorial`.
  - `src/pipeline/two-stage.ts:18-28`: el `SYSTEM_PROMPT` del juez no tiene instrucción explícita para excluir o separar columnas de opinión/análisis ni notas de servicios recurrentes (dólar/clima diario).
  - `src/pipeline/two-stage.ts:141-149`: el juez recibe solo título + bajada (160/200 chars) y **solo 1 representante** por cluster candidato, aunque el hit de coseno en `candidates()` pudo haberse dado contra otro miembro distinto del cluster (`two-stage.ts:121-138`).
- **Hipotético:**
  - El caso de Perfil (columnas agrupadas entre sí) puede venir tanto de no filtrar opinión en `noise-filter.ts` como de una similitud alta en el estilo/autor de la columna que supera `0.65` y confunde al juez.

### 9. Repeticiones del mismo medio dentro de un grupo
- **Verificado en código/datos:**
  - `src/pipeline/two-stage.ts:121-138` no marca ni diferencia si un cluster candidato ya contiene artículos del mismo `source_id`.
  - `src/pipeline/run.ts:165` permite múltiples filas del mismo `source_id` en `cluster_articles` (46 clusters hoy).
  - `source_count` sí usa `COUNT(DISTINCT a.source_id)` (`run.ts:167`), pero `run.ts:238-243` manda **todas** las notas del cluster (incluyendo repetidas del mismo medio) al prompt de síntesis.
  - **Impacto directo medido/deducido:** más URLs y más texto del mismo medio aumentan la probabilidad de `"Verbatim excerpt"` (48), `"Insufficient sources"` (11, el LLM cita dos URLs del mismo medio), `"Missing tones"` (7) y latencia de síntesis.

### 10. Feeds de Infobae con 403
- **Verificado en código:**
  - `src/sources/catalog.ts:39-44`: los 3 feeds de Infobae AR apuntan a `/arc/outboundfeeds/rss/category/{politica,economia,sociedad}/`.
  - `src/pipeline/rss.ts:120-128`: `fetchFeed()` usa `User-Agent: Noema/1.0`.
  - `src/pipeline/feeds.ts:74-86`: cada feed tiene backoff exponencial independiente (hasta 6 h), así que no bloquea otros medios, pero cada vez que reintenta suma al array `errors` y marca la corrida como `partial`.
- **Hipotético:**
  - Puede ser un bloqueo de WAF/Cloudflare hacia `User-Agent: Noema/1.0` o hacia IPs de salida de Cloudflare Workers. No corresponde intentar evadir antibots ni falsificar `User-Agent`.

---

## 2. Qué sacar o simplificar

Para cumplir el criterio de Rodrigo (**pocas funcionalidades pero robustas**):

1. **Sacar la ruta dual (`shadow` / `legacy` `clusterer` / `repairVectors`) de la operación activa en un paso posterior (y ya hoy dejar de arrastrar sus presupuestos en `run.ts`).** En modo `on`, `REPAIR_BUDGET_MS = 75_000` y `backlog` (`run.ts:91-110`) no hacen nada pero complican la lectura y el mantenimiento de los presupuestos. Si se decide conservar `two-stage` como único agrupador, simplificar `run.ts` eliminando ramas `shadow`/`legacy` una vez estabilizado.
2. **Sacar `tones` del contrato obligatorio todo-o-nada de la síntesis** (o volverlo un campo opcional/tolerante que no tire abajo `headline` + `sharedFacts` + `attributedClaims`). Hoy 8 rechazos (`Missing tones` + `Unexpected tone URL`) pierden síntesis enteras por una etiqueta secundaria.
3. **Sacar la clasificación de `partial` por fallos individuales de síntesis o de feeds externos en backoff.** La salud de la corrida (`pipeline_runs.status`) debe reflejar si el *pipeline* completó su ciclo dentro del lease sin errores internos de sistema, no si Insfrán falló la validación de Zod o Infobae devolvió 403. Esas métricas van en contadores separados (`syntheses.rejected`, `feeds.failed`).
4. **No agregar por ahora fusión automática de clusters ni reagrupamiento en `on`.** Es una pieza compleja con riesgo de fusiones transitivas falsas (como el paquete económico + cabotaje). Primero estabilizar el runtime, la síntesis y las decisiones individuales.

---

## 3. Propuesta mínima y robusta (en orden de prioridad)

### P0 — Garantizar que ninguna corrida supere el lease (Problemas 1 y 2)
1. **Un único reloj maestro con reserva dura:**
   - Eliminar el bypass `attempted === 0 || admit()` (`run.ts:219`).
   - Fijar presupuestos simples respecto de `started`:
     - `POLL_DEADLINE_MS = 45_000`
     - `PENDING_DEADLINE_MS = 105_000`
     - `SYNTHESIS_DEADLINE_MS = 165_000` (solo admitir si quedan >= `45_000 ms` hasta `SYNTHESIS_DEADLINE_MS`, o >= `75_000 ms` hasta `LEASE_TTL_MS = 240_000`).
   - Con un margen duro de 75 s antes de `LEASE_TTL_MS` (y timeouts por llamada menores a ese margen), **por construcción** la corrida termina antes de perder el lease.
2. **Timeouts reales con `AbortSignal` / `Promise.race` en toda llamada externa o de IA:**
   - `triage.ts:39` (`llama-3.1-8b-instruct`): timeout de `6_000 ms` (cae al fallback local si excede).
   - `two-stage.ts:226` (`bge-m3`): timeout de `8_000 ms`.
   - `neutral-synthesis.ts:28` (`llama-3.3-70b-instruct-fp8-fast`): timeout de `30_000 ms` por llamada, y reintentar internamente **solo si** el deadline de síntesis aún lo permite (o eliminar el reintento interno inmediato y dejar que el próximo tick reintente con backoff). *Recomendación: quitar el reintento interno de `synthesizeCluster` y usar el backoff entre corridas*, así cada intento de síntesis cuesta máximo 30 s en lugar de 60+ s.
3. **Observabilidad por etapa y error real en `pipeline_runs`:**
   - Loguear `timings_ms: { feeds, pending, load_window, synthesis, cleanup }` en el evento `pipeline_run` (`run.ts:375`).
   - En `run.ts:336-339`, guardar el tipo/nombre sanitizado del error y la etapa (`stage`) donde ocurrió la excepción (en lugar de solo `"pipeline"`).

### P0 — Desbloquear y estabilizar la síntesis (Problema 3)
1. **Corregir la inanición (*starvation*) en la cola de síntesis (`run.ts:221-232`):**
   - Cambiar el orden de `source_count DESC` a **priorizar intentos = 0 y más antiguos primero**, o alternar round-robin:
     ```sql
     ORDER BY
       CASE WHEN status = 'pending' THEN 0 ELSE 1 END,
       synthesis_attempts ASC,
       CASE WHEN synthesis_attempts = 0 THEN first_seen_at ELSE next_synthesis_at END ASC
     LIMIT 10
     ```
   - Así los 25 clusters `pending` con 0 intentos dejan de ser aplastados por 1 cluster grande problemático.
   - Adicionalmente, cuando entra un medio nuevo a un cluster `failed` (`run.ts:169-172`), no resetear `synthesis_attempts = 0` indefinidamente: usar un cooldown mínimo (ej. 1 h) para evitar que un cluster ruidoso se cuele cada 15 min.
2. **Simplificar la validación y acotar el input de síntesis:**
   - **Recortar el prompt:** enviar como máximo **1 artículo por `source_id`** (el más reciente o el más largo) y truncar cada `excerpt` a ~600 chars al armar el prompt de síntesis. *Justificación explícita frente al criterio de Rodrigo:* no se está cortando la ingesta ni ocultando notas repetidas en la UI; solo se deduplica la vista enviada al LLM porque la evidencia muestra 46 clusters con duplicados del mismo medio que agrandan el prompt e inducen `Insufficient sources` (11), `Missing tones` (7) y `Verbatim excerpt` (48).
   - **Relajar `tones`:** si faltan tonos o sobra una URL en `tones`, descartar solo los tonos inválidos (o defaults `descriptivo`) en lugar de rechazar toda la síntesis.
   - **Revisar `"Verbatim excerpt"`:** en vez de rechazar por 12 palabras consecutivas en cualquier parte, subir el umbral a 16-20 palabras consecutivas (o ignorar citas entre comillas `«...»` / `"..."` que son inevitables en periodismo factual).
   - **Separar errores del proveedor:** loguear una categoría sanitizada (timeout vs HTTP/rate limit vs respuesta vacía vs parse) en lugar de solo `"Generation failed"`.
   - **Desacoplar `pipeline_runs.status`:** que un rechazo de síntesis individual no marque la corrida como `partial`.

### P1 — Corregir colas de pendientes y fallos transitorios del juez (Problemas 5 y 6)
1. **No perder notas por orden LIFO (`run.ts:112-123`):**
   - Cambiar `ORDER BY rn ASC, published_at DESC` a **FIFO justo por medio**: dentro de la ventana de 36 h, o bien `rn ASC, published_at ASC` (las más viejas pendientes de cada medio primero para que no venzan), o priorizar mitad más nuevas / mitad más viejas si se quiere frescura inmediata. La alternativa más simple y robusta (menos piezas): `rn ASC, published_at ASC`.
2. **No dejar `timeout`/`budget`/`judge_error` permanentemente solos (`two-stage.ts:171-190, 229-240`):**
   - Si falla el juez por `timeout`, `budget` o `judge_error`, no emitir una decisión terminal `embedding_version=4`. Opción mínima: dejar `is_hard_news = NULL` (no persistir todavía el cluster) con un `triage_attempts` / `cluster_attempts` acotado (máx. 2 intentos), o bien permitir que un cluster singleton con `outcome IN ('timeout','budget','judge_error')` sea reevaluado una vez en la siguiente corrida mientras siga en ventana. Lo más simple: **no commitear la asignación hasta tener decisión real (`join`, `reject`, `no_candidate`)**, con un tope de 2 intentos tras el cual recién se guarda como singleton definitivo (`judge_exhausted`).

### P1 — Higiene de titulares y filtro de opinión (Problemas 7 y 8)
1. **Titular canónico inicial limpio (`rss.ts` / `run.ts:154`):**
   - Función pura de sanitización/rechazo de candidatos para `canonical_headline`: quitar emojis iniciales (`🔴`, etc.), detectar títulos que empiezan con puntuación (`,`, `;`, `:`) o `Fotogaleria`, y si una nota nueva se une al cluster (`join`) cuyo título inicial era defectuoso (y todavía no hay síntesis `ready`), permitir reemplazar el `canonical_headline`.
2. **Filtrar opinión / mejorar el prompt del juez (`noise-filter.ts` / `two-stage.ts`):**
   - Agregar `/opinion`, `/columnistas`, `/editorial` al bloqueo de paths/secciones de `noise-filter.ts` (a confirmar con Rodrigo si quiere excluir opinión o solo no agruparla). Si quiere mostrarla sin agruparla, entonces en `two-stage.ts` excluirla de clustering o agregar la regla explícita al `SYSTEM_PROMPT`: *"Columnas de opinión, análisis o editoriales que no reportan el mismo hecho puntual van como null"*.
   - Al mostrar cada candidato al juez en `two-stage.ts:232-238`, incluir el título del **miembro que generó el mejor score** (no solo el `rep` inicial del cluster), ya que eso evita discordancias entre el vector que disparó el hit (`>= 0.65`) y el texto que lee el juez.

### P2 — Reducir ruido de Infobae 403 (Problema 10) y evaluar fusiones (Problema 4)
1. **Infobae AR (`catalog.ts:39-44`):**
   - Diagnosticar primero desde fuera (sin modificar el Worker ni spoofing) si los 3 feeds devuelven 403 por IP de Cloudflare Workers o por `User-Agent: Noema/1.0`.
   - Si siguen en 403 sostenido, deshabilitarlos temporalmente (`enabled = 0` en D1 o flag en catálogo) hasta resolver acceso legítimo o usar otro medio/feed oficial, y sacar el ruido de `partial`.
2. **No implementar fusiones automáticas de clusters todavía (Problema 4):**
   - Antes de diseñar un merge en modo `on`, medir sobre los 895 artículos actuales qué fracción de los pares partidos conocidos (cadena nacional, Maradona, AySA, Bolsonaro) falló por `score < 0.65` (`no_candidate`) vs por `reject` del juez. Solo con ese dato se decide si basta ajustar el representante/umbral (ej. `0.60` con el mismo presupuesto acotado del juez) o si realmente hace falta un paso periódico de fusión.

---

## 4. Cómo probar cada punto (sin tocar producción primero)

| Cambio | Prueba en tests / local | Prueba en preview / datos | Invariantes TLA+ / `everystate` |
|---|---|---|---|
| Deadlines duros + timeouts reales (`P0`) | Test unitario con `ai.run` colgado/lento verificando que aborta al timeout, libera el lease y registra la etapa en `error_message`. | Correr 4-6 ciclos en preview con clusters de 8-10 medios; confirmar `timings_ms`, 0 corridas > 180 s y 0 `NOT NULL constraint failed: pipeline_leases.owner_id`. | Extender `PipelineSync.tla`: modelar `elapsed`, `RunDeadline < LeaseTTL` y la propiedad `RunCompletesWithinLease` (todo `Commit`/`Reject` solo ocurre si `elapsed <= LeaseTTL`). |
| Fairness y simplificación de síntesis (`P0`) | Tests de `validateSynthesisOutput` con `tones` incompleto, cita de 12 vs 18 palabras y duplicados del mismo `source_id`. Test SQL de selección de cola con 1 grande fallando y 25 chicos `pending`. | En preview con snapshot local de la base actual (51 clusters 3+ medios): medir cuántos de los 25 `pending` pasan a `ready` en 3 corridas, y cuánto cae cada motivo de rechazo (`Verbatim excerpt`, `Generation failed`, `Missing tones`, `Insufficient sources`). | Extender `PipelineSync.tla` a **múltiples clusters (al menos 2)** y verificar **liveness / no-starvation**: `<>(cluster_attempts=0 => eventually synthesized or failed)` (con fairness débil en ticks). |
| Cola FIFO de pendientes y reintento de `timeout`/`budget` (`P1`) | Test unitario de `run.ts` con notas nuevas llegando cada corrida y notas viejas en cola; verificar que las viejas avanzan. Test de `two-stage.ts` donde el juez da `timeout` en intento 1 y `join` en intento 2. | Verificar en preview que `timeout`/`budget` no queden como singletons definitivos tras 1 fallo, y que el contador de `attempts` corta en 2. | Actualizar `TwoStage.tla`: separar outcomes terminales (`join`, `reject`, `no_candidate`, `judge_exhausted`) de transitorios (`timeout`, `budget`, `judge_error`); acotar `Durable` a terminales y agregar `BoundedRetries`. |
| Titular limpio + filtro opinión + mejor miembro al juez (`P1`) | Tests unitarios de sanitización sobre los 3 titulares reales del dossier (`, el neurocirujano...`, `Fotogaleria NA...`, `🔴 Dólar oficial...`). | Reevaluar sin costo (o en preview acotado) los pares conocidos de Perfil y La Nación/cabotaje para confirmar si caen los falsos `join` sin disparar falsos `reject`. | No requiere cambios en TLA+; se valida por tests de regresión. |
| Diagnóstico de `no_candidate` vs `reject` (`P2`) | Script local de solo lectura sobre los embeddings ya guardados en un dump de D1 (0 llamadas pagas). | Medir el coseno exacto entre los pares partidos reales (cadena nacional, Maradona, AySA, Bolsonaro). Confirmaría subir/bajar `0.65` solo si la mayoría está entre `0.55` y `0.65`. | Si a futuro se agrega fusión en `on`, crear invariante de conservación y no-regresión de `ready` (análoga a `VectorRepair.tla`). |
| Infobae 403 (`P2`) | `curl` local con y sin `User-Agent: Noema/1.0` a las 3 URLs. | Confirmar si el 403 es por UA o por IP de Worker. Si es por IP de Worker, deshabilitar `enabled=0` y verificar que bajen los `partial`. | `FeedIndependence` ya existe en `PipelineSync.tla`. |

---

## 5. Desacuerdos esperables con la otra propuesta (Astra)

1. **¿Fusionar clusters en modo `on` ahora o después?** Astra podría proponer agregar un paso de merge automático de clusters existentes para resolver los hechos partidos (Problema 4). Mi postura: **no agregar fusiones todavía**. Primero hay que hacer que el pipeline no se caiga por lease, que la síntesis no mate a los 25 clusters chicos, y medir con datos locales por qué se partieron (si el coseno fue `< 0.65` o si fue `reject` del juez). Un merge automático antes de arreglar `on` agrega una pieza compleja con riesgo real de unir hechos distintos.
2. **¿Deduplicar por `source_id` en el prompt de síntesis?** Como el dossier pide no agregar cortes por mismo medio sin justificación, Astra podría dejar todas las notas del mismo medio en el prompt. Mi postura: **no cortar ingesta ni UI, pero sí deduplicar a 1 nota por `source_id` en el prompt de síntesis**. La evidencia actual (46 clusters con duplicados del mismo medio, 11 `Insufficient sources`, 7 `Missing tones`, 48 `Verbatim excerpt` y latencia > 240 s) justifica plenamente esa simplificación.
3. **¿Eliminar el reintento interno de `synthesizeCluster`?** Astra podría preferir conservar el reintento interno (con otro prompt corrector) para subir la tasa de éxito en el primer intento. Mi postura: **eliminarlo** (dejar 1 llamada de máx. 30 s por cluster y por corrida). El reintento interno duplica el costo de tiempo dentro de un mismo Worker y es una de las causas directas de que el pipeline se coma el lease de 240 s.
4. **¿Mantener `tones` estricto vs volverlo tolerante?** Astra podría mantener `tones` en el esquema estricto ajustando solo el prompt. Mi postura: si la prioridad es robustez con pocas piezas, **un campo secundario no puede tumbar una síntesis válida**.
5. **¿Subir `LEASE_TTL_MS` (ej. a 480 s) en vez de poner timeouts duros?** Subir el TTL solo esconde el problema y deja el sistema congelado más tiempo cuando una llamada de IA se cuelga. La solución correcta es **bajar los techos de cada etapa** y poner `AbortSignal` real en cada llamada, manteniendo el lease corto (240 s o incluso 180 s).
