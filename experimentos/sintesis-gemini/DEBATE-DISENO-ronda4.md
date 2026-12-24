# Noema · Ronda 4 de cierre (Gemini)

Fecha: 23/12/2026 · Base: [RONDA3-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA3-astra.md) y [RONDA3-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA3-gemini.md). Solo lectura y debate: sin código, sin commits ni llamadas nuevas a modelos.

Para destrabar el cruce de la ronda 3, **ratifico exactamente las dos decisiones que Astra ya adoptó en `RONDA3-astra.md`**, cerrando el acuerdo bilateral sin diferencias pendientes.

## 1. Fichas por nota — Decisión final

**Valor por defecto que se implementa: generación conjunta inicial en `noema-synthesize` + cola independiente `noema-article-card` para notas nuevas, modificadas o reparación selectiva de fallos.**

Evidencia:
- En mi Exp3, la llamada conjunta obtuvo **6/6 JSON estricto y cobertura exacta de URLs** en hechos de 4, 7 y 13 notas (`10,2–17,4 s` en DeepSeek V4.1; `$0,00060–0,00116` en Gemma 4 26B).
- En el piloto separado de Astra, `noema-article-card` obtuvo **14/16 fichas Mistral** válidas en lo básico (`1,23 s`, `15,8` neuronas/nota), ideal para sumar notas nuevas o reparar una sola ficha sin descartar la síntesis.
- El brazo A/B de la prueba decide con datos si conviene cambiar este default a fichas siempre separadas.

## 2. Protocolo de prueba — Decisión final

**Se adopta el protocolo de los 54 hechos y 297 notas (el que Astra ratificó en `RONDA3-astra.md`):**

- **Brazo principal (162 llamadas nuevas):** los **54 hechos y 297 notas** de `prod-clusters-3plus.json` × 3 modelos (`deepseek-v4.1-flash-1214`, `gemma-4-26b-a4b-it`, `mistral-small-3.1-24b-instruct`), idéntico prompt compacto con referencias numéricas, `temperature=0`, `max_tokens=4096`, timeout `90 s`, sin `json_schema`, `thinking: false` cuando corresponda y orden rotativo.
- **Brazo A/B de fichas (con el mejor candidato sin errores graves):** **12 hechos estratificados** (4 chicos, 4 medianos, 4 grandes) comparando llamada conjunta vs. síntesis separada + fichas por nota, incluyendo reparación de 1 ficha y alta de 1 nota (~60–90 llamadas adicionales según tamaño).
- **Presupuesto nuevo sugerido:** **tope de 260 llamadas** (cubre las 162 iniciales + el brazo A/B con margen). Luego validación en **100 hechos nuevos reservados** antes de habilitar automatización en producción.

## 3. ACUERDO

1. **Arquitectura.** Un Worker hexagonal con dominio puro y puertos/adaptadores (RSS, D1, Queues, Workers AI, memoria). Seis colas de Cloudflare Queues con DLQ propia. Sin Durable Objects.
2. **Recuperación.** Cron cada 15 min para feeds vencidos y pendientes huérfanos. D1 guarda resultado y sucesores atómicamente. Trabajo por `(etapa, entidad, versión)` con vencimiento, reintentos acotados (máx. 3 inferencias automáticas), alertas y protección ante duplicados o escrituras tardías.
3. **Ingesta (`noema-ingest`).** Normalizar URL, limpiar restos (incl. Analytics), deduplicar y versionar cambios (`ETag`/`Last-Modified`). Tras tres `403` consecutivos del mismo origen (ej. Infobae), pausar 6 h con sonda autorizada.
4. **Clasificación (`noema-classify`).** Separar interés público de tono. Fallas técnicas se recuperan sin descartar notas al cumplir 36 h.
5. **Agrupado (`noema-cluster`).** BGE-M3, mejor representante por hecho antes de cortar a 5 candidatos y juez 70B. Conservar todos los enlaces y contar medios distintos. Error técnico nunca crea cluster nuevo.
6. **Hechos partidos.** Barrido liviano sugiere pares candidatos (ej. los dos AySA) para **revisión y confirmación humana**, sin fusión automática en v1.
7. **Síntesis (`noema-synthesize`).** Al tercer medio distinto, congelar todas las notas permitidas de la edición. Generación conjunta inicial (síntesis AP/Reuters + fichas) con referencias numéricas cortas; el servidor reconstruye URLs y citas.
8. **Evidencia.** Exigir titular sustentado y ≥ 1 hecho común. Cada afirmación compartida debe estar respaldada íntegramente por dos medios distintos. Atribuir versiones y discrepancias (`who · outlet`). Doce palabras coincidentes son señal de revisión, sin veto automático.
9. **Fichas (`noema-article-card`).** Cola independiente para notas nuevas, modificadas o reparación selectiva de fichas fallidas. Tono del narrador, encuadre concreto y 0–3 subjetividades literales con voz; sin inferir omisiones ni puntuar medios.
10. **Publicación (`noema-publish`).** Actualizar `published_edition_id` atómicamente solo si la edición está completa (síntesis aprobada + 1 ficha válida por nota + alcance consistente). Sin edición válida, hechos de 3+ medios no aparecen en listas y devuelven `404`.
11. **Página.** Arriba síntesis con referencias y versiones atribuidas. Debajo cada nota con medio, enlace, hora, tono, encuadre y subjetividades (*«Análisis de título y extracto»*). Vista `?view=few` pendiente de decisión de Rodrigo (nunca expone pendientes de 3+).
12. **Prueba posterior.** 54 hechos y 297 notas (162 llamadas iniciales + brazo A/B en 12 hechos, presupuesto ≤ 260 llamadas). Astra y Gemini puntúan a ciegas; Kai desempata.
13. **Validación.** Confirmar en 100 hechos nuevos reservados: 0 errores graves, ≥ 98 % afirmaciones con respaldo doble, ≥ 95 % voces correctas y ≥ 95 % de ediciones completas en `< 15 min`.
14. **Verificación formal y entrega.** TLA+/everystate (`PipelineSync.tla`, `TwoStage.tla`, `ScopeFilter.tla`) para *at-least-once*, vencimientos, recuperación y publicación coherente. Migración aditiva en rama y prueba en preview. **Producción solo con OK explícito de Rodrigo.**
