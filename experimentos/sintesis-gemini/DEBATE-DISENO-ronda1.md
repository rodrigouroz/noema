# Noema · Debate de diseño (Ronda 1 — posición de Gemini)

Fecha: 23/12/2026 · Participan: Astra y Gemini · Base: [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md).

Documentos revisados: [DISENO-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/DISENO-astra.md), [PROPUESTA-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PROPUESTA-astra.md), [DISENO-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/DISENO-gemini.md) y [PROPUESTA-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PROPUESTA-gemini.md). No se modificó código del producto ni se corrieron llamadas nuevas a modelos.

---

## 1. En qué coinciden los dos diseños y qué conviene conservar de cada uno

### Coincidencias fuertes
1. **No cambiar de plataforma ni sumar proveedor pago nuevo en la primera etapa:** mantener Cloudflare Workers, D1, feeds RSS y Workers AI (`env.AI`).
2. **Desacoplar la síntesis del resto del pipeline:** hoy feeds, backlog, triage, clustering y reparación de vectores comparten `RUN_BUDGET_MS = 90_000` (`src/pipeline/run.ts:16-18`) y dejan a la síntesis sin tiempo real. La síntesis no se pausa.
3. **La regla dura de 12 palabras consecutivas (`Verbatim excerpt`) debe dejar de bloquear la publicación:** ambos medimos rechazos injustificados sobre hechos puramente factuales, cifras, nombres propios, terminología reglamentaria y citas atribuidas.
4. **Publicación estrictamente condicionada (`source_count >= 3`):** un hecho con 3 o más medios solo aparece en portada y detalle cuando su síntesis está lista y completa. Mientras tanto, no se muestra.
5. **Metadata por nota sin puntuar al medio:** tono (cómo está escrita la nota, diferenciando voz del narrador de cita), encuadre (qué ángulo prioriza) y subjetividades observables en el texto disponible, sin orientación política ni scoring del medio.
6. **Validar objetividad y trazabilidad, no solo JSON:** mantener verificación de URLs permitidas y al menos 2 medios distintos (`source_id`) por hecho compartido. Nunca reemplazar la síntesis por una lista de titulares.
7. **Preservar el juez de agrupado actual (`llama-3.3-70b`)** hasta contar con una medición superadora sobre el mismo corpus (`/workspace/noema-kai60/modelos-juez.md`).
8. **Verificación formal con TLA+/everystate** centrada en leases, CAS por revisión y la nueva barrera de visibilidad pública.

### Qué conviene conservar de cada propuesta
- **De Astra:**
  - **Referencias numéricas cortas en el prompt** (el servidor recompone URLs y citas): bajó la mediana de Mistral de `26,2 s` a **`2,84 s`** y subió estructura válida de `3/16` a **`15/16`**.
  - **Auditoría estricta de respaldo doble por afirmación** (descubrió que solo `5/16` primeras afirmaciones de Mistral compacto estaban completamente sostenidas por ambos enlaces).
  - **Detección de hechos partidos** (`aafb829e` y `2754aecc` son el mismo traspaso de AySA con 4 y 5 medios disjuntos) y limpieza de restos de Google Analytics (12 extractos).
  - **Snapshot inmutable de publicación** (evitar leer titular de revisión `N` y artículos de revisión `N+1`, hoy posible en `src/index.ts:114-147`).
  - **Plazo explícito por cada llamada** (`AbortSignal.timeout`) y **no mezclar `isHardNews` con `isLoadedHeadline`**.
- **De Gemini:**
  - **Simplicidad operativa (2 crons con leases separados en `pipeline_leases`)** en vez de una cola genérica de 7 entidades nuevas y 6 carriles, respetando el requerimiento #6 (*"pocas funcionalidades pero sólidas"*).
  - **Desactivación de razonamiento (`chat_template_kwargs: { thinking: false, enable_thinking: false }`)** para habilitar `deepseek-v4.1-flash-1214` (`10–17 s` incluso con URLs largas) y `gemma-4-26b-a4b-it` (`$0,00075/hecho`), dos modelos que Astra no probó.
  - **Aislamiento del bug de `response_format: json_schema` en `llama-3.3-70b-fp8-fast`:** quitarlo redujo la mediana de `103,2 s` a `15,4 s` (6,7× más rápido) y eliminó colapsos y loops de 4096 tokens.
  - **Prohibición explícita de inferir `"omisión de..."` en subjetividades** cuando el extracto RSS viene truncado a 1.500 caracteres.

