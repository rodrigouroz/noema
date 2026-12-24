# Noema · Auditoría de la síntesis y propuesta de modelos

Fecha: 23/12/2026 · Código de referencia: commit `04c2a51` (PR #6) · Requerimientos: [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md).

Todas las mediciones se hicieron contra la API real de Workers AI (cuenta `8fc393cfb28394d5126b0c756f9af8c4`) con **92 / 300 llamadas** (costo estimado total: **~$0,2346 USD**). Cada llamada quedó registrada en [llamadas.jsonl](file:///home/box/orca/workspaces/noema/sintesis-gemini/medicion-sintesis/llamadas.jsonl) y las respuestas crudas en `medicion-sintesis/raw/`. No se modificó código del producto ni se tocó producción, preview o bases remotas.

---

## Resumen ejecutivo

La síntesis de Noema está fallando por **tres problemas independientes que se amplifican entre sí**:

1. **Bug severo del modelo actual con `response_format: { type: "json_schema" }`.** En los 10 hechos más problemáticos de producción, `@cf/meta/llama-3.3-70b-instruct-fp8-fast` con la configuración actual pasó solo **2/10 al primer intento** (**3/10** con reintento), con mediana de **103,2 s** y 2 timeouts de 120 s. Con `json_schema`, el modelo fp8 colapsa a arrays vacíos (`[]`), repite el placeholder `"..."` del prompt o entra en loops infinitos hasta cortar en `4096` tokens (~115 s). Al quitar `json_schema`, la mediana cayó de **103,2 s a 15,4 s (6,7× más rápido)**, con **0 timeouts y 0 colapsos**.
2. **El rechazo automático por 12 palabras consecutivas (`Verbatim excerpt`) bloquea periodismo objetivo.** De los 4 rechazos por `Verbatim excerpt` medidos con `llama-3.3-70b` en Exp1, **3 eran síntesis objetivas y aceptables** (y el 4.º era borderline: una cláusula contractual). En `deepseek-v4.1-flash-1214`, el mismo filtro rechazó **8/10 hechos** por repetir nombres propios, cargos, cifras, cotizaciones del dólar o citas textuales atribuidas.
3. **La política de cola y presupuesto de cron (`90 s`) asfixia a la síntesis.** Un solo hecho grande (`6692d760`, Insfrán, 13 notas) tardó **106,4 s** en `llama-3.3-70b` incluso cuando la salida fue válida. Además, hoy se publican hechos de 3+ medios en estado `pending`/`failed` (contrario al requerimiento #4 confirmado por Rodrigo).

**Recomendación principal:** **Opción A (mejor equilibrio global):** pasar a **`@cf/deepseek-ai/deepseek-v4.1-flash-1214`** con `chat_template_kwargs: { thinking: false }`, **sin `response_format: json_schema`**, parser JSON tolerante a fences Markdown, **prompt v2 en una sola llamada** que entrega síntesis + `tone` + `framing` + `subjectivities` por nota, y reemplazar el bloqueo duro de 12 palabras por una regla que excluya citas/cifras/nombres o use umbral largo (≥ 25 palabras) / telemetría. Medido en los 3 hechos v2: **10,2–17,4 s**, **3/3 JSON estricto y URLs exactas**, mejor redacción periodística de todos los modelos probados. **Alternativa económica (Opción B):** `@cf/google/gemma-4-26b-a4b-it` con `thinking: false` (**4,5× más barato**, **3/3 JSON estricto en v2**, `26,7–67,6 s`, calidad muy buena y más conservadora en subjetividades).

---

## 1. Auditoría del prompt y de los controles de la síntesis

Archivo principal: [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts) (versión `v1.1.1`, L2).

### Inventario de controles actuales

| Control | Ubicación | Qué exige | Clasificación |
|---|---|---|---|
| Esquema Zod estricto (`z.strictObject`) | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L7-L24) | Campos exactos, `headline` ≤ 180 chars, `text`/`claim` ≤ 320 chars, `source` ≤ 180 chars, `urls.min(2)`, `tone` en 4 valores | **Útil, con ajuste.** Protege la UI y evita campos inventados. Pero el tope rígido de `320` chars provocó rechazo por solo 6 caracteres en `deepseek-v4.1` (`6692d760`). |
| `response_format: { type: "json_schema" }` | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L25-L34) | Guided decoding del JSON en Workers AI | **Dañino en `llama-3.3-70b-fp8-fast`.** Provocó colapsos (`[]`, `", "`), eco de placeholders (`"..."`), loops hasta `4096` tokens y 6,7× más latencia. |
| `JSON.parse` estricto sin limpiar fences | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L75) | Exige JSON puro sin ` ```json ... ``` ` | **Demasiado rígido.** Descarta salidas 100% válidas de `gemma-4-26b-nothink` y `llama-3.3-70b-noschema` que solo envuelven el JSON en bloques Markdown. |
| `Unknown URL` | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L76-L83) | Toda URL citada debe existir en los artículos del hecho | **Protege trazabilidad (MANTENER).** Impide alucinar links. |
| `Insufficient sources` (`>= 2` medios distintos) | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L80-L83) | Cada `sharedFact` debe estar respaldado por al menos 2 `source_id` distintos | **Protege objetividad (MANTENER).** Evita presentar una afirmación de un solo medio como hecho compartido. |
| `Verbatim excerpt` (12 palabras consecutivas) | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L60-L68), [L85-L94](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L85-L94) | Rechaza toda la síntesis si *cualquier* campo repite 12 palabras normalizadas consecutivas de algún extracto | **Dañino / sobre-estricto (CAMBIAR).** Normaliza acentos y puntuación (convierte `"$1.605"` en `"1 605"`), incluye `attributedClaims` (penaliza citas fieles) y `sharedFacts` (penaliza cifras, cargos y nombres oficiales). |
| `Unexpected tone URL` / `Missing tones` | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L95-L98) | Exactamente una entrada de `tones` por cada URL del hecho | **Protege cobertura (MANTENER, con diseño v2).** Garantiza que cada nota linkeada tenga su análisis. |
| Reintento único en línea + backoff | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L120-L135), [run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L19-L21) | 1 reintento inmediato dentro del mismo cron; luego hasta `MAX_SYNTHESIS_ATTEMPTS = 3` con backoff exponencial (`15m`, `30m`) | **Frágil.** Dos llamadas seguidas de 50–115 s consumen todo el `RUN_BUDGET_MS = 90_000`. |
| Ambigüedad de `source` | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L3) | `"Identificá el medio o vocero en source"` | **Defecto del prompt.** Algunos modelos ponen el vocero (`"Luis Caputo"`) y otros el medio (`"TN"`). En v2 conviene separar `who` y `outlet`. |
| `tones` de 4 valores sin definición | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L3), [L21](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L21) | `descriptivo`, `critico`, `favorable`, `alarmista` | **Sub-especificado.** En producción (`prod-clusters-3plus.json`), los 102 `headline_tone` guardados fueron **`descriptivo: 91` (89,2 %), `critico: 9`, `favorable: 2`, `alarmista: 0`**. Además la UI ya contempla `"cita"` ([Detail.tsx](file:///home/box/orca/workspaces/noema/sintesis-gemini/client/Detail.tsx#L103-L109)), que no estaba en el enum del prompt. |
| Placeholder literal `"..."` en el ejemplo | [neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L4) | `{"headline":"...", ... "urls":["https://...","https://..."]}` | **Riesgo comprobado.** `llama-3.3-70b` en `27817b2c a1` devolvió literalmente ese JSON de ejemplo. |

### Controles de ejecución y cola en `src/pipeline/run.ts`

- `PENDING_BUDGET_MS = 60_000`, `REPAIR_BUDGET_MS = 75_000`, `RUN_BUDGET_MS = 90_000` ([run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L16-L18)). La síntesis recién arranca después de feeds, backlog de embeddings, triage+clustering de pendientes y reparación de vectores.
- `admitSynthesis = () => attempted === 0 || admit()` ([run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L223)): permite *una* síntesis aunque el presupuesto ya se haya pasado, y si tarda 60–110 s corta el resto de la cola. Con 28 pendientes y 1 cron cada 15 min, la cola no drena nunca cuando hay fallos o latencias altas.
- `MAX_SYNTHESIS_ATTEMPTS = 3` ([run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L19)): deja hechos en `failed` indefinidamente hasta que entre un medio nuevo (`counts.n > source_count`, [run.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/pipeline/run.ts#L172)).

---

## 2. Auditoría de los rechazos por `Verbatim excerpt`

### Experimento 1: modelo actual (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) en los 10 hechos problemáticos

Hechos seleccionados (los 6 `failed`, los 3 `pending` con rechazos en [rechazos-por-cluster.json](file:///home/box/orca/workspaces/noema/sintesis-gemini/rechazos-por-cluster.json), y 1 `ready` con rechazos previos): `6692d760`, `2754aecc`, `aafb829e`, `f48edad7`, `c26acb22`, `dcf173e8`, `911d6b30`, `27817b2c`, `7c48c59d`, `fd9c5ee4`.

Resultado (16 llamadas = 10 intentos iniciales + 6 reintentos):
- **Válidos al 1.º intento:** **2 / 10** (`2754aecc` en 17,0 s; `6692d760` en **106,4 s**).
- **Válidos al 2.º intento:** **1 / 6** (`aafb829e` a2 en 22,0 s).
- **Total válidos:** **3 / 10 (30 %)**.
- **Desglose de las 13 llamadas fallidas:** `Verbatim excerpt` (4), `Invalid JSON` por loop en `4096` tokens (3), `Missing tones` por colapso a arrays vacíos (2), Timeout 120 s / `Generation failed` (2), `Schema: sharedFacts.0.urls.0` por devolver `"..."` (1), `Unexpected tone URL` (1).

### Revisión manual de cada rechazo por `Verbatim excerpt` en Exp1

En los 4 rechazos por `Verbatim excerpt`, **no hubo ningún otro error** (`schema: []`, `unknown_urls: 0`, `insufficient_sources: 0`, `missing_tones: 0`, `unexpected_tones: 0`).

| Hecho (intento) | Campo vs. medio | Frase de 12+ palabras coincidente | Oración generada completa | Juicio editorial |
|---|---|---|---|---|
| `911d6b30` a2 (YPF RIGI) | `sharedFacts[8]` vs `tn` (14 pal.) | *"el proyecto abarca una superficie de 463 kilometros cuadrados en la provincia"* | "El proyecto abarca una superficie de 463 kilómetros cuadrados en la provincia de Neuquén" | **INJUSTIFICADO.** Dato geográfico puro y neutral; imposible de "parafrasear" sin distorsionarlo. |
| `f48edad7` a2 (Cuba) | `sharedFacts[1]` vs `tn` (12 pal.) + `attributedClaims[0]` vs `tn` (17 pal.) | *"los ejercicios de entrenamiento incluyen interdiccion maritima recuperacion de personal y evacuacion"* / *"que algo muy espectacular y positivo ocurriria en cuba en los proximos"* | "Los ejercicios de entrenamiento incluyen interdicción marítima, recuperación de personal y evacuación de heridos" / "El presidente estadounidense, Donald Trump, declaró que algo muy espectacular y positivo ocurriría en Cuba en los próximos dos años, o quizá antes" | **INJUSTIFICADO.** La primera es una lista técnica de maniobras militares; la segunda es una **declaración atribuida a Trump**. Rechazarla castiga la fidelidad periodística. |
| `fd9c5ee4` a1 (Presupuesto 2027) | `sharedFacts[8,10]` y `attributedClaims[5]` vs `tn` (14 pal.) | *"aprobo el presupuesto 2027 que incluye los cambios en los fondos para"* | "El gobierno aprobó el Presupuesto 2027, que incluye los cambios en los fondos para las universidades, con 144 votos a favor y 85 abstenciones" | **INJUSTIFICADO.** Síntesis factual correcta (salvo imprecisión menor de decir "El gobierno" en vez de "Diputados", que no la causó la copia). |
| `aafb829e` a1 (AySA) | `sharedFacts[6]` vs `na` (25 pal.) + 4 spans de 12–14 pal. | *"gestion a traves de ciclos de cinco anos con planes de accion que deberan contemplar metas de inversion mantenimiento mejora y expansion de los servicios"* | "El contrato de concesión establece una gestión a través de ciclos de cinco años con planes de acción que deberán contemplar metas de inversión, mantenimiento, mejora y expansión de los servicios" | **BORDERLINE / copia real de cláusula contractual.** Es 100 % objetiva y factual, pero sí copia una oración de 25 palabras de un cable de Noticias Argentinas. |

**Conteo en Exp1 (`llama-3.3-70b`):** **3 de 4 (75 %)** rechazos por `Verbatim excerpt` eran **claramente injustificados** (y 4 de 4 eran factuales y objetivos).

### Evidencia adicional irrefutable en `deepseek-v4.1-nothink`

En Exp2, `deepseek-v4.1-nothink` recibió **8/10 rechazos por `Verbatim excerpt`**. Revisando las frases exactas que dispararon el rechazo:
- `7c48c59d` (dólar hoy): `"a 1 605 para la compra y 1 655 para la venta"` (cotización oficial).
- `dcf173e8` (dólar martes): `"y se ofrecio a 1690 para la compra y 1710 para la"` (cotización blue).
- `c26acb22` (bono ANSES): `"firmado por el presidente javier milei el jefe de gabinete diego santilli"` (lista de firmantes del decreto) y `"el beneficio tambien incluye a los beneficiarios de la puam y a"` (alcance legal).
- `911d6b30` (YPF RIGI): `"rigi para desarrollar las areas la escalonada y rincon la ceniza en"` (nombres propios de áreas petroleras) y `"la produccion de petroleo alcanzaria una meseta estimada de 110 000 barriles"` (estimación técnica).
- `aafb829e` (AySA): `"mas de 10 millones de usuarios en el area metropolitana de buenos"` (dato demográfico).

**Conclusión:** El filtro de 12 palabras consecutivas **no mide objetividad**: mide coincidencia léxica y **penaliza sistemáticamente a los modelos más fieles y precisos**.

---

## 3. Comparación de modelos para la síntesis

### Disponibilidad en la cuenta de Workers AI

La API `models/search?task=Text%20Generation` devolvió **27 modelos** en la cuenta. Nota importante: **`@cf/meta/llama-3.1-8b-instruct` (mencionado como ejemplo en el brief) no figura entre los 27 modelos disponibles** para esta cuenta.

### Piloto de compatibilidad en `aafb829e` (AySA, 4 notas)

Se probaron los 9 modelos alternativos con `response_format: json_schema` y `max_tokens: 4096`:
- **Pasó directo:** `gpt-oss-120b` (`26,6 s`, `maxRun=7`).
- **Sin razonamiento extra (JSON limpio):** `mistral-small-3.1` (`24,5 s`), `granite-4.0-micro` (`36,8 s`, pero clasificó mal un titular crítico de Página/12 como `descriptivo` → descartado por calidad).
- **Agotaron los `4096` tokens en razonamiento interno (`finish=length`, `reasoning_len=11.875–18.495`):** `gpt-oss-20b` (incluso con `reasoning: { effort: "low" }`), `gemma-4-26b`, `glm-4.7-flash`, `deepseek-v4.1-flash`, `qwen3.8-27b`.
- **Timeout total:** `llama-4-scout-17b-16e-instruct` (120 s con `json_schema`, y **90 s también sin `json_schema`** → descartado).

Al desactivar el pensamiento (`chat_template_kwargs: { thinking: false, enable_thinking: false }`), **`deepseek-v4.1-flash-1214`, `gemma-4-26b-a4b-it`, `glm-4.7-flash` y `qwen3.8-27b`** pasaron a `reasoning_len = 0` y latencias de **9–52 s**.

### Comparación completa sobre los 10 hechos (Experimento 2, 1.º intento)

Precios tomados de la respuesta de `models/search` de Workers AI (USD por 1M tokens). Conversión aproximada a neuronas según referencia de Cloudflare (`$0,011 / 1.000 neuronas`).

| Modelo / Config | Válido estricto | Válido sin fences* | Válido sin `Verbatim` | Schema OK | Latencia med. / max (s) | Tokens prom. (in / out) | USD / hecho | Neuronas / hecho |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`llama-3.3-70b` (prod, `json_schema`)** | 2/10 | 2/10 | 4/10 | 6/10 | **103,2 / 120,0** | 2.071 / 1.335** | $0,00361 | 328,6 |
| `llama-3.3-70b` (sin `json_schema`) | 0/10 | 2/10 | 7/10 | 7/10 | **15,4 / 37,7** | 2.665 / 1.089 | $0,00323 | 294,0 |
| **`deepseek-v4.1-flash-1214` (`thinking: false`)** | 0/10† | 0/10† | **7/10** | **9/10** | **12,3 / 16,9** | 2.638 / 2.025 | $0,00322 | 292,8 |
| **`gemma-4-26b-a4b-it` (`thinking: false`)** | 0/10‡ | **6/10** | **8/10** | **10/10** | **34,6 / 54,0** | 2.577 / 1.657 | **$0,00075** | **68,6** |
| **`gpt-oss-120b` (`json_schema`)** | **7/10** | **7/10** | **8/10** | **9/10** | 53,5 / 89,4 | 2.404 / 2.750 | $0,00290 | 264,0 |
| `mistral-small-3.1-24b` (`json_schema`) | 1/10 | 1/10 | **8/10** | **9/10** | 33,7 / 66,7 | 2.587 / 2.085 | $0,00207 | 187,7 |
| `glm-4.7-flash` (`thinking: false`) | 0/10 | 0/10 | 2/10 | 3/10 | 30,8 / 62,9 | 2.521 / 1.920 | $0,00092 | 83,7 |

_\* Aceptando JSON dentro de marcas ` ```json ... ``` `. \*\* Promedio sobre las 8 llamadas sin timeout. † 8/10 fallaron solo por `Verbatim excerpt`. ‡ Las 10/10 devolvieron JSON válido dentro de marcas Markdown._

### Evaluación cualitativa (calidad periodística y fidelidad)

Revisando los hechos `aafb829e` (AySA, 4 notas) y `6692d760` (Insfrán, 13 notas):
- **`deepseek-v4.1-flash-1214` (mejor redacción):** prosa neutral y precisa en español argentino, conserva datos duros (`US$340,2 millones`, `Rowing`/`Transclor`, los tres jueces `Rosatti`/`Rosenkrantz`/`Lorenzetti`, el procurador `Eduardo Casal`, el antecedente de diciembre 2024 y las reacciones de gobernadores y oposición). En `aafb829e` detectó `2 descriptivo / 2 critico`. Única observación: tiende a superar los 320 chars en algún hecho si no se le pide concisión.
- **`gemma-4-26b-a4b-it` (mejor relación calidad/precio):** excelente síntesis concisa en pirámide invertida, 100 % schema válido, la menor repetición textual de todos (`maxRun=7` en Insfrán), buena clasificación de tonos (`5 descriptivo / 5 critico / 1 favorable / 2 alarmista` en Insfrán). **4,5–4,8× más barato** que DeepSeek y Llama 3.3.
- **`gpt-oss-120b` (mejor adherencia estricta a `json_schema`):** redacción limpia, comillas bien usadas en citas atribuidas (`“condiciona el escenario electoral de 2027”`, `“peligroso precedente”`). Detalles menores: usa espacios finos `\u202f` en cifras, titulares largos con punto y coma, y es más lento (`53,5 s` med.).
- **`mistral-small-3.1-24b`:** sólida, pero en Insfrán dejó una cita de `Gildo Insfrán` sin comillas ni verbo introductorio (`"El voto es soberano y el pueblo formoseño es dueño de su propio destino"`), lo que puede confundirse con voz propia de Noema.
- **`glm-4.7-flash`:** descartado (`schema_ok = 3/10`, copió hasta 33 palabras seguidas).

### Causa raíz de los demás motivos de rechazo en producción

Cruzando [rechazos-por-cluster.json](file:///home/box/orca/workspaces/noema/sintesis-gemini/rechazos-por-cluster.json) con las salidas crudas medidas:

| Motivo en logs de prod | Causa real observada |
|---|---|
| `Generation failed` | Timeout de fetch/Workers AI (medimos 2 timeouts de 120 s en `llama-3.3-70b` con `json_schema`) o errores de proveedor ocultos por `synthesisReason()` ([neutral-synthesis.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/src/prompts/neutral-synthesis.ts#L57)). |
| `Invalid JSON` | En `llama-3.3-70b` con `json_schema`: **loop infinito** hasta truncar en `max_tokens: 4096` (~115 s). En modelos sin `json_schema` (`gemma-4`, `llama-3.3-noschema`): JSON válido envuelto en marcas ` ```json `. |
| `Missing tones` | En `llama-3.3-70b` con `json_schema`: **colapso de generación** (`{"headline":", ","sharedFacts":[],"attributedClaims":[],"tones":[]}` en 1,2 s). |
| `Unexpected tone URL` / `Unknown URL` | Alucinación o leve modificación de una URL larga en hechos de 7–13 notas (`fd9c5ee4 a2`). |
| `Insufficient sources` | El modelo puso 2 URLs del mismo `source_id` (ej. dos notas de `tn` o `clarin` en el mismo hecho) en hechos con varias notas del mismo medio (`7c48c59d`, dólar). |

### Referencia de proveedores externos (precios públicos, solo referencia — no probados)

Según precios públicos de API (diciembre 2026, USD por 1M tokens), tomando un hecho promedio de ~2.600 tokens de entrada y ~2.000 de salida:

| Proveedor / Modelo | Entrada / Salida (USD/M) | USD est. / hecho | Frente a Workers AI |
|---|---:|---:|---|
| Workers AI · `gemma-4-26b-a4b-it` (medido) | $0,10 / $0,30 | **$0,00075** | Base (más barato y sin salir de CF) |
| Google · `Gemini 2.5 Flash-Lite` (supuesto) | $0,07–0,10 / $0,30–0,40 | ~$0,0008–0,0011 | Similar a Gemma 4 |
| OpenAI · `GPT-4o mini` (supuesto) | $0,15 / $0,60 | ~$0,0016 | ~2× Gemma 4, clave API extra |
| Anthropic · `Claude Haiku 5.5` (supuesto) | $0,10 / $0,50 | ~$0,0013 | ~1,7× Gemma 4, clave API extra |
| Workers AI · `deepseek-v4.1-flash-1214` (medido) | $0,30 / $1,20 | **$0,00322** | 4,3× Gemma 4, **12 s** sin salir de CF |
| Google · `Gemini 2.5 Flash` (supuesto) | $0,30 / $2,50 | ~$0,0058 | ~1,8× DeepSeek Workers AI |

No hace falta sumar un proveedor pago nuevo hoy: **`deepseek-v4.1-flash-1214`** y **`gemma-4-26b-a4b-it`** ya corren dentro de Workers AI con el binding `env.AI` existente.

---

## 4. Metadata por nota (tono, encuadre, subjetividades)

Según [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md) (#2 y #3), debajo de la síntesis de cada hecho se muestra cada nota linkeada con su medio, **tono** (cómo está escrita), **encuadre** (qué enfoque le da al hecho) y **subjetividades** (sin puntuar ni clasificar políticamente al medio).

### ¿Misma llamada o llamada aparte?

**Recomendación: misma llamada (prompt v2).**
- Evita reenviar todo el texto de los artículos dos veces (ahorra ~2.600 tokens de entrada por hecho y evita duplicar latencia).
- Permite que el modelo compare **simultáneamente** qué omite o destaca una nota respecto de las otras del mismo hecho (imposible en una llamada aislada por nota).
- **Medido en el Experimento 3** ([exp3-metadata.mjs](file:///home/box/orca/workspaces/noema/sintesis-gemini/medicion-sintesis/exp3-metadata.mjs)): **6/6 (100 %)** devolvieron **JSON estricto** y **`articles_exact = true`** (exactamente las mismas URLs de entrada) al primer intento, sin `response_format: json_schema`:

| Modelo (prompt v2) | `aafb829e` (4 notas) | `c26acb22` (7 notas) | `6692d760` (13 notas) | Promedio / hecho |
|---|---|---|---|---:|
| **`deepseek-v4.1-v2`** | **10,2 s** · $0,00269 | **13,9 s** · $0,00402 | **17,4 s** · $0,00500 | **13,8 s · $0,00390** |
| **`gemma-4-26b-v2`** | 26,7 s · **$0,00060** | 36,3 s · **$0,00084** | 67,6 s · **$0,00116** | **43,5 s · $0,00087** |

### Ejemplo real medido en AySA (`aafb829e`)

- **`deepseek-v4.1-v2`** (10,2 s, $0,00269):
  - **Cronista** (`descriptivo`): *Detalla el plan de inversión, los montos y la nueva conducción de AySA tras el traspaso al sector privado.* · Subjetividades: `["Énfasis en el ingreso de dólares al Tesoro mediante la frase \"Caputo sumó dólares\"", "Omisión de críticas o antecedentes del proceso de privatización"]`
  - **La Nación** (`critico`): *Pone el acento en los subsidios estatales acumulados durante dos décadas y en los antecedentes de los nuevos directivos.* · Subjetividades: `["Cifra destacada en el titular: \"US$13.400 millones de subsidios\"", "Frase valorativa: \"El anuncio suena a gesto, pero es casi lo mismo que ya le exigían los pliegos\"", "Omisión de la versión oficial sobre los motivos de la privatización"]`
  - **Noticias Argentinas** (`descriptivo`): *Informa sobre la asunción de CAPSA, sus autoridades y los términos del contrato de concesión.* · Subjetividades: `[]`
  - **Página/12** (`critico`): *Enmarca el traspaso como una venta por debajo del costo del fallo del Ciadi de 2015 y cuestiona el precio.* · Subjetividades: `["Titular con carga valorativa: \"El regreso del negocio privado\"", "Frase valorativa: \"La cifra resulta llamativa\"", "Comparación con el fallo del Ciadi para cuestionar el monto"]`
- **`gemma-4-26b-v2`** (26,7 s, $0,00060):
  - **Cronista** (`descriptivo`): *Detalla los términos de la licitación, el monto de la venta y el plan de inversión previsto.* · `[]`
  - **La Nación** (`descriptivo`): *Contextualiza el traspaso mencionando el historial de subsidios estatales y los perfiles profesionales de los nuevos directivos.* · `["Bajó así la persiana", "El anuncio suena a gesto"]`
  - **Noticias Argentinas** (`cita`): *Se enfoca en los objetivos operativos y la estructura de la nueva gestión.* · `[]`
  - **Página/12** (`critico`): *Compara el precio de venta con el monto de un fallo judicial previo del Ciadi.* · `["El regreso del negocio privado", "remató el 90 por ciento", "La cifra resulta llamativa"]`

**Precaución de diseño para v2:** Los extractos RSS vienen truncados a 1.500 caracteres. `deepseek-v4.1-v2` a veces marca `"Omisión de..."`, lo que podría ser falso si el dato sí está más abajo en la nota completa. En el prompt final de v2 conviene pedir que `subjectivities` cite **solo rasgos observables en el titular o extracto provisto** (frases literales, adjetivos valorativos, énfasis o metáforas), evitando inferir omisiones sobre el resto de la nota.

---

## 5. Propuestas concretas ordenadas y costo diario

**Supuesto de volumen diario:** En el snapshot de producción de hoy hay 54 hechos de 3+ medios en ~24 h. Considerando re-síntesis cuando entran +2 medios nuevos (`RESYNTH_SOURCE_DELTA = 2`) y algún reintento aislado, estimamos **~70–100 llamadas de síntesis/día** (costo base calculado para **80 llamadas/día**, solo síntesis; no incluye embeddings ni juez de agrupado).

| Opción | Modelo y cambios | Calidad / Velocidad | Costo est. / día (80 llamadas) | Costo est. / mes |
|---|---|---|---:|---:|
| **1. Recomendada (A)** | **`deepseek-v4.1-flash-1214`** (`thinking: false`, sin `json_schema`), prompt **v2** (síntesis + tono + encuadre + subjetividades), parser JSON tolerante a fences, reemplazar bloqueo de 12 palabras por telemetría / umbral ≥ 25 palabras excluyendo citas | **Mejor redacción + más rápido** (`10–17 s`, 100 % estricto en v2) | **$0,31 USD/día** *(~28.400 neuronas)* | **~$9,40 USD/mes** |
| **2. Ultra-económica (B)** | **`gemma-4-26b-a4b-it`** (`thinking: false`, sin `json_schema`), mismos cambios de prompt v2 y parser | Muy buena, concisa y conservadora (`27–68 s`, 100 % estricto en v2) | **$0,07 USD/día** *(~6.300 neuronas)* | **~$2,10 USD/mes** |
| **3. Híbrida (C)** | **`gemma-4-26b-a4b-it`** como primario + fallback a **`deepseek-v4.1-flash-1214`** si falla validación o el hecho supera 8 notas | Rápido en hechos grandes + bajo costo en los chicos | **~$0,12 USD/día** *(~10.900 neuronas)* | **~$3,60 USD/mes** |
| **4. Conservadora** | Mantener `llama-3.3-70b-fp8-fast` quitando `json_schema` + parser tolerante + quitar bloqueo de 12 palabras | Sigue siendo más caro y de peor calidad que DeepSeek/Gemma 4 | **~$0,26 USD/día** | **~$7,80 USD/mes** |

### Qué probar antes de decidir (en rama + preview)

1. Correr **`deepseek-v4.1-v2`** y **`gemma-4-26b-v2`** sobre los **54 hechos reales** de `prod-clusters-3plus.json` (solo 108 llamadas) con el ajuste de no reportar "omisiones" en `subjectivities` y con el parser tolerante a fences.
2. Verificar manualmente 10 hechos completos (incluyendo un `dólar`, un `judicial`, un `económico` y uno de `10+ medios`) comparando fidelidad de cifras, atribución correcta (`who` vs `outlet`) y precisión de `subjectivities`.
3. Confirmar en preview que las cuotas diarias de neuronas de Cloudflare (y el tiempo de CPU/wall-clock del worker) soportan la opción elegida.

---

## 6. Qué cambiar en las verificaciones formales y tests

- **`formal/PipelineSync.tla`:** **No modela el contenido de la síntesis** (ni `Verbatim excerpt`, ni `tones`, ni el prompt); modela el lease distribuido, el CAS de `revision`, `MaxAttempts`, `ResynthDelta`, `ResynthCooldown` y backoff. Si se adopta el rediseño de [DISENO-pipeline.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/DISENO-pipeline.md) (cola dedicada de síntesis, visibilidad solo cuando `status = 'ready'`, y manejo de `failed` con reintento automático o enfriamiento), **sí hay que actualizar** los predicados de elegibilidad, visibilidad pública y reintentos en `PipelineSync.tla` (detallado en [DISENO-pipeline.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/DISENO-pipeline.md)).
- **`tests/core.test.ts`:**
  - Actualizar el test `"retries generation errors and rejects normalized copies in facts and claims"` ([core.test.ts](file:///home/box/orca/workspaces/noema/sintesis-gemini/tests/core.test.ts#L194-L216)) si se elimina o relaja la regla de 12 palabras (pasar a testear: citas/cifras/nombres permitidos, copia larga de ≥ 25 palabras o solo telemetría, y stripping de fences Markdown).
  - Actualizar los tests de esquema Zod para `v2` (`who`, `outlet`, `framing`, `subjectivities`, `tone` incluyendo `"cita"`).
  - Agregar tests para **visibilidad pública** (un hecho con `source_count >= 3` y `status != 'ready'` **no aparece** en `/api/stories` ni `/api/stories/:id`).
