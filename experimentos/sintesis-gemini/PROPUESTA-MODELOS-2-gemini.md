# Noema · Diagnóstico y propuesta de modelos (v2 — Gemini)

Fecha: 23/12/2026 · Base: [PEDIDO-MODELOS-2.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PEDIDO-MODELOS-2.md), [REVISION-CIEGA-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REVISION-CIEGA-gemini.md), [RESULTADO-fase1.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RESULTADO-fase1.md) y [clave-ciego.json](file:///home/box/orca/workspaces/noema/sintesis-gemini/clave-ciego.json). Solo diseño: sin llamadas nuevas a modelos, sin código del producto ni commits.

> **Sí hay una dirección clara en los datos.** Las dos revisiones independientes (la ciega de Gemini y la preliminar de Astra) coinciden en **el mismo corte entre modelos**: **DeepSeek V4.1 Flash** y **Gemma 4 26B** tuvieron **4× a 7× menos errores graves** que Llama 3.3 70B y Mistral Small 3.1. Lo que frenó a la fase 1 fue sobre todo el **contrato de citas y atribución**, no la falta de modelos capaces.

---

## 1. Diagnóstico: ¿de dónde vienen las fallas?

### Cruce de las dos revisiones (16 hechos por modelo)

| Modelo | Graves (Gemini ciego) | Graves (Astra prelim.) | S / total (Gemini) | JSON directo /16 | p50 (s) | USD / 16 hechos |
|---|---:|---:|---:|---:|---:|---:|
| **DeepSeek V4.1 Flash 1214** | **1/16** (`dcf173e8`) | **1/16** (`dcf173e8`) | 5/40 (12,5 %) | **16/16** | **2,48 s** | $0,0160 |
| **Gemma 4 26B A4B IT** | **1/16** (`6692d760`) | **2/16** (`6692d760`, `ecabf4c2`) | 11/38 (28,9 %) | 0/16 | 9,32 s | **$0,0049** |
| Llama 3.3 70B FP8 Fast | 4/16 | 7/16 | 17/47 (36,2 %) | 0/16 | 5,93 s | $0,0229 |
| Mistral Small 3.1 24B | 5/16 | 7/16 | 10/48 (20,8 %) | 0/16 | 7,62 s | $0,0146 |

*(Todos los datos técnicos y de costo son medidos en `RESULTADO-fase1.md` — USD 0,0585 totales de USD 1. El cruce con `clave-ciego.json` muestra la misma brecha en ambas lecturas.)*

### Qué muestra la evidencia vs. qué es supuesto

- **Causa principal de las `P` (110/173 en Astra) — Contrato de citas y prompt (evidencia):**
  - El prompt permitió oraciones compuestas largas, pero el formato obligó a señalar **1 solo fragmento por nota**. DeepSeek tuvo `5/40` `S` pero **solo 1 error grave**: juntaba datos verdaderos de dos fragmentos de la misma nota (ej. `1:3 + 1:4`) citando solo uno.
- **Causa principal de los errores graves (9 de 11 en Gemini ciego) — Falta de reglas en `versiones` y validación (evidencia):**
  - Narración del periodista atribuida a protagonistas (`"Gildo Insfrán"`, `"Empresarios"`, `"Familia de Maradona"`, `"Fuente de la empresa"`).
  - Un **validador de cifras en ambos medios** habría atrapado el único error grave de DeepSeek (`dcf173e8`: blue `$1705` de La Nación mezclado con brecha `3,32 %` de Cronista) y el de Gemma sobre deuda (`ecabf4c2`: `4500M` en `2:5`).
  - **Validación estructural básica** habría bloqueado las repeticiones del mismo `source_id` (`cronista`, `tiempoar`, `tn`, `lpo`, `c5n`) y las 3 salidas que omitieron la clave `fragmento`.
- **Causa de los graves restantes — Calidad del modelo (evidencia):**
  - Llama 3.3 70B (`4–7/16` graves) y Mistral Small 3.1 (`5–7/16` graves) fallan más en atribución, fechas (mezclar cierre de ayer con hoy) y desacuerdos (`El Niño`). **Descartar ambos como redactores principales.**
- **Supuesto (no demostrado aún):** si un modelo más grande (`glm-5.3` o `gpt-oss-120b`) elimina el último `1/16` grave *sin* arreglar el contrato. Lo más probable es que **no** baje a `0` graves mientras el contrato no exija `fragmentos[]` y `tipo: "cita"|"nota"`.

---

## 2. Configuraciones candidatas concretas

Todas comparten el mismo **Contrato v2** (en lugar de seguir cambiando solo el modelo):
- **Oraciones atómicas cortas:** 1 hecho por oración (en lugar de 3 datos en una sola frase).
- **Citas por lista de fragmentos:** `"referencias": [{ "nota": 1, "fragmentos": [2, 3] }, ...]` (1 lista por medio distinto).
- **`versiones` estrictas:** `"tipo": "cita" | "nota"` + `"nota"` + `"fragmentos"` + `"vocero"` (solo un nombre explícitamente citado en ese fragmento; si es texto del medio, usar `"redacción"`).
- **Validador determinista en servidor (antes de aceptar):**
  1. Exige `nota` y `fragmentos[]` válidos y resolubles.
  2. Rechaza dos referencias del mismo `source_id` en un hecho compartido.
  3. **Chequeo de cifras/fechas:** toda cifra relevante (`$`, `%`, `billones`, números de 3+ dígitos) escrita en un hecho debe aparecer en **ambos** medios citados.
  4. **Regla de desacuerdo:** si se detectan dos valores distintos para el mismo dato (ej. `enero`/`diciembre`, `4400`/`4500`, `3,02%`/`3,32%`), no permite promediar ni elegir uno en `hechos` sin atribución en `versiones`.
- **Reintento:** 1 solo reintento dirigido con el error exacto del validador (ej. `"La cifra 3,32% no figura en la nota 3"`).

| Candidata | Modelo | Config clave | Costo est. / 16 hechos | Costo est. / día (50 hechos) |
|---|---|---|---:|---:|
| **Config A (velocidad + JSON directo)** | **`@cf/deepseek-ai/deepseek-v4.1-flash-1214`** | `thinking: false`, sin `json_schema`, Contrato v2, 1 reintento dirigido | **~$0,018** | **~$0,056 / día** *(~$1,70/mes)* |
| **Config B (costo mínimo)** | **`@cf/google/gemma-4-26b-a4b-it`** | `thinking: false`, sin `json_schema`, parser tolerante a 1 bloque Markdown, Contrato v2, 1 reintento dirigido | **~$0,006** | **~$0,019 / día** *(~$0,56/mes)* |
| **Config C (plan B si A y B tienen ≥ 1 grave)** | **`@cf/openai/gpt-oss-120b`** (en Workers AI, sin proveedor externo) o **`@cf/zai-org/glm-5.3`** (`$1,40/$4,40` per M) | Solo si A y B no bajan a `0` graves con Contrato v2 | ~$0,025 (`oss-120b`) / ~$0,08 (`glm-5.3`) | ~$0,08–$0,25 / día |

*(No hace falta sumar un proveedor pago externo todavía: las opciones A y B ya están en Workers AI a menos de $2/mes de redacción sola.)*

---

## 3. Cómo elegir con evidencia (prueba chica dentro del saldo de USD 0,94)

Quedan **USD 0,941471** del presupuesto del piloto de USD 1.

1. **Correr primero Config A y Config B** sobre los mismos **16 hechos (103 notas)** con el **Contrato v2** y **sin reintento** en la primera pasada:
   - **32 llamadas** (16 DeepSeek + 16 Gemma 4), costo estimado **~$0,025 USD** (menos del **3 %** del saldo!).
   - *(Opcional: si alguna falla el validador determinista, medir también el efecto del 1 reintento dirigido: hasta ~10–15 llamadas extra, ~$0,01 USD.)*
2. **Solo si ni A ni B alcanzan `0` errores graves**, correr **Config C** (`gpt-oss-120b` o `glm-5.3`, 16 llamadas, ~$0,03–$0,08 USD).
3. **Criterio de ganador fijado ANTES de correr** (lectura a ciegas por Astra y Gemini, desempate de Kai):
   - **0 errores graves** en los 16 hechos.
   - **≥ 85 %** de oraciones con respaldo doble completo (`S`).
   - **≥ 12/16** síntesis completas al primer intento (o ≥ 14/16 con 1 reintento dirigido).
   - **Empate técnico:** si ambos cumplen, gana **Gemma 4** si su costo/edición es ≥ 2× menor y su p95 < 20 s; si se prioriza velocidad y JSON nativo sin fences (`16/16` directo vs `0/16`), gana **DeepSeek V4.1 Flash**.

---

## 4. Qué falta para tener claridad

1. **Acordar con Astra el Contrato v2** (`fragmentos[]`, oraciones atómicas, `tipo: "cita"|"nota"` y validador determinista de cifras/medios distintos) antes de correr una sola llamada más.
2. **Ejecutar esas 32 llamadas** (Config A vs Config B, ~$0,025 USD) y evaluar a ciegas con la misma rúbrica.
3. **Recién con el ganador de esas 32 llamadas**, correr la **Fase 2 de fichas** (A/B separadas vs conjuntas) y la validación final en **100 hechos nuevos reservados**.
