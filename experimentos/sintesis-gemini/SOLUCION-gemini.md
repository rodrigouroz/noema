# Solución integral para la síntesis de Noema (Gemini)

Fecha: 23/12/2026 · Base: [PEDIDO-SOLUCION.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PEDIDO-SOLUCION.md), [ARBITRAJE-kai.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/ARBITRAJE-kai.md), [REVISION-CIEGA-gemini.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/REVISION-CIEGA-gemini.md), [RESULTADO-fase1.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/RESULTADO-fase1.md) y `clave-ciego.json`. Solo análisis y diseño: sin llamadas nuevas a modelos, sin código de producto ni commits.

> **Resumen:** Los modelos **no están inventando noticias**. En las 64 salidas de la fase 1 hubo **0 referencias a notas o fragmentos inexistentes**. El problema real es que se le pidió al modelo redactar oraciones compuestas largas citando **un solo fragmento** y sin ningún validador determinista de cifras, medios ni voceros. Un cambio simple —**extraer hechos atómicos con `fragmentos[]` + verificación determinista en código antes de publicar**— ataca la causa raíz con **$0 extra de inferencia** y convierte a **`DeepSeek V4.1 Flash`** o **`Gemma 4 26B`** en redactores confiables y baratos.

---

## 1. Diagnóstico exacto (contado sobre las 64 salidas · 173 oraciones)

Conteo verificado en código sobre `revision-ciega/ciego/*.json` (sin estimaciones):

### A. Estructura y formato de referencias
- **16 / 64 salidas (25,0 %)** y **24 / 173 oraciones (13,9 %)** tuvieron error estructural de referencias:
  - **14 / 64 salidas** (19 oraciones) **repitieron el mismo medio (`source_id`)** como supuesta corroboración.
  - **3 / 64 salidas** (12 referencias) **omitieron la clave `fragmento`**.
  - **0 referencias** a notas o fragmentos inexistentes (`invalid_ref = 0`).
  - **20 referencias** agregaron una clave extra `"medio"`.

### B. Fallas puras de cita (`P`: el dato está en la nota, no en el único fragmento citado)
- Sobre las **85 oraciones estructuralmente válidas con números ≥ 2 dígitos**:
  - **54 / 85 (63,5 %)** no tenían alguna cifra en ambos *fragmentos* citados.
  - De esas 54, **25 (29,4 % del total)** **SÍ tenían la cifra en ambos artículos completos** (solo faltaba citar el otro fragmento de la misma nota).
  - Las otras **29 (34,1 %)** no tenían la cifra en uno de los artículos elegidos.
- En el conteo global de Astra (`RESULTADO-fase1.md`): **110 / 173 oraciones (63,6 %)** fueron `P`.

### C. Alucinación o distorsión real (`C` / grave tras `ARBITRAJE-kai.md`)
- Tras el arbitraje de Kai: **DeepSeek 1/16**, **Gemma 2/16**, **Llama 5/16**, **Mistral 7/16** (**15 / 64 salidas = 23,4 %**).
- Casi todas provienen de **tres causas concretas**:
  1. **Atribución falsa en `versiones`** (narración del periodista asignada a protagonistas como `Gildo Insfrán`, `Empresarios`, `Ministerio de Economía`, `Furiase` o `Fuente de la empresa`).
  2. **Mezcla de cifras de notas distintas** (`dcf173e8` DeepSeek: blue `$1705` de La Nación con brecha `3,32 %` de Cronista; `ecabf4c2` Gemma: rango `4400–4500` atribuido a TN).
  3. **Certeza ante desacuerdo o fecha cambiada** (`e1449a2f` Mistral/Llama: pico de El Niño como certeza actual; `7c48c59d` Llama: cierre del martes como miércoles).

| Modelo | Oraciones | Error estructural | Nro. solo en otro frag. | Nro. falta en 1 nota | Graves (`ARBITRAJE-kai.md`) |
|---|---:|---:|---:|---:|---:|
| **DeepSeek V4.1 Flash 1214** | 40 | **2** | 8 | 7 | **1 / 16** |
| **Gemma 4 26B A4B IT** | 38 | 8 | 5 | **5** | **2 / 16** |
| Llama 3.3 70B FP8 Fast | 47 | 7 | 4 | 8 | 5 / 16 |
| Mistral Small 3.1 24B | 48 | 7 | 8 | 9 | 7 / 16 |

---

## 2. Solución concreta de punta a punta (sin segundo LLM árbitro)

Se reemplaza *«redactar todo junto y cruzar los dedos»* por **dos pasos limpios** dentro de `noema-synthesize`:

### Paso 1 · Extracción estructurada atómica (1 llamada a `DeepSeek V4.1 Flash` o `Gemma 4 26B`, `thinking: false`)
1. **Hechos atómicos:** de 1 a 4 hechos cortos (**1 sujeto + 1 acción**, sin apilar datos de párrafos distintos). Cada hecho cita **al menos 2 medios distintos** con **lista de fragmentos**:
   `"referencias": [{ "nota": 1, "fragmentos": [2, 3] }, { "nota": 3, "fragmentos": [4] }]`.
2. **Versiones / citas estrictas:** `"tipo": "cita" | "nota"`, `"nota"`, `"fragmentos"`, `"cita_literal"` (frase textual exacta del fragmento si es `cita`), `"vocero"` (solo nombre explícito presente en el fragmento; si es `nota`, el código fuerza el nombre del medio).
3. **Titular restringido:** se redacta a partir de los hechos comunes y **no puede incluir cifras ni afirmaciones de certeza** que no estén en `hechos`.

