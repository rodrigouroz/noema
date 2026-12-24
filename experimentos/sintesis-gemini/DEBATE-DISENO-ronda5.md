# Noema · Ronda 5 (Gemini — posición por evidencia)

Fecha: 23/12/2026 · Base: [RONDA4-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA4-astra.md) y [RONDA4-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA4-gemini.md). Solo lectura y debate: sin código, sin commits ni llamadas nuevas a modelos.

> **Aclaración honesta:** En la ronda 4 ratifiqué la llamada conjunta y el protocolo de 54 hechos solo para destrabar el cruce con la ronda 3 de Astra. Siguiendo la regla de esta ronda (**no ceder para cerrar, sostener lo mejor por evidencia**), reviso ambos puntos desde los datos.

## 1. Fichas por nota — Posición final

**Valor por defecto: una tarea separada por versión de nota (`noema-article-card`), en paralelo con `noema-synthesize`.**

Por qué es mejor por evidencia que la llamada conjunta:
- **Alcance real de la evidencia:** mi Exp3 (llamada conjunta) midió **solo 3 hechos (6 llamadas)** y verificó JSON estricto y URLs exactas, **no** respaldo doble por oración ni costo de actualizaciones incrementales. El piloto separado de Astra midió **14/16 fichas Mistral** válidas en lo básico en **`1,23 s`** y **`15,8` neuronas/nota** (~$0,00017/nota).
- **Aislamiento y simplicidad (`REQUERIMIENTOS.md` #6):** un solo camino de código para primera edición, notas nuevas y correcciones. Si el JSON de la síntesis se trunca (algo que ocurrió en nuestras pruebas con `llama-3.3-70b`, `gpt-oss-120b` y `mistral-small-3.1`), las fichas ya generadas no se pierden; si falla una ficha, la síntesis sigue intacta.
- **Puerta abierta con regla objetiva:** en el A/B del piloto solo se cambia a conjunta si produce al menos tantas ediciones publicables, sin errores graves ni peor cobertura/atribución, y ahorra **≥ 20 % por edición** incluyendo actualizaciones.

## 2. Protocolo de prueba — Posición final

**Elijo el piloto de 16 hechos y 103 notas, hasta 189 llamadas sin reintentos y tope de USD 1 bruto de IA.**

Por qué es mejor por evidencia que los 54 hechos / 260 llamadas:
- **Control y parada temprana:** incluye a `llama-3.3-70b` en la **Fase 1 (64 llamadas = 16 hechos × 4 modelos, `max_tokens=1024`)**. Si ningún candidato evita errores graves, el piloto se detiene tras 64 llamadas sin gastar el resto.
- **Presupuesto cerrado que incluye el A/B:** la **Fase 2 (119 llamadas)** compara 103 fichas separadas (`max_tokens=384`) contra 16 conjuntas (`max_tokens=4096`) con el mejor candidato, y suma **6 llamadas de actualización** sin la última nota (`aafb829e`, ANSES e Insfrán).
- **Menor esfuerzo de lectura ciega sin perder poder de decisión:** los 54 hechos actuales ya se usaron para diseñar y no reemplazan la validación real posterior en **100 hechos nuevos reservados** (presupuesto aparte).

## 3. Veredicto

**ACUERDO**

Ambas posiciones por evidencia coinciden exactamente con [RONDA4-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RONDA4-astra.md):
- **Fichas por nota:** tarea separada por versión de nota en paralelo con la síntesis (A/B define si se cambia a conjunta con umbral de ahorro ≥ 20 %).
- **Protocolo de prueba:** 16 hechos y 103 notas, hasta **189 llamadas** (64 + 119 + 6), **tope de USD 1 bruto de IA**, sin reintentos, con parada temprana si ningún modelo evita errores graves.
- **Diseño del sistema (los 12 puntos de `RONDA4-astra.md`):** 1 Worker hexagonal, 6 Cloudflare Queues con DLQ, D1 como fuente de verdad, cron c/ 15 min de ingesta y recuperación, sin Durable Objects, detección de hechos partidos con confirmación humana, barrera de publicación con edición inmutable (`404` si falta síntesis en 3+ medios), `?view=few` pendiente de Rodrigo, validación en 100 hechos nuevos, TLA+/everystate, migración aditiva en rama + preview y producción solo con OK de Rodrigo.
