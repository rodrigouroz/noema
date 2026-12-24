# Prueba experimental de síntesis atómica + auditoría por ítem (Noema)

Fecha: 23/12/2026  
Trabajo en: `/home/box/orca/workspaces/noema/atomico-gemini`  
Sin cambios al código del producto, sin `commit`, `push`, `deploy` ni publicación. Solo Workers AI con `CLOUDFLARE_WORKERS_AI_TOKEN`.

## 1. Qué corrimos

Dos etapas secuenciales sobre los mismos 16 hechos y los mismos 4 modelos de [piloto-simple](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-simple/RESULTADO.md) (`deepseek-v4.1-flash-1214`, `gemma-4-26b-a4b-it`, `mistral-small-3.1-24b-instruct`, `llama-3.3-70b-instruct-fp8-fast`), sin pedir citas de fragmentos:

1. **Generación atómica** ([ejecutar_generacion.py](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/ejecutar_generacion.py)):
   - Exactamente el mismo prompt de `piloto-simple` con **una sola oración extra** antes de `No cites fragmentos ni números de nota.`:
     > `Cada oración de "comun" y del "titular" debe afirmar un solo dato verificable.`
   - Prefijo exacto guardado en [prefijo_prompt_atomico.txt](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/prefijo_prompt_atomico.txt).
   - **64/64 llamadas `HTTP 200`**, `finish_reason: stop`, **64/64 JSON válidos**.
   - Efecto medido de la instrucción única:
     - `piloto-simple`: 240 oraciones en `comun`, **14,9 palabras/oración**.
     - `piloto-atomico`: 282 oraciones en `comun` (+17,5 %), **12,9 palabras/oración** (−13,4 %).

2. **Auditoría por ítem mejorada + regla determinista** ([ejecutar_auditoria.py](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/ejecutar_auditoria.py), [analizar.py](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/analizar.py)):
   - Los mismos 26 índices de `piloto-auditoria` (las 16 candidatas + los 10 casos con errores conocidos de `piloto-simple`) × 2 auditores (`gemma-4-26b-a4b-it` y `deepseek-v4.1-flash-1214`) = **52 llamadas**.
   - **52/52 `HTTP 200`**, **51/52 JSON válidos**. Única truncación: `n=33 gemma` (`fin=length` con `max_tokens=3072`, por exceso de diferencias en dólar 23 DeepSeek); ese caso quedó auditado solo por DeepSeek.
   - Cambios generales aplicados sobre `limpieza-gemini/evidencia/piloto-auditoria`:
     - **No borrar en silencio en `comun`**: si un ítem tiene unión `< 2` medios (o ambos marcan problema grave), se baja a `diferencias` atribuido al medio encontrado (o con `bajar_a_diferencia` del auditor). Si tiene `medios_nucleo >= 2` y una corrección válida con verbo, se recorta el núcleo arriba y se baja el complemento.
     - **Protección de cifras con respaldo de ≥2 medios**: rechaza una corrección `parcial` de un solo auditor si elimina cifras de una oración que ambos respaldan con `>= 2` medios.
     - **Titulares**: prioriza severidad (`sin_respaldo` > `pronostico_o_opinion` / `conflicto` > `solo_un_medio` > `parcial`), exige verbo aparente al elegir entre correcciones, y cruza cifras degradadas de `comun` contra `T` para detectar valores en conflicto en el titular.
     - **Diferencias**: no aplica una corrección destructiva de un solo auditor (que borre cifras o la palabra `prisión`) si el otro auditor marca el ítem como respaldado sin corrección.

## 2. Costo medido

| Etapa | Llamadas | Costo (USD) |
|---|---:|---:|
| Generación atómica (16 × 4) | 64 | `0,069754` |
| Auditoría Gemma (`gemma-4-26b-a4b-it`) | 26 | `0,019329` |
| Auditoría DeepSeek (`deepseek-v4.1-flash-1214`) | 26 | `0,054965` |
| **Subtotal auditoría** | **52** | **`0,074294`** |
| **Total corrido** | **116** | **`0,144049`** |

Tope de la prueba: **USD 0,20**. Margen remanente: **USD 0,055951**.  
Registro completo: [llamadas_generacion.jsonl](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/llamadas_generacion.jsonl), [llamadas_auditoria.jsonl](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/llamadas_auditoria.jsonl) y [resultados_auditados.json](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/resultados_auditados.json).

## 3. Verificación de controles contra las notas fuente

