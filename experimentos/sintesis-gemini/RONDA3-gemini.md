# Noema · Ronda 3 de cierre (Gemini)

Fecha: 23/12/2026 · Base: [RONDA2-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA2-astra.md), [RONDA2-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA2-gemini.md) y [REQUERIMIENTOS.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REQUERIMIENTOS.md). Solo lectura y debate: sin código, sin commits ni llamadas nuevas a modelos.

## 1. Confirmación de los cuatro puntos

- **Transporte — CONFIRMADO (ACUERDO):** un Worker hexagonal, **6 Cloudflare Queues** (una por etapa, con DLQ), **D1 como fuente de verdad**, **un cron corto c/ 15 min** (ingesta + barrido de huérfanos) y **sin Durable Objects**, en Workers Paid.
- **Hechos partidos — CONFIRMADO (ACUERDO):** barrido automático de pares sospechosos (ej. los dos AySA) + **confirmación humana** antes de fusionar, **sin fusión automática** en v1.
- **Vista de 1–2 medios (`?view=few`) — CONFIRMADO (sujeta a Rodrigo):** ambos aceptamos que la decisión final es de Rodrigo; nunca puede exponer hechos de `>= 3` medios sin edición publicada `ready`. Dejarla deshabilitada de forma reversible o activa solo para `source_count < 3` es un flag de configuración.
- **Fichas por nota — ACEPTADA LA POSICIÓN DE ASTRA (ver punto 2).**

## 2. Posición final sobre las fichas por nota

**Acepto la tarea separada por versión de nota en paralelo con la síntesis** (`noema-article-card`), dejando la llamada conjunta como brazo A/B en la prueba posterior.

Evidencia y razón:
- **Reutilización y desacoplamiento real:** al crecer un hecho de 7 a 8 notas, solo se genera **1 ficha nueva** (`~1,23 s`, `~15,8` neuronas en el piloto de Mistral de Astra), sin reanalizar las 7 previas ni mezclar fallos de una ficha con la síntesis.
- **Arquitectura más simple y uniforme:** elimina lógica especial de «reparación parcial» entre `noema-synthesize` y `noema-article-card`; cada etapa hace una sola cosa y se puede reintentar aislada.
- **Criterio objetivo de reconsideración (acepto el de Astra):** en el brazo A/B del piloto se adopta llamada conjunta *solo* si produce al menos tantas ediciones publicables, sin errores graves ni peor cobertura/atribución, y reduce **≥ 20 %** el costo por edición incluyendo actualizaciones incrementales.

## 3. ACUERDO

**Diseño final acordado (14 puntos):**