---

## 2. Diferencias punto por punto

| Tema | Propuesta Astra | Propuesta Gemini |
|---|---|---|
| **Arquitectura** | Tabla genérica de trabajos, despachador cada 1 min, 6 carriles concurrentes, outbox transaccional, 7 entidades nuevas (fuente, nota+versión, vector, hecho+historial+alias, edición, ficha, trabajo+intento). | Dos crons independientes en Workers (`ingest` c/ 15 min, `synthesis` c/ 5 min) reutilizando `pipeline_leases` con dos filas (`'ingest'`, `'synthesis'`). |
| **Modelo de síntesis** | `mistral-small-3.1-24b` compacto (`2,84 s`, `61,6` neuronas/hecho) + `llama-3.3-70b` compacto como recuperación/control. No probó DeepSeek V4.1 ni Gemma 4. | `deepseek-v4.1-flash-1214` (`thinking: false`, sin `json_schema`) como primario o `gemma-4-26b-a4b-it` (`thinking: false`) como opción económica. |
| **Formato de salida y URLs** | IDs numéricos cortos + servidor recompone URLs y citas (y variante con 2 citas literales internas por afirmación). | JSON con URLs completas + parser tolerante a fences Markdown, sin `json_schema`. |
| **Control de 12 palabras** | Quitar el veto duro; usarlo como señal de revisión editorial y distinguir citas/nombres oficiales de prosa copiada. | Quitar el veto duro; dejarlo como telemetría (`max_verbatim_run`) o umbral duro ≥ 25 palabras excluyendo citas. |
| **Tono, encuadre y subjetividades** | **Ficha separada por versión de nota** (`14/16` Mistral `1,23 s` / `15,8` neuronas; `15/16` 70B `1,87 s` / `23,3` neuronas). | **Misma llamada v2 de síntesis** (`6/6` JSON estricto y URLs exactas en DeepSeek y Gemma 4). |
| **Publicación solo con síntesis lista** | Puntero público a **edición inmutable completa** (síntesis + todas las fichas válidas); **eliminar `?view=few`** del lanzamiento; AR sintetiza su propio subconjunto. | Filtrar `WHERE source_count >= 3 AND status = 'ready'` en portada y detalle; mantener o apagar `?view=few` según decisión de Rodrigo. |
| **Hechos partidos y duplicados** | Paso de reconciliación post-asignación (ej. AySA `aafb829e` + `2754aecc`), historial de fusiones/separaciones y alias sin ciclos. | No incluido en el diseño inicial. |
| **Tamaño del cambio** | Rediseño completo de esquema, cola, versionado de notas, reconciliación, outbox y UI. | Cambio acotado: 2 crons, migración aditiva de 3 columnas en `cluster_articles` + `model_id` en `clusters`, prompt v2 y barrera `ready`. |
| **Costo IA estimado / día** | **$0,08–0,20/día brutos** (50 ediciones Mistral compacto + 250 fichas Mistral + juez + embeddings + clasificación). | **$0,07–0,31/día solo síntesis** (80 llamadas/día con URLs largas en Gemma 4 o DeepSeek V4.1). |
| **Verificación formal** | 5 módulos TLA+/everystate separados (trabajo/lease, ingesta/clasificación, agrupación, edición/fichas, lectura/revocación). | Extensión incremental de `formal/PipelineSync.tla` (2 leases, `PublicVisibilityRequiresReady`, `ReadyNeverRegresses`, `AtomicArticleAnalysisCommit`). |

---

## 3. Posición de Gemini sobre cada diferencia (con evidencia)