### Paso 2 · Verificador determinista en código (0 tokens, < 5 ms por hecho)
Se ejecuta en el servidor **antes** de aceptar o publicar:
1. **Integridad estructural:** exige `nota` y `fragmentos[]` no vacíos y existentes. Rechaza cualquier hecho con `< 2` `source_id` distintos.
2. **Respaldo numérico y de fechas en ambos medios:** toda cifra relevante (`$`, `%`, `billones`, números ≥ 2 dígitos) del hecho debe existir literalmente en el texto unido de los `fragmentos[]` de **ambos** medios citados. Si falla, **se descarta solo ese hecho** (no toda la síntesis).
3. **Control estricto de `vocero` y `cita_literal`:**
   - Si `tipo == "cita"`, verifica que `vocero` aparezca en el fragmento (o en el adyacente de la misma nota) y que `cita_literal` sea substring normalizado del fragmento. Si falla, **baja a `tipo: "nota"`** con el nombre del medio o descarta la versión.
   - En `versiones`, toda cifra debe aparecer en el fragmento citado.
4. **Detector de conflicto:** si el corpus trae valores incompatibles para el mismo atributo (ej. meses distintos `enero`/`diciembre` en El Niño, `3,02%`/`3,32%` en dólar, `4400`/`4500` en deuda), impide que salga en `hechos` sin pasar por `versiones`.
5. **Reconstrucción del titular:** si el hecho del que salía el titular fue descartado, se reemplaza por el primer hecho aprobado (o se dispara 1 reintento dirigido).
6. **Garantía de publicación (`noema-publish`):** solo publica (`published_edition_id`) si queda **≥ 1 hecho aprobado** + titular respaldado + todas las fichas de `noema-article-card` válidas.

### Qué pasa si no pasa la verificación
- **Fallo parcial (al menos 1 hecho sobrevivió):** se **publica la síntesis más corta y fiel** con los hechos y versiones que sí pasaron, sin reintentar ni frenar todo el hecho.
- **Fallo total (0 hechos sobrevivientes):** **1 reintento dirigido** devolviendo el motivo exacto del código (ej. *«La cifra 3,32 % no figura en la nota 3»* o *«Las notas 1 y 2 son del mismo medio»*).
- **Si tras el reintento sigue en 0:** el hecho queda **oculto (`404`)** y entra en la cola `synthesis_failed` del panel de admin de Rodrigo.

**Sin segundo LLM árbitro:** ya quedó probado en `PROPUESTA-astra.md` que un segundo modelo como verificador acepta errores sin sustento o rechaza afirmaciones válidas. El código determinista es gratis, reproducible y auditable.

---

## 3. Cómo probarlo antes y después de gastar llamadas

### Paso A · Prueba offline con los datos existentes (**0 llamadas, $0,00** — ya ejecutada como prueba de concepto)
Corrímos un verificador determinista simple (`same_outlet`, `missing_frag`, `num_miss`, `vocero_not_in_frag`, `vnum_miss`) sobre los **15 casos con error grave** de la fase 1:
- **Resultado real medido: atrapó 15 / 15 (100 %)** de los errores graves, **sin una sola llamada nueva a modelos**.
- Siguiente paso offline antes de gastar: afinar las reglas del verificador sobre las 64 salidas para asegurar que no descarte en exceso oraciones válidas (ej. permitir equivalencias como `USD 23.000` vs `23.068` cuando corresponde o `81 años` cuando el titular aporta la muerte solo si se cita el titular en `fragmentos[]`).

### Paso B · Prueba mínima nueva (dentro de los USD 0,94 restantes)
- **Solo 32 llamadas nuevas** (~**USD 0,02–0,03** brutos, **< 3 %** del saldo):
  - **16 llamadas:** `DeepSeek V4.1 Flash 1214` (`thinking: false`, sin `json_schema`) con el nuevo prompt de extracción atómica + `fragmentos[]` + `tipo: "cita"|"nota"`.
  - **16 llamadas:** `Gemma 4 26B A4B IT` (`thinking: false`, sin `json_schema`) con el mismo contrato.
- **Evaluación:** primero corre el verificador determinista (guardando qué aceptó, qué descartó y por qué). Luego Astra y Gemini revisan **a ciegas** solo lo que **pasó** el verificador (y una muestra de lo descartado).
- *(Si una salida cae a 0 hechos, medir también el impacto de 1 reintento dirigido: máx. ~6–10 llamadas extra, ~$0,01 USD.)*

---

## 4. Criterio de éxito medible (usando `ARBITRAJE-kai.md`)

Una configuración gana y avanza a la fase de fichas (`noema-article-card`) + confirmación en 100 hechos nuevos si cumple **simultáneamente** sobre los 16 hechos:
1. **0 errores graves** en las síntesis que aprueban el verificador (reglas 1–5 de `ARBITRAJE-kai.md`: titular solo aporta identidad, cada `fragmentos[]` sostiene la acción, vocero presente en el fragmento o atribuido al medio, sin certeza ante condicional/proyección/disputa).
2. **≥ 12 / 16 síntesis completas publicables** al primer intento (con ≥ 1 hecho `S`, titular respaldado y versiones fieles).
3. **≥ 85 %** de las oraciones aprobadas con calificación **`S`**.
4. **Empate entre DeepSeek y Gemma 4:** gana **DeepSeek** si se prioriza velocidad (`2,48 s` vs `9,32 s`) y JSON nativo (`16/16` directo); gana **Gemma 4** si cumple todo y el ahorro (**~3,3× más barato**) pesa más.