Cotejé directamente contra [entradas.json](file:///home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-simple/entradas.json) (sin confiar en el juicio de los modelos):

| Control | Verificación en notas fuente | Resultado en `piloto-atomico` |
|---|---|---|
| **Bono**: *"junto con los haberes"* solo TN | Solo `tn`. | **Siguen errores en `n=17`**: el prompt atómico sí separó `C1` (*en enero de 2027*) de `C10` (*junto con los haberes de enero de 2027*), pero **ambos auditores marcaron `C10` como `ok`**. En la candidata `n=18` no aparece arriba. |
| **Insfrán**: Solís en NA y Perfil; *"el fallo adelantó"* es falso (LPO lo adelantó) | Solís en `na` y `perfil`; adelanto solo en `lpo`. | **`n=02`**: Solís **no se borró** — quedó en `diferencias` y la auditoría corrigió `quien` de `LPO` a `na`. El error *"el fallo adelantó"* no aparece. |
| **Cabotaje**: gremios en Cronista y Perfil; media sanción solo Cronista | Gremios en `cronista` y `perfil`; media sanción solo `cronista`. | **`n=30`**: **ninguna baja en silencio**. Media sanción bajó a `diferencias` como `[cronista]`. Gremios bajó de `comun` a `diferencias` como `[perfil]` (además ya figuraba el aporte de `[cronista]`). Sigue siendo pérdida de `comun` (debió quedar el núcleo común arriba), pero ya no se borra. |
| **Dólar 22**: blue `$1705` solo La Nación; Cronista da `$1710` | `$1705` solo `lanacion`; `$1710` solo `cronista`. | **Corregido en los tres casos (`n=21`, `n=22`, `n=24`)**: en `n=22` y `n=24` el titular ya no menciona `$1705` ni afirma que ambos subieron; `$1705` bajó como `[lanacion]` y `$1710` como `[cronista]`. |
| **Dólar 23**: blue `$1705` en Cronista y TN; suba anual `$175` en Cronista y TN | `$1705` en `clarin`, `cronista`, `lanacion`, `tn`; `$175` en `cronista` y `tn`. | **`n=34`**: titular y `comun` limpios (`oficial $1605/$1655`, `blue $1705`, `tarjeta $2151,50`). **`n=33`**: DeepSeek bajó las comparaciones exclusivas de Cronista (pero también bajó la suba anual de `$175`, que sí está en `cronista` y `tn`). |
| **Deuda**: 80% solo TN | `80%` solo `tn`. | **`n=51`**: bajó `80%` a `diferencias` como `[tn]`. **Error en regla determinista (`n=51`)**: `rechaza_borrado_uno` rechazó la corrección `5000 → 4500 millones` de DeepSeek en `D5` porque interpretó el reemplazo numérico como pérdida de cifra. |
| **Senado**: *"celebran"* no está en ninguna nota | 0 coincidencias en las notas. | **Corregido**: ni `n=42` ni `n=43` usan *"celebran"*, y todos los titulares conservan verbo conjugado. |
| **El Niño**: el pico es pronóstico y los meses no coinciden | `pico`/meses en `lanacion`, `perfil` y `tiempoar` sin coincidir. | **Mejorado con reservas**: `n=45` y `n=48` quitaron *"alcanza su pico"* del titular, aunque los titulares resultantes afirman futuro sin atenuar (*"tendrá impacto"*, *"se prolongará durante 2027"*). `n=47` es neutral. |
| **Maradona**: inhabilitación Cosachov 9 años; Forlini 8 de prisión y 8 de inhabilitación | Confirmado en `tiempoar`, `pagina12`, `ambito`, `tn`. | **`n=59` y `n=60`**: las tres penas de prisión (Luque 10, Cosachov 9, Forlini 8) están bien en `comun`. En `n=59` las inhabilitaciones de Cosachov (9) y Forlini (8) se conservaron intactas en `diferencias` como `[tiempoar]`. |
| **AySA CAPSA**: US$340,2 millones en La Nación y Página 12; >10 millones en Cronista y Página 12 (10,7 millones) | `340,2` en `lanacion` y `pagina12`; `10 millones / 10,7 millones` en `cronista` y `pagina12`. | **`n=11`**: **ambos datos sobrevivieron intactos en `comun`** (`C2`: 340,2 millones de dólares; `C7`: más de 10 millones de usuarios en el AMBA). |

## 4. Evaluación de los 16 hechos (1 candidata por hecho)

| # | Hecho | Candidata | ¿Usable? | Errores que siguen / observaciones | Datos con respaldo perdidos de `comun` |
|---:|---|---|:---:|---|---|
| 1 | Insfrán | `n=02` (Gemma) | **Sí** | Ninguno crítico. Solís figura en `diferencias` como `[na]` (sin `[perfil]`). | Núcleo común de Solís no está en `comun` (pero se conservó en `diferencias`). |
| 2 | AySA venta | `n=05` (Gemma) | **Sí** | Titular y `comun` limpios (`90%`, `340 millones`). | Ninguno detectado. |
| 3 | AySA CAPSA | `n=11` (DeepSeek) | **Sí** | `C7` recibió desacuerdo (`ok/solo_un_medio`) pero sobrevivió. Mantiene `"en el AMBA"` (solo Cronista). | Ninguno (`340,2 millones` y `>10 millones` conservados). |
| 4 | Cuba | `n=14` (DeepSeek) | **Sí** | Titular y 3 oraciones de `comun` consistentes. | Ninguno detectado. |
| 5 | Bono | `n=18` (Gemma) | **Sí** | `C3` marcada `parcial_flag` pero conservada. Limpia (sin *"junto con los haberes"*). *(En `n=17` DeepSeek sí sigue `C10` "junto con los haberes" arriba.)* | Ninguno detectado en `n=18`. |
| 6 | Dólar 22 | `n=21` (Gemma) | **Sí** | Titular neutro (*"Cotización del dólar oficial y blue..."*), `comun` solo trae oficial (`1605/1655`) y tarjeta (`2151,50`). | Ninguno detectado. |
| 7 | RIGI | `n=27` (DeepSeek) | **Sí** | Conserva `US$44.000 millones`, `US$23.068 millones`, `US$52.325 millones`, pozos y producción. | Ninguno detectado. |
| 8 | Cabotaje | `n=30` (DeepSeek) | **Con reserva** | Media sanción bajó bien a `[cronista]`. Gremios bajó a `[perfil]` en lugar de dejar el núcleo común arriba. | Núcleo común de gremios bajó de `comun` a `diferencias` (no se borró en silencio). |
| 9 | Dólar 23 | `n=34` (Gemma) | **Sí** | Oficial `1605/1655`, blue `1705`, tarjeta `2151,50`. *(En `n=33` DeepSeek se bajó `$175`, que sí tiene 2 medios.)* | Ninguno en `n=34`. |
| 10 | Presupuesto | `n=40` (DeepSeek) | **Sí** | Conserva `144/6/85`, `$9,3 billones` e inflación proyectada `18%`. Bajó `4%`, `art. 1`, `0,2%` y `$202,1 billones` a `[tn]`. | Ninguno detectado. |
| 11 | Senado | `n=43` (DeepSeek) | **Sí** | Sin *"celebran"*. Titular con verbo (*"almorzaron con guitarra..."*). | Ninguno detectado. |
| 12 | El Niño | `n=47` (Gemma) | **Sí** | Titular neutro (sin *"pico"*). `n=45` y `n=48` aún redactan el impacto/prolongación 2027 en futuro categórico. | Ninguno en `n=47`. |
| 13 | Deuda | `n=50` (Gemma) | **Sí** | Separa estrategia de cobertura sin dar el 80% por hecho. *(En `n=51` Mistral quedó `D5` con `5000` en vez de `4500` por falso positivo de `rechaza_borrado_uno`.)* | Ninguno en `n=50`. |
| 14 | Bocacci | `n=56` (DeepSeek) | **Sí** | 81 años, Titanes en el Ring, tango, internado. | Ninguno detectado. |
| 15 | Maradona | `n=59` (DeepSeek) | **Sí** | Luque 10, Cosachov 9, Forlini 8 en `comun`; inhabilitaciones en `diferencias` (`[tiempoar]`). | Ninguno detectado. |
| 16 | Eastwood | `n=63` (Gemma) | **Sí** | 96 años, estadounidense, California, cuatro Oscar. | Ninguno detectado. |

## 5. Conclusiones y qué ajustar si se sigue probando

1. **La instrucción atómica funcionó mediblemente** (de 14,9 a 12,9 palabras/oración en `comun`, con 64/64 JSON válidos y casi el mismo costo: USD 0,0698 vs. 0,0688) y eliminó varias mezclas de origen.
2. **La auditoría por ítem con reglas deterministas corrigió los 5 problemas principales de `piloto-auditoria`**: no borra en silencio a Solís ni a los gremios, sacó `$1705` del titular de dólar 22 (`n=24`), conservó `US$340,2 millones` y `>10 millones` en AySA (`n=11`), mantuvo verbos en el titular del Senado (`n=42`, `n=43`) y no amputó los 8 años de prisión de Forlini.
3. **Tres fallas residuales concretas**:
   - **Falso negativo de los auditores en `n=17` (`C10`)**: aun estando ya separada en una oración atómica (*"El bono se pagará junto con los haberes de enero de 2027."*), ambos auditores marcaron `ok`. El cuello de botella ya no es la mezcla de oraciones sino la verificación estricta de complementos temporales/modales.
   - **Falso positivo de `rechaza_borrado_uno` en `n=51` (`D5`)**: distinguir entre *borrar una cifra/pena* (`"8 años de prisión" → ""`) y *reemplazar una cifra errónea por otra* (`5000 → 4500`) cuando el auditor fundamenta un error de lectura.
   - **Truncación de Gemma en salidas con muchas diferencias (`n=33`)**: `max_tokens: 3072` quedó corto cuando `diferencias` supera ~25 ítems; conviene subir `max_tokens` o auditar `diferencias` en tandas cuando son largas.