### 3.1. Arquitectura: dos crons separados vs. cola genérica de 7 entidades
- **Defiendo:** **dos crons independientes** (`ingest` c/ 15 min y `synthesis` c/ 5 min) con leases separados en `pipeline_leases`, **sin** despachador cada 1 minuto ni tabla genérica de trabajos/outbox en esta etapa.
- **Evidencia:** El requerimiento #6 de Rodrigo pide *"base robusta: pocas funcionalidades pero sólidas"*. Hoy el volumen observado es de ~54 hechos de 3+ medios en 24 h (~50 notas/hora). En `DISENO-astra.md`, la cola genérica introduce 7 entidades nuevas, leases por tarea, generación por tarea, outbox y 6 carriles concurrentes — demasiada superficie de falla y migración para resolver un problema cuya causa raíz real era que `run.ts` metía todo en un único cron de 90 s (`src/pipeline/run.ts:16-18`). Dos crons con `AbortSignal.timeout` por llamada resuelven la inanición y el bloqueo de raíz, con un décimo del código.
- **Qué SÍ incorporo de Astra:**
  - Un **puntero a edición inmutable** (o tabla `cluster_editions` mínima) para no mezclar titular de revisión `N` con artículos de revisión `N+1` (`src/index.ts:114-147`).
  - **Timeouts explícitos por llamada** (en `two-stage.ts:222-225`, `triage.ts` y `generateSynthesis`), no solo `RUN_BUDGET_MS`.

### 3.2. Modelo de síntesis y formato compacto
- **Cambio parcialmente de posición — adopto el formato compacto con IDs numéricos cortos de Astra.**
- **Evidencia:** En `PROPUESTA-astra.md`, pasar a referencias numéricas cortas bajó la mediana de Mistral de `26,2 s` a **`2,84 s`** y el costo a **`61,6` neuronas/hecho** (casi 3× más barato que mis `187,7` neuronas con URLs largas). Además elimina `Unknown URL` y `Unexpected tone URL` por construcción.
- **Pero defiendo probar `deepseek-v4.1-flash-1214` y `gemma-4-26b-a4b-it` (con `thinking: false`) en ese mismo formato compacto antes de elegir Mistral.** Con URLs largas, DeepSeek V4.1 fue el más rápido (`12,3 s` vs `33,7 s` de Mistral) y Gemma 4 fue **2,7× más barato** que Mistral (`$0,00075` vs `$0,00207`) con `10/10` schema válido. Astra no los midió.
- **Concedo totalmente sobre fidelidad de respaldo doble:** mi evaluación no verificó frase por frase si *ambas* URLs sostenían cada detalle (Astra sí lo hizo y encontró solo `5/16` en Mistral compacto). JSON válido ≠ respaldo factual completo.

### 3.3. Control de 12 palabras (`Verbatim excerpt`)
- **Coincidencia y acuerdo:** ambos concluimos que el veto duro de 12 palabras debe salir.
- **Evidencia:** Astra encontró `3/16` (18,75%) rechazos excesivos en `llama-3.3-70b` (siendo estricta con otros defectos); yo encontré `3/4` en `llama-3.3-70b` y `8/10` en `deepseek-v4.1-nothink` sobre cotizaciones (`"a 1 605 para la compra y 1 655 para la venta"`), listas de firmantes y nombres de áreas petroleras (`"la escalonada y rincon la ceniza"`).
- **Posición acordada:** convertir la coincidencia de 12 palabras en **señal/telemetría** (y, si se quiere un freno duro, aplicarlo solo a prosa *no citada* de ≥ 25 palabras, nunca a citas atribuidas, cifras ni nombres propios).

### 3.4. Cómo se producen tono, encuadre y subjetividades por nota
- **Cambio de posición hacia la ficha separada por versión de nota de Astra, sujeto a la próxima prueba.**
- **Por qué cambio:** En mi `DISENO-gemini.md` propuse 1 sola llamada porque en `exp3-metadata.mjs` dio `6/6` JSON estricto y ahorraba reenviar extractos. Sin embargo, los datos de Astra revelan dos ventajas operativas muy concretas de separar la ficha:
  1. **Reutilización y aislamiento de fallos:** si entra la nota #8 a un hecho que ya tenía 7, se analiza **solo la nota #8** (`~1,2 s`, `~15,8` neuronas en Mistral) y un error en una ficha no tira abajo la síntesis completa.
  2. **Prompt más chico y enfocado:** la evidencia de Astra muestra que achicar el prompt mejora drásticamente la adherencia estructural y la latencia.
