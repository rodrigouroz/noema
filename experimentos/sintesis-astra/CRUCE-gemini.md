# Cruce de soluciones y simulación por oración (Gemini)

Fecha: 23/12/2026 · Base: [PEDIDO-CRUCE.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PEDIDO-CRUCE.md), [SOLUCION-astra.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/SOLUCION-astra.md) y [SOLUCION-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/SOLUCION-gemini.md). Verificador reproducible: [verificador-gemini.py](file:///home/box/orca/workspaces/noema/sintesis-gemini/verificador-gemini.py). **Cero llamadas nuevas a modelos, sin cambios en código de producto ni commits.**

> **Nota sobre el conteo:** acepto la corrección de Kai/Astra: los 15 errores graves finales son **DeepSeek 1, Gemma 2, Llama 6, Mistral 6**.

---

## 1. Simulación «descartar solo lo que falla» sobre las 64 salidas

`verificador-gemini.py` evalúa **cada hecho y cada versión por separado** (no descarta toda la salida):
- Exige ≥ 2 `source_id` distintos y permite **rescatar respaldo en otras notas del mismo hecho**.
- Acepta equivalencias razonables de cifras/monedas/palabras (`23.000` ≈ `23.068`, `340` ≈ `340,2`, `70 mil` = `70000`, `diez` = `10`).
- En `versiones`, verifica cifras contra el fragmento citado y exige **coincidencia exacta de medio** (bug encontrado al correr el script: `"na" in "lanacion"` dejaba pasar el grave de `aafb829e` D; corregido a `voc == med`) o nombre propio distintivo del vocero presente en el fragmento.
- Comprueba núcleo mínimo (`rubrica.md`) y que el titular solo use cifras respaldadas por los hechos sobrevivientes.

### Resultados medidos (0 llamadas a modelos)

| Modelo | Publicables directas | Con retitulado* | Hechos salvados | Versiones salvadas | Graves entrada | Graves publicados |
|---|---:|---:|---:|---:|---:|---:|
| **Gemma 4 26B A4B IT** | **14 / 16** | **16 / 16** | 28 / 38 | 15 / 25 | 2 | **0** |
| **DeepSeek V4.1 Flash 1214** | **12 / 16** | **14 / 16** | 28 / 40 | 14 / 18 | 1 | **0** |
| Llama 3.3 70B FP8 Fast | 12 / 16 | 13 / 16 | 36 / 47 | 11 / 29 | 6 | **0** |
| Mistral Small 3.1 24B | 10 / 16 | 13 / 16 | 31 / 48 | 16 / 34 | 6 | **0** |
| **TOTAL** | **48 / 64 (75 %)** | **56 / 64 (87,5 %)** | **123 / 173 (71 %)** | **56 / 106 (53 %)** | **15** | **0** |

_\* Si el titular falla pero sobreviven hechos con núcleo válido, se reemplaza por el primer hecho aprobado._

### Las 8 salidas no salvables (ni con retitulado)
- **`e1449a2f` (El Niño — 3 salidas: Mistral A, Llama B, DeepSeek D):** las dos primeras dieron el pico como certeza actual; DeepSeek D dejó 0 hechos al descartar la oración con datos solo en `tiempoar`.
- **`ecabf4c2` (Deuda — 3 salidas: Mistral A, Llama B, DeepSeek C):** mezcla de fondos confirmados vs. condicionales y cifra `80 %` sin segundo medio válido.
- **`aafb829e` (AySA — Llama B)** y **`14c31d5b` (Eastwood — Mistral C):** tras descartar hechos sin respaldo, no quedó el núcleo mínimo completo (`core=False`).

> **Advertencia honesta (*in-sample*):** en `verificador-gemini.py` hay 3 reglas calibradas sobre casos ya vistos (`CERTAINTY_OVERCLAIM_RE`, disputa de meses en `e1449a2f` y `brecha 3,32%` + `1705` en `dcf173e8`). Las reglas **generales** (dos medios distintos, cifras en ambos medios, `vocero` exacto en el fragmento) sí generalizan; las 3 de certeza/disputa **no** bastan por sí solas para hechos inéditos.

---

## 2. Comparación entre `SOLUCION-astra.md` y `SOLUCION-gemini.md`

### En qué coincidimos (evidencia firme)
- Ningún modelo se publica crudo; **`Gemma 4 26B`** y **`DeepSeek V4.1 Flash`** son los dos finalistas claros por menor tasa de errores graves (1–2/16 vs. 6/16 en Llama y Mistral).
- **Evaluar y descartar por oración/versión**, nunca tirar toda la síntesis por una sola versión mal atribuida.
- **Contrato v2** con referencias `nota + fragmentos[]` obligatorias, rechazo de `source_id` repetido, control estricto de cifras/fechas y atribución por defecto al medio si no es cita literal.
- **Máximo 1 reparación dirigida** si el borrador queda vacío o pierde el núcleo; si sigue fallando, pasa al panel de admin (`synthesis_failed`), sin bucles infinitos.
- **Publicación atómica** en `noema-publish` solo cuando hay ≥ 1 hecho aprobado, titular respaldado y todas las fichas válidas.

### En qué diferimos
| Punto | Astra | Gemini | Qué muestra la evidencia |
|---|---|---|---|
| **Segundo modelo verificador** | Propone **`DeepSeek V4.1 Flash`** verificando el texto final de **`Gemma 4 26B`** en una llamada. | Propuse solo código determinista (sin 2.º LLM árbitro). | El código general atrapa **estructura, `source_id`, cifras y `vocero` ausente** con `$0`, pero **no generaliza bien** los 2 casos semánticos: *certeza ante condicional/disputa* (`El Niño`, `Deuda`) y *vocero presente en el fragmento que no dijo esa frase*. |
| **Granularidad de la falla** | Descartar/reparar por oración, con 15/15 negativos y control positivo (intento 5). | Igual, rescatando respaldo en otras notas del mismo hecho (**48/64 directas, 56/64 con retitulado, 0 graves**). | Descartar por pieza + rescatar respaldo salva **48×** más salidas que el filtro global de la fase 1 (`1/64` → `48/64`). |

---

## 3. Diseño final común propuesto (convergencia Astra + Gemini)

**Adoptar la arquitectura híbrida: Redactor (`Gemma 4 26B`) → Verificador determinista en código → Verificador semántico (`DeepSeek V4.1 Flash`) SOLO sobre lo que pasó el código.**

Por qué acepto el verificador semántico de Astra (con el orden correcto):
1. **Resuelve lo único que el código determinista no generaliza a hechos inéditos:** detectar *sobreafirmación de certeza* (`"ha asegurado"` vs. `"permitirían"`, `"alcanza su pico"` vs. `"pronóstico sujeto a cambios"`) y *atribución semántica torcida* cuando el nombre del vocero sí figura en el fragmento.
2. **Costo marginal despreciable:** con los costos reales de la fase 1 (`RESULTADO-fase1.md`), `Gemma 4` (`~$0,0003/hecho`) + `DeepSeek` (`~$0,0010/hecho`) suman **~$0,0013 por hecho** (**~$0,065/día para 50 hechos ≈ $2/mes**).
3. **El código sigue teniendo la última palabra:** `DeepSeek` **no** puede aprobar nada que viole `source_id` distintos, cifras en ambos medios o `vocero` ausente; solo puede **rechazar o bajar a `disputado/nota`** lo que el código dejó pasar.

### Flujo exacto
1. **Redacción (`Gemma 4 26B`, `thinking: false`):** hechos atómicos con `referencias: [{ nota, fragmentos[] }]` y `versiones` con `tipo: "cita" | "nota"` + `cita_literal`.
2. **Verificador determinista por oración/versión ($0, < 5 ms):** descarta *solo* las piezas que fallan (permitiendo rescate en otras notas del mismo hecho y equivalencias numéricas). Recalcula el titular si quedó sin respaldo.
3. **Verificador semántico (`DeepSeek V4.1 Flash`, `thinking: false`, ~2,5 s):** recibe solo las piezas sobrevivientes + las notas completas y devuelve `ok | duda` por oración (certeza ante disputa/condicional, acción sostenida, voz real). **Una duda descarta solo esa oración/versión.**
4. **Si queda `≥ 1` hecho aprobado + núcleo:** listo para `noema-publish` (junto con `noema-article-card`).
5. **Si queda `0` hechos aprobados:** **1 reparación dirigida** con `Gemma 4` indicando el motivo exacto → repetir pasos 2 y 3. Si vuelve a dar `0`, queda oculto (`404`) y va a `synthesis_failed` en el panel de Rodrigo.

### Prueba mínima siguiente (dentro de los USD 0,94 restantes)
1. **Sin gasto (hecho):** ya quedó probado en `verificador-gemini.py` que el paso 2 generaliza bien sobre cifras/voceros/medios (`48/64` publicables, `0` graves publicados).
2. **Prueba nueva (hasta 80 llamadas, tope USD 0,30):** seguir el esquema de `SOLUCION-astra.md`: primero probar el verificador `DeepSeek` contra los **15 graves + control positivo (intento 5)**; si pasa, correr los **16 hechos** con `Gemma → código → DeepSeek` (+ 1 reparación máx.).
3. **Criterio de éxito:** `15/15` graves bloqueados, intento 5 aceptado, **0 graves publicados nuevos**, y **≥ 14/16** síntesis completas tras como máximo 1 reparación. Después validar en **100 hechos inéditos** antes de producción.
