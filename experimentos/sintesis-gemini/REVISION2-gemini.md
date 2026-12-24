# Segunda vuelta de simulación · Regla de nota completa (Gemini)

Fecha: 23/12/2026 · Base: [PEDIDO-REVISION2.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/PEDIDO-REVISION2.md). Verificador general actualizado: [verificador-gemini.py](file:///home/box/orca/workspaces/noema/sintesis-gemini/verificador-gemini.py). **Cero llamadas nuevas a modelos, sin cambios en código de producto ni commits.**

### Comando para reproducir
```bash
python3 verificador-gemini.py --accepted
```
*(Sin `KNOWN_GRAVES`, sin reglas escritas para casos puntuales como meses de El Niño o brecha 3,32 %. Cada nota se evalúa como conjunto de todos sus fragmentos, incluido el titular; hacen falta ≥ 2 medios distintos, sin combinar notas distintas del mismo medio.)*

---

## 1. Resultado por modelo (simulación + revisión manual de las 29 aceptadas)

| Modelo | Aceptadas por código | Fieles en revisión manual | Detalles menores (no graves) | Graves que sobrevivieron | Contradicciones podadas |
|---|---:|---:|---:|---:|---:|
| **Llama 3.3 70B FP8 Fast** | 9 / 16 | **9 / 16** | 0 | **0** | 0 |
| **Gemma 4 26B A4B IT** | 7 / 16 | **6 / 16** | 1 | **0** | 0 |
| **DeepSeek V4.1 Flash 1214** | 7 / 16 | **6 / 16** | 1 | **0** | **1** (`7c48c59d` C) |
| **Mistral Small 3.1 24B** | 6 / 16 | **3 / 16** | 3 | **0** | **1** (`7c48c59d` D) |
| **TOTAL** | **29 / 64 (45,3 %)** | **24 / 64 (37,5 %)** | **5** | **0 / 15** | **2 / 2** |

- **Hechos distintos (de 16) con ≥ 1 salida aceptada:** **15 / 16** (solo faltó `2754aecc`).
- **Hechos distintos (de 16) con ≥ 1 salida estrictamente fiel en revisión manual:** **13 / 16** (faltaron `2754aecc`, `e1449a2f` y `f12db42d`, estos dos últimos aceptados pero con un detalle menor en revisión manual).
- **Hechos y versiones sobrevivientes (sobre 64 salidas):** `99 / 173` hechos (`57,2 %`) y `52 / 106` versiones (`49,1 %`).

---

## 2. Graves o contradicciones que sobrevivieron

- **Errores graves sobrevivientes:** **0 / 15**.
- **Contradicciones internas entre versiones:** **0 sobrevivientes**. Las 2 de `7c48c59d` (`C` DeepSeek y `D` Mistral: *«brecha de 3,32 %»* vs. *«brecha de 3,02 %»*, ambas atribuidas a El Cronista) **fueron podadas automáticamente** por la regla general `prune_contradictory_versions()`.

---

## 3. Lista completa de los 29 intentos aceptados y revisión manual

| Caso | Letra | Modelo | Revisión manual |
|---|---|---|:---|
| `00f4950a` | A | Llama | **Fiel** *(nota: «cantar zambas» solo en LPO 1)* |
| `00f4950a` | D | Mistral | Menor *(titular dice «bodegones» en plural; cuerpo fiel)* |
| `14c31d5b` | B | Llama | **Fiel** |
| `14c31d5b` | D | DeepSeek | **Fiel** |
| `27817b2c` | A | DeepSeek | **Fiel** |
| `27817b2c` | B | Llama | **Fiel** |
| `27817b2c` | D | Mistral | Menor *(titular dice «de Sturzenegger», no está en hechos sobrevivientes)* |
| `6692d760` | A | DeepSeek | **Fiel** *(H3 de Insfrán mejor como `version` que como `hecho`)* |
| `6692d760` | B | Llama | **Fiel** |
| `6692d760` | C | Gemma | **Fiel** *(voz falsa `3:12` podada)* |
| `6692d760` | D | Mistral | **Fiel** *(voz falsa `9:2` podada)* |
| `797abecf` | D | Llama | **Fiel** *(voz falsa «familia celebra» podada)* |
| `7c48c59d` | A | Gemma | **Fiel** *(repeticiones de Cronista podadas)* |
| `911d6b30` | A | Gemma | **Fiel** |
| `911d6b30` | B | Mistral | **Fiel** |
| `911d6b30` | C | Llama | **Fiel** |
| `aafb829e` | A | DeepSeek | **Fiel** |
| `c26acb22` | A | Mistral | **Fiel** |
| `c26acb22` | B | Gemma | **Fiel** |
| `c26acb22` | C | DeepSeek | **Fiel** |
| `c26acb22` | D | Llama | **Fiel** |
| `dcf173e8` | C | Gemma | **Fiel** |
| `e1449a2f` | C | Gemma | Menor *(titular dice «calentamiento intenso», no está en H2; H2 fiel)* |
| `ecabf4c2` | D | Gemma | **Fiel** *(mezcla `4400-4500` podada)* |
| `f12db42d` | B | DeepSeek | Menor *(«referente del tango» está en Clarín 1 y P12 5, no en Perfil 3)* |
| `f48edad7` | A | Llama | **Fiel** |
| `fd9c5ee4` | A | Mistral | Menor *(titular agrega «equilibrio fiscal», no está en H1–H3)* |
| `fd9c5ee4` | C | Llama | **Fiel** |
| `fd9c5ee4` | D | DeepSeek | **Fiel** |

*(Observación útil: los 5 detalles menores son de redacción/titular o un apodo faltante en 1 de 2 notas — **cero** distorsiones de cifras, fechas, voces ni certezas. La regla de titular puede endurecerse exigiendo solapamiento más alto de sustantivos clave, lo que eliminaría 3 de los 5 menores sin perder hechos fieles.)*

---

## 4. Diseño común propuesto con esta evidencia

La regla de Kai (**evaluar cada nota como conjunto completo de fragmentos, incluido el titular, exigiendo ≥ 2 medios distintos**) es el punto exacto entre el verificador laxo anterior (`0.35` en Gemini) y el demasiado rígido de Astra (`1` solo fragmento por oración): **pasamos de `11/64` (Astra) a `29/64` aceptadas (`24/64` estrictamente fieles, `0/15` graves, `0` contradicciones)** con reglas 100 % generales y **$0** de inferencia extra.

1. **Redacción (`Gemma 4 26B` o `DeepSeek V4.1 Flash`, `thinking: false`):** hechos atómicos con referencias `nota + fragmentos[]` y `versiones` con `tipo: "cita" | "nota"` + `cita_literal`.
2. **Verificador determinista por pieza (regla de nota completa):**
   - Cada nota se evalúa con todos sus fragmentos (`incl. titular`), exigiendo `overlap >= 0,60`, cifras, meses y entidades presentes en **ambos** medios distintos.
   - `versiones`: cifras en el fragmento citado, `vocero` exacto (`canonical_outlet`) o nombre propio presente en el fragmento, y poda automática de contradicciones internas del mismo medio (`prune_contradictory_versions`).
   - Descarta **solo** las piezas que fallan y reemplaza el titular por el primer hecho aprobado si el original no está respaldado.
3. **Verificador semántico opcional (`DeepSeek V4.1 Flash` en sombra primero):** antes de hacerlo obligatorio, medir en la próxima prueba si aporta valor real sobre lo que el código ya dejó pasar (especialmente para detalles menores como «equilibrio fiscal» o «referente del tango» y sobreafirmación sutil de certeza).
4. **Si no sobrevive ningún hecho:** 1 reparación dirigida con el motivo exacto del código; si vuelve a fallar, queda oculto (`404`) y entra en `synthesis_failed` en el panel de admin de Rodrigo.
5. **Próxima prueba (con el saldo de USD 0,94):** comparar `Gemma 4 26B` vs. `DeepSeek V4.1 Flash` (32 llamadas, ~$0,025 USD) con este verificador general v2 + revisión a ciegas, midiendo también el aporte marginal de un segundo modelo en sombra.