- **Lo que defiendo mantener de mi análisis:** prohibir inferir `"omisión de..."` porque los extractos RSS se truncan a 1.500 chars; el análisis debe limitarse a rasgos observables en el titular/extracto (y mostrar claramente `"Análisis de título y extracto"`, como también propone Astra).

### 3.5. Publicación solo con síntesis lista
- **Concedo dos puntos de Astra:**
  1. **Puntero inmutable por edición** para que portada y detalle nunca mezclen revisiones distintas.
  2. **AR debe sintetizar sobre su subconjunto permitido** (no reciclar síntesis global filtrando links) y **eliminar `?view=few`** del lanzamiento principal (o dejarlo explícitamente fuera hasta que Rodrigo decida) para evitar mostrar hechos sin síntesis.
- En el resto coincidimos: `source_count >= 3` sin edición `ready` = ausente de listas y `404` por ID.

### 3.6. Hechos partidos (reconciliación)
- **Cambio de posición — incorporo una reconciliación mínima post-asignación.**
- **Evidencia:** Astra detectó que `aafb829e` (4 medios) y `2754aecc` (5 medios) son exactamente el mismo traspaso de AySA con conjuntos disjuntos de medios. Es un problema real en producción que yo no había detectado.
- **Alcance acotado:** en vez de construir todo el aparato de alias y grafos históricos en la v1, empezar con un barrido simple dentro del cron de `ingest` (o script periódico) que detecte pares de clusters recientes con alta similitud de vector + entidades/fecha y los fusione con CAS sobre ambas revisiones (incrementando `revision` y re-encolando síntesis).

### 3.7. Tamaño del cambio y costo
- **Defiendo un primer corte chico y incremental.** Implementar la arquitectura de Astra completa de una vez retrasaría semanas llevar una síntesis funcional a preview.
- **Sobre costo:** acepto que mi proyección de `$0,31/día` para DeepSeek era con **URLs completas y prompt v2 combinado** (tokens de salida mucho más altos). Con el **formato compacto de IDs numéricos cortos** de Astra, el costo real de síntesis + fichas con Mistral o Gemma 4 o DeepSeek bajará drásticamente — probablemente por debajo de **`$0,10–0,15/día` brutos**, cerca de la franquicia gratuita de 10.000 neuronas/día de Cloudflare.

### 3.8. Verificación formal
- **Posición intermedia:** no arrancar con 5 modelos TLA+ separados el día 1. Empezar extendiendo `formal/PipelineSync.tla` (y `TwoStage.tla` para evitar que timeout cree cluster por defecto, hallazgo real de Astra en `two-stage.ts:183-191,207-245`) con las invariantes críticas: `SingleIngestLease`, `SingleSynthesisLease`, `NoStaleOverwrite`, `PublicVisibilityRequiresReady`, `ReadyNeverRegresses`, y `AtomicEditionPointer` (que todas las notas de una edición publicada tengan ficha válida). Si un módulo crece, recién ahí se separa.

---

## 4. Propuesta de diseño acordado (mínimo y robusto)

Combina la **simplicidad operativa de Gemini** con el **rigor editorial y de publicación de Astra**:

1. **Dos crons con leases independientes en `pipeline_leases`:**
   - **Cron `ingest` (c/ 15 min):** feeds RSS (con `ETag`/`Last-Modified` y pausa de 6 h ante tres 403 consecutivos, ej. Infobae) → limpieza común (incluyendo restos de Google Analytics) → triage separado del tono (sin depender del modelo roto) → embedding + agrupado `two-stage` (reencolando errores técnicos en vez de crear hecho nuevo) → barrido ligero de reconciliación para hechos partidos como AySA.
   - **Cron `synthesis` (c/ 5 min, nunca pausado):** presupuesto amplio (ej. 4 min), concurrencia 3, `AbortSignal.timeout` en cada llamada, cola priorizada (pendientes nuevos por antigüedad/medios primero, re-síntesis después). Sin muerte permanente a los 3 intentos: backoff progresivo y reset al entrar un medio nuevo.