1. **Arquitectura hexagonal en 1 Worker:** dominio puro (`src/domain/`), puertos (`src/ports/`: feeds, store/CAS, reloj, eventos, vectores, juez, síntesis, fichas, lectura) y adaptadores intercambiables (RSS, D1, Queues, Workers AI, memoria).
2. **D1 registra qué falta; Queues entrega avisos:** cada transición guarda resultado y sucesores en D1 en el mismo lote atómico y luego publica solo IDs/versión/revisión. Un cron corto c/ 15 min dispara feeds vencidos y recupera pendientes huérfanos; no ejecuta inferencias.
3. **Exclusión e idempotencia por tarea:** reclamo condicionado en D1 por `(etapa, entidad, versión, política)` con propietario, generación y vencimiento. Mensajes duplicados o tardíos son inocuos; DLQ + alerta por cola; tope de 3 inferencias automáticas por tarea/versión.
4. **Etapa 1 · `noema-ingest` (1 feed):** timeout 15 s, máx. 5 MiB, `ETag`/`Last-Modified` (`304` = éxito), limpieza común (sin restos de Analytics), normalización y filtro de ruido. Ante 3 `403` consecutivos del mismo origen (ej. Infobae), pausa 6 h con sonda autorizada.
5. **Etapa 2 · `noema-classify` (1 versión):** separa `isHardNews` de tono con reglas deterministas + clasificador configurable (verificar modelo real en cuenta). Fallo técnico queda pendiente recuperable; las 36 h no borran trabajo sin resolución.
6. **Etapa 3 · `noema-cluster` (1 nota):** BGE-M3 + juez 70B (`modelo-juez.md`), eligiendo el mejor representante por hecho antes de cortar a 5 candidatos. Error técnico nunca crea cluster nuevo. Al tercer medio distinto (`source_count >= 3`), congela `edition_id` y dispara **en paralelo** síntesis y fichas faltantes.
7. **Hechos partidos:** barrido liviano marca pares candidatos (similitud + entidades/fecha/lugar) para **revisión y confirmación humana**; fusión explícita idempotente verificando ambas revisiones.
8. **Etapa 4 · `noema-synthesize` (1 edición):** todas las notas del manifiesto (título, bajada, extracto limpio) con **IDs numéricos cortos** (el servidor recompone URLs y citas), `thinking: false` donde aplique, parser tolerante a un único bloque Markdown, sin veto duro de 12 palabras (solo señal de revisión), timeout 90 s. Exige titular sustentado, ≥ 1 hecho común y respaldo completo de **ambas** fuentes distintas por afirmación (sin segundo LLM árbitro).
9. **Etapa 5 · `noema-article-card` (1 versión):** cacheada por huella de contenido y versión de análisis, en paralelo con síntesis. Tono del narrador, encuadre en 1 oración y 0–3 subjetividades literales con ubicación y voz (separando cita del narrador; prohibido inferir `"omisión de..."`). Distingue «sin marcas detectadas», «texto insuficiente» y «falla técnica».
10. **Etapa 6 · `noema-publish` (1 edición):** comprueba síntesis aprobada + 1 ficha válida por cada versión del manifiesto + alcance consistente (`AR` sintetiza su subconjunto) y actualiza `published_edition_id` en un solo lote CAS.
11. **Lectura pública y UI:** portada y detalle leen **exclusivamente** `published_edition_id` (sin mezclar revisiones). Hechos de 3+ medios sin edición publicada = ocultos en listas y `404` por ID. Arriba síntesis y fuentes, debajo cada nota con medio, hora, link, tono, encuadre y subjetividades (*«Análisis de título y extracto»*), sin puntuar al medio. `?view=few` queda pendiente de Rodrigo (nunca filtra pendientes de 3+).
12. **Verificación formal:** extender `PipelineSync.tla`, `TwoStage.tla` y `ScopeFilter.tla` para mensajes *at-least-once*, `PublicVisibilityRequiresReady`, `ReadyNeverRegresses` (última edición compatible), `AtomicEditionPointer` y `TechnicalErrorDoesNotCreateCluster`, más simulación de fallos (403, 429, 120 s, pérdida de aviso, ráfaga 10×).
13. **Protocolo de prueba de modelos (presupuesto nuevo, antes de elegir redactor):** corpus congelado de **16 hechos (103 notas)**, 1 llamada por par, `temp=0`, 90 s, `thinking: false`, sin `json_schema` ni URLs — **Fase 1 (64 llamadas):** DeepSeek V4.1 Flash, Gemma 4 26B, Mistral Small 3.1 y Llama 3.3 70B (`max_tokens=1024`). **Fase 2 (119 llamadas):** mejor candidato sin errores graves → 103 fichas separadas (`max_tokens=384`) vs. 16 conjuntas (`max_tokens=4096`) + **6 llamadas** de actualización sin la última nota en AySA `aafb829e`, ANSES e Insfrán (total **189 llamadas**). Evaluación anónima a ciegas por Astra y Gemini con desempate de Kai; confirmación final en **100 hechos nuevos reservados** (0 errores graves, ≥ 98 % respaldo doble, ≥ 95 % voces, 0 omisiones inventadas, 95/100 en < 15 min).
14. **Migración y control:** rama nueva + migración aditiva en D1 + prueba en preview. **Producción solo con OK explícito de Rodrigo** y reversión lista a un lector que también oculte pendientes.