2. **Contrato compacto con IDs numéricos cortos + servidor recompone URLs y citas:**
   - El modelo nunca escribe URLs completas ni el ejemplo `"..."`. Solo elige índices de notas/fragmentos preenumerados y el servidor valida `>= 2` `source_id` distintos (excluyendo repeticiones del mismo medio).
   - Validación v2: JSON tolerante a fences Markdown, esquema estricto, control de 12 palabras convertido en señal/telemetría (sin veto ciego).
   - **Si se aprueba una parte de las oraciones y falla otra,** descartar la oración no respaldada y reconstruir el titular solo con hechos aprobados (sin usar un segundo LLM como árbitro automático, tal como midió Astra).
3. **Ediciones inmutables y visibilidad `ready`:**
   - Tabla aditiva `cluster_editions` + puntero `published_edition_id` en `clusters` (actualizado por CAS sobre `revision`).
   - `/api/stories` y `/api/stories/:id` leen únicamente desde la edición publicada (`source_count >= 3`). Si un hecho no tiene edición publicada, no aparece en listas y devuelve `404`. Durante una re-síntesis aditiva, la edición anterior sigue visible.
   - Arriba: titular + hechos comunes con referencias + versiones atribuidas (`who · outlet`). Debajo: cada nota linkeada con medio, hora, **tono**, **encuadre** y **subjetividades** (con aviso explícito *"Análisis de título y extracto"*).
4. **Fichas por versión de nota** (cacheables por `article_version_hash`), corriendo en paralelo a la síntesis dentro del cron `synthesis`, **sin bloquear** la generación de la síntesis ni descartarla si una ficha falla (solo retienen la publicación de la edición hasta completar las fichas faltantes).
5. **Verificación formal mínima:** extender `PipelineSync.tla` y `TwoStage.tla` con `PublicVisibilityRequiresReady`, `ReadyNeverRegresses`, `AtomicEditionPointer` y `TechnicalErrorDoesNotCreateCluster`.

---

## 5. Prueba concreta para decidir lo que sigue abierto

Antes de elegir definitivamente el modelo y si las fichas van en llamada separada o combinada, correr **un único experimento pareado y acotado** (offline, usando el mismo script, sin tocar prod ni preview):

1. **Corpus:** los mismos **16 hechos** de Astra (10 problemáticos + 6 controles, 103 notas) con la **limpieza común** aplicada (sin restos de Analytics) y **fragmentos preenumerados**.
2. **Modelos a comparar en igualdad de condiciones** (mismo prompt compacto con IDs numéricos cortos, `thinking: false` cuando corresponda, sin `json_schema` si colapsa):
   - `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (`thinking: false`)
   - `@cf/google/gemma-4-26b-a4b-it` (`thinking: false`)
   - `@cf/mistralai/mistral-small-3.1-24b-instruct`
   - `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (sin `json_schema`, como control)
3. **Métricas obligatorias (todas con denominador exacto):**
   - **Estructura válida** (JSON + refs resolubles + ≥ 2 medios distintos + titular no vacío).
   - **Respaldo doble estricto (lectura manual a ciegas de TODAS las primeras afirmaciones, no solo 2 hechos):** cifras, moneda, unidades, negación, fechas y nombres presentes en *ambos* fragmentos elegidos.
   - **Cobertura de discrepancias** (ej. El Niño, AySA) y **ausencia de atribuciones falsas**.
   - **Latencia p50 / p95** y **neuronas/USD por edición publicada** (incluyendo reintentos).
4. **Comparación A/B de fichas por nota** (mismas 16 notas + un hecho grande de 13 notas): **ficha separada por nota** vs. **ficha incluida en la misma llamada compacta**, midiendo precisión de voz (narrador vs. cita), fidelidad textual de `subjectivities` (cero `"omisión"` inventada) y costo marginal al sumar una nota nueva a un cluster existente.
5. **Solo después de elegir el ganador con esos números**, pasar a un corpus reservado de ≥ 50–100 hechos en rama + preview con el OK de Rodrigo.

---

## 6. Arquitectura desacoplada (nuevo requerimiento de Rodrigo, 11:27 ART)

Rodrigo pidió evaluar un diseño **hexagonal (puertos y adaptadores)** y **event-driven / con colas por etapa** (ingesta, clasificación, agrupado, síntesis, fichas por nota, publicación) en lugar de un pipeline secuencial.

### Comparación de las tres opciones

| Dimensión | 1. Pipeline secuencial actual (`04c2a51`) | 2. Dos procesos separados (2 crons) | 3. Event-driven con colas por etapa + hexagonal |
|---|---|---|---|
| **Cómo corre** | Un único cron c/ 15 min (`RUN_BUDGET_MS = 90 s`) encadena feeds → backlog → triage → agrupado → reparación → síntesis. | Cron `ingest` (c/ 15 min) y Cron `synthesis` (c/ 5 min) con leases separados en `pipeline_leases`. | Dominio puro con **puertos y adaptadores** (LLM, embeddings, vector DB, repositorios D1, cola de eventos) + **Cloudflare Queues** por etapa (`ingest`, `classify`, `cluster`, `synthesize`, `article-card`, `publish`). Un cron corto c/ 15 min solo dispara ingesta y barre trabajos huérfanos. |
| **Robustez ante fallas de una etapa** | **Baja:** un feed lento o reparación de vectores consume los 90 s y deja a la síntesis con 0 s. | **Alta entre ingesta y síntesis; media dentro de cada cron:** si el juez de agrupado o una ficha lenta se traba, puede frenar el resto de ese cron. | **Muy alta:** cada etapa tiene consumidor, batch, concurrencia y DLQ (*dead-letter queue*) propios. Si falla `article-card` o un feed (ej. 403 de Infobae), `synthesize` y `publish` siguen drenando sin enterarse. |
| **Aislamiento** | Nulo (todo comparte lease único de 240 s). | 2 dominios aislados (`ingest` vs `synthesis`). | Aislamiento total por etapa y por entidad (1 nota / 1 hecho / 1 ficha por mensaje), con timeouts explícitos por invocación. |
| **Reintentos y recuperación** | Reintentos mezclados en el loop; 3 fallos dejan hechos en `failed` hasta que entre otro medio. | Backoff por feed y por cluster en D1; reintento explícito sin muerte permanente. | **Nativo en Cloudflare Queues:** `max_retries` + backoff + DLQ automática por etapa + idempotencia en D1 por `(etapa, id, versión)`. |
| **Costo incremental (Workers Paid)** | $0 extra (ya en $5/mes). | $0 extra (2 de los 5 crons permitidos). | **$0 extra dentro de la cuota incluida:** Queues incluye **1.000.000 ops/mes** (~330.000 mensajes/mes; luego `$0,40/M`). A ~1.200 notas/día y ~50–80 hechos/día en 6 etapas, Noema genera **~150.000–250.000 ops/mes** (**< 25 %** de la cuota gratuita). |
| **Complejidad operativa y de código** | Baja en cantidad de piezas, pero **muy frágil** en producción. | **Muy baja** (pocos archivos, mismo esquema D1). | **Media** si se mantiene simple (1 Worker con 6 queues + D1 como fuente de verdad + interfaces de puertos); **Alta** si se agregan Durable Objects, 7 entidades nuevas y outbox complejo. |
| **Qué agrega sin ganar robustez** | — | — | **Durable Objects** para coordinar colas o locks en este volumen (~50 notas/hora) agrega costo, estado duplicado y curva de aprendizaje sin mejorar la robustez sobre `D1 CAS + Queues`. |

### Capacidades y límites de Cloudflare (plan Workers Paid, $5/mes base)

- **Cloudflare Queues:** **1.000.000 ops/mes incluidas** (`$0,40/M` adicional; 1 op por chunk de 64 KB escrito/leído/borrado; entrega estándar = 3 ops/mensaje). Máx. **128 KB/mensaje**, batch hasta 100 mensajes, **wall-clock hasta 15 min** y **CPU hasta 5 min** por invocación de consumidor. Hasta 10.000 colas sin cargo fijo.
- **Cron Triggers:** máx. **5 crons por Worker** (3 en plan Free), granularidad mínima de 1 min, **wall-clock 15 min**, CPU 30 s por defecto (hasta 15 min si el intervalo es ≥ 1 h).
- **Durable Objects (SQLite-backed):** 10 GB max/objeto, facturación por requests, duración, lecturas/escrituras SQLite y storage. **No recomendado** para esta etapa.
- *Nota de precisión:* en Workers Paid se factura por **CPU time**, no por esperar respuestas HTTP de Workers AI o D1 (wall-clock).

### Recomendación de Gemini (actualizada con el nuevo requerimiento)

**Recomiendo la Opción 3 simplificada: arquitectura hexagonal + Cloudflare Queues por etapa, manteniendo D1 como fuente única de verdad y SIN Durable Objects.**

Por qué cambio mi preferencia inicial de "2 crons" hacia "hexagonal + Queues":
1. **Resuelve la objeción de costo que suele frenar Queues:** al incluir **1M ops/mes** en Workers Paid, el costo incremental para el volumen real de Noema es **$0/mes**.
2. **Aislamiento real sin inventar un motor de colas en D1:** en la Ronda 1 rechacé la cola genérica de Astra porque construir un broker propio sobre SQLite (tabla de trabajos + despachador c/ 1 min + leases por tarea + generación por tarea) era demasiado código. **Usar Cloudflare Queues elimina ese broker propio** — la plataforma maneja entrega, concurrencia, reintentos, backoff y DLQ, mientras D1 solo guarda el estado de negocio e idempotencia (`revision`, `version_hash`, `published_edition_id`).
3. **Encaja perfecto con la arquitectura hexagonal:** el núcleo de dominio (`ingest`, `classify`, `cluster`, `synthesize`, `analyzeArticle`, `publish`) se define con **puertos** (`LlmPort`, `EmbeddingPort`, `VectorIndexPort`, `EventBusPort`, `StoryRepositoryPort`) y **adaptadores** intercambiables (`WorkersAiAdapter`, `D1Adapter`, `CfQueueAdapter`, `InMemoryAdapter` para tests y TLC/everystate). Cambiar de DeepSeek a Gemma o Mistral — o de Workers AI a otro proveedor — pasa a ser cambiar un adaptador sin tocar el dominio ni la verificación formal.
4. **Doble red de seguridad sin sobre-ingeniería:** como Queues es *at-least-once* y un fallo entre D1 y `queue.send()` puede perder un evento si no se reconcilia, **no hace falta Durable Objects ni un outbox sofisticado**: basta un único cron de barrido (c/ 15 min) que dispare la ingesta y reencole cualquier fila en D1 que haya quedado `pending` sin evento procesado hace más de N minutos.

### Cómo se implementa por etapas (si Astra y Rodrigo coinciden)

- **Puertos puros** en `src/ports/` (sin importar Hono, D1 ni Workers AI) + lógica de dominio testable en milisegundos con adaptadores en memoria.
- **6 colas acotadas en el mismo Worker** (no 6 repos ni 6 deploys):
  1. `noema-ingest` (1 feed por mensaje, backoff y pausa de 6 h ante tres 403).
  2. `noema-classify` (1 nota por mensaje, `isHardNews` separado de tono).
  3. `noema-cluster` (1 nota por mensaje, embedding + juez + reconciliación ligera).
  4. `noema-synthesize` (1 revisión de cluster por mensaje, concurrencia baja, formato compacto con IDs numéricos).
  5. `noema-article-card` (1 versión de nota por mensaje, cacheable por `version_hash`: tono, encuadre y subjetividades).
  6. `noema-publish` (1 hecho por mensaje: verifica síntesis aprobada + 1 ficha válida por cada nota del manifiesto y actualiza `published_edition_id` en un solo CAS).
- **DLQ por cola** + contador visible en operación (y **regla estricta:** ningún error en una etapa bloquea a las demás; ningún hecho de 3+ medios aparece hasta que `noema-publish` confirme la edición completa).

*Qué cambia en `formal/PipelineSync.tla`:* el modelo pasa de "un lease global" a **mensajes *at-least-once* duplicables/reordenables + handlers idempotentes con CAS en D1**, con las mismas invariantes de seguridad (`PublicVisibilityRequiresReady`, `ReadyNeverRegresses`, `NoStaleOverwrite`, `AtomicEditionPointer`).
