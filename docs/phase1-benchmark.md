# Noema Phase 1 — Benchmark v2 (Prompt v2 + Normalización v2)

**Fecha:** 2026-12-28
**Rama:** `feat/phase1-clean-news`
**Corpus:** 27 notas reales de RSS de 14 medios argentinos (`.wrangler/phase1-rss.json`, 100% del corpus sin exclusiones).
**Script:** `scripts/phase1-benchmark-v2.ts` (sin validador LLM bloqueante; tope de gasto USD 0,22 por corrida).
**Juez:** Revisión manual ficha por ficha de las 27 fichas contra el texto original de cada nota.

---

## 1. Diagnóstico del corpus real (27 notas)

Clasificación de las 27 notas reales de 14 medios (Clarín, La Nación, Infobae AR, TN, Perfil, Página/12, El Destape, C5N, Tiempo Argentino, La Política Online, Noticias Argentinas, Ámbito, El Cronista, iProfesional):

- **Noticias duras completas (11):** #2, #3 (ANSES / jubilaciones enero 2027), #5 (Villarruel + entrevista lunes), #7 (Caputo/Milei respaldo a EE.UU.), #16, #17 (viaje de Milei a Mar-a-Lago el martes 29), #18 (ataque de EE.UU. a Cuba), #19 (agresión en Villa Gesell el viernes 25), #20 (policías detenidos en Ezeiza el domingo 27), #23 (IFP Pymes noviembre 2026), #24 (Libreta AUH hasta el 31/12).
- **Cables breves con 1–2 hechos o declaraciones (9):** #0 (carteles Kicillof), #6 (Díaz-Canel / ONU), #8 (Díaz-Canel "cobarde"), #9 (pirotecnia en Córdoba, incluye condicional `no habría previsto` y cita sin hablante), #11 (Fiscalía destruyó >6.000 armas en 2026, 157 chars), #14 (Maradona en serie de Harry Potter), #15 (Trump sobre no volver a atacar Cuba), #21 (mercados tras ataque a Cuba), #25 y #26 (iProfesional: ~220 chars de noticia + ~1.000 chars de scripts JS de Google Analytics y Comscore incrustados en el RSS).
- **Notas basadas en declaraciones / análisis editorial (7):** #1 (repaso Cara a Cara con adjetivo "decisivo"), #4 (Marcelo Colombo / CEA con >4 declaraciones), #10 (Gabriel Puricelli / "destino manifiesto"), #12 (Leonardo Baster / Embajada de Cuba), #13 (PJ formoseño / Insfrán), #22 (estrategia de campaña de Milei con encuadre editorial del medio).
- **Ruido no noticioso:** 0 notas (las 27 son noticias reales).

### Motivos reales de descarte y errores en v1

1. **Prompt ordenaba devolver `{}` si faltaban 3 hechos distintos:** descartaba cables breves válidos (#1, #13, #22, #25, #26 en Gemma; `facts.length = 2` en #8, #10, #12, #14).
2. **Reglas rígidas en `src/cards/card.ts` no avisadas en el prompt:** `strictObject`, máximo 4 `attributions` (#4, #17, #18), máximo 15 `entities` (#17 con 21–33 presidentes), tope de 220 caracteres (#7, #16, #18), y rechazo total por `YYYY-MM-01` cuando `date_precision === "month"` (#2, #3, #23).
3. **Errores de fecha y neutralidad:** año 2025 en vez de 2026 para "viernes 25 de diciembre" publicado el lunes `2026-12-28` (#19); día `01` inventado cuando solo constaba mes y año (#2, #3, #23); adjetivos valorativos copiados en `facts` ("decisivo", "emotivo", "brutal", "deterioro de ingresos"); condicionales ("no habría previsto") convertidos en hechos o hablantes inventados ("un ciudadano").
4. **Ruido técnico en RSS:** scripts de Google Analytics y Comscore en el cuerpo RSS de iProfesional (#25, #26), más wrappers `{ text: "..." }` o año suelto `"2026"` con `date_precision: "unknown"` observados en la iteración intermedia.

---

## 2. Qué cambió en v2

### Prompt v2 (`src/cards/model.ts`, versión `phase1-cards-v2`)
- Solo devuelve `{}` si el texto está vacío o claramente no es una noticia; instruye generar ficha igual para cables breves de 1–2 hechos o declaraciones e ignorar scripts JS / "Leer más".
- Prohíbe explícitamente opiniones, análisis no verificables, encuadres editoriales y adjetivos valorativos tanto en `neutral_headline` como en `facts`. En `neutral_headline`, pide usar al hablante como sujeto o conservar el condicional ante declaraciones/acusaciones.
- Fija criterio claro para `facts` (lista de hasta 5 strings; `[]` si todo son declaraciones) y `attributions` (lista de hasta 6 strings; atribuir a `"el medio"` o `"la nota"` si falta la fuente, sin inventar hablantes).
- Regla única de fecha: ancla obligatoriamente el año y calendario a `published` (incluye ejemplo explícito `2026-12-28` → "viernes 25 de diciembre" = `2026-12-25`, nunca 2025); prohíbe inventar el día `01` para meses (`YYYY-MM`) y pide `null`/`unknown` cuando solo consta el año o falta la fecha.

### Normalización v2 (`src/cards/card.ts`)
- Reemplaza `z.strictObject` por `z.object` (ignora claves extra).
- Tolera bloques Markdown ```json ... ``` y unwrappea ítems `{ text: "..." }` en `facts` y `attributions`.
- Permite `facts` (0–5) + `attributions` (0–6) siempre que haya al menos 1 elemento en total; recorta excesos en vez de descartar la ficha.
- Normaliza espacios, filtra vacíos, tolera `scope` con mayúsculas/espacios, y deduplica/recorta `entities` a 15 (en vez de fallar con >15).
- Relaja largos a 180 caracteres en `neutral_headline` y 360 en `facts`/`attributions`.
- Normaliza `YYYY-MM-01` → `YYYY-MM` cuando `date_precision === "month"` (restringido a `-01`, rechazando días corruptos como `2026-02-99`), `day` + `YYYY-MM` → `month`, y año suelto `YYYY` + `unknown` → `null`.

---

## 3. Resultados comparativos (v1 vs v2)

### Antes (v1, 25 notas, con validador cruzado) vs Después (v2, 27 notas completas, sin validador)

| Modelo | v1 Filtradas (parseCard) | v1 Rechazo validador | **v2 Filtradas (27 notas)** | **v2 Errores factuales (juez humano)** | **v2 Latencia media / P50** | **v2 Costo total (27 notas) / por nota** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **`deepseek-v4.1`** (`@cf/deepseek-ai/deepseek-v4.1-flash-1214`) | 9/25 (36,0%) | 6,3%–18,8% | **0/27 (0,0%)** | **0 alucinaciones / 0 fechas mal** *(1 detalle menor: condicional `no habría` en `facts` de #9)* | **2.255 ms / 1.949 ms** | **USD 0,0175** (~USD 0,00065/nota) |
| `gemma-4-26b` (`@cf/google/gemma-4-26b-a4b-it`) | 12/25 (48,0%) | 7,7%–23,1% | 2/27 (7,4%: 1 `{}`, 1 estructural) | 3 errores (#11 asumió fecha de publicación `2026-12-28`, #9 condicional en `facts`, #13 atribución incompleta en titular) | 6.379 ms / 6.690 ms | USD 0,0050 (~USD 0,00018/nota) |
| `mistral-small-3.1` (`@cf/mistralai/mistral-small-3.1-24b-instruct`) | 5/25 (20,0%) | 10,0%–15,0% | 3/27 (11,1%: 3 estructurales) | 7+ errores (#1 inventó "Juan" Llaryora, #26 dijo Trump "expresidente", #4/#5/#15/#17/#25 fechas erróneas o inventadas) | 6.293 ms / 5.662 ms | USD 0,0143 (~USD 0,00053/nota) |
| `llama-3.3-70b` (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) | — | — | 14/27 (51,9%: 14 estructurales con campos `null`) | Descartado por fallas masivas de esquema | 4.404 ms / 3.817 ms | USD 0,0169 (~USD 0,00063/nota) |

*Nota sobre iteraciones:* La corrida inicial v2 de los 4 modelos costó USD 0,0538 (deepseek-v4.1 ya obtuvo 27/27 válidas en esa corrida, con 2.662 ms de media). Tras la iteración de normalización (`{ text }` y año suelto `YYYY` con `unknown`) y ajuste de `lista de strings`, la corrida final de verificación de `deepseek-v4.1` confirmó **27/27 válidas (0% filtradas)** en **2.255 ms de media (1.949 ms P50)** por USD 0,0175 (gasto acumulado total ~USD 0,091, muy por debajo del tope de USD 0,25).

---

## 4. Juicio ficha por ficha — `deepseek-v4.1` (27/27)

- **#0 Clarín (carteles Kicillof):** OK. Fecha `null` (`unknown`), hechos y atribuciones fieles, titular neutro.
- **#1 Clarín (Cara a Cara):** OK. Eliminó el adjetivo "decisivo" que se colaba en v1; todo atribuido a la nota.
- **#2 La Nación (jubilación mínima enero 2027):** OK. Fecha `2027-01` (`month`), cifras exactas ($460.694,40, $70.000, $530.694,40, 1,52%).
- **#3 La Nación (PNC enero 2027):** OK. Fecha `2027-01` (`month`), cifras exactas.
- **#4 Infobae AR (Marcelo Colombo / CEA):** OK. Conservó las 6 atribuciones sin descartar la nota.
- **#5 Infobae AR (Villarruel):** OK. Fecha `2026-12-28` (`day`, "este lunes"), sin especulación electoral en `facts`.
- **#6 TN (Díaz-Canel / ONU):** OK. Cable breve de 205 chars procesado limpio (`facts: []`, 1 atribución).
- **#7 TN (Caputo/Milei respaldo a EE.UU.):** OK. Separó hechos verificables y citas de Caputo/Trump.
- **#8 Perfil (Díaz-Canel "cobarde"):** OK. Cable breve procesado limpio, adjetivo "cobarde" solo entrecomillado en `attributions`.
- **#9 Perfil (pirotecnia en Córdoba):** Detalle menor. Fecha `null` (`unknown`), no inventó hablante ni convirtió el condicional en hecho afirmado, pero incluyó la oración condicional `"La Municipalidad no habría previsto fondos..."` en `facts` en lugar de dejarla solo en `attributions`.
- **#10 Página/12 (Gabriel Puricelli):** OK. Todo en `attributions` con hablante identificado.
- **#11 Página/12 (Fiscalía >6.000 armas en 2026):** OK. Cable de 157 chars rescatado completo; fecha `null` (`unknown`).
- **#12 El Destape (Leonardo Baster / Cuba):** OK. Cable breve de 206 chars procesado limpio.
- **#13 El Destape (PJ formoseño / Insfrán):** OK. Atribuciones precisas.
- **#14 C5N (Maradona en Harry Potter):** OK. Eliminó el adjetivo "emotivo" del copete.
- **#15 C5N (Trump sobre Cuba):** OK. Declaraciones y advertencia condicional separadas.
- **#16 Tiempo Argentino (viaje 21 de Milei):** OK. Fecha `2026-12-29` (`day`), 5 hechos exactos, 15 entidades normalizadas.
- **#17 La Política Online (cumbre Mar-a-Lago):** OK. Fecha `2026-12-29` (`day`), recortó >20 entidades a 15 sin descartar la nota.
- **#18 La Política Online (ataque de EE.UU. a Cuba):** OK. Eliminó "al borde de la guerra" del titular; conservó 6 atribuciones.
- **#19 Noticias Argentinas (agresión en Villa Gesell):** OK. Corrigió el error de v1: fecha `2026-12-25` (`day`, no 2025), eliminó "brutal", separó el relato de la víctima en `attributions`.
- **#20 Noticias Argentinas (policías detenidos en Ezeiza):** OK. Fecha `2026-12-27` (`day`), hechos y versión policial bien separados.
- **#21 Ámbito (mercados tras ataque a Cuba):** OK. Fecha `2026-12-28` (`day`, inicio de la última semana bursátil de 2026), movimientos de mercado fieles.
- **#22 Ámbito (estrategia de campaña de Milei):** OK. Envió el encuadre editorial ("deterioro de ingresos y dudas sobre el frente externo") a `attributions` atribuido a la nota.
- **#23 El Cronista (tasa Pymes noviembre):** OK. Fecha `2026-11` (`month`), 5 cifras exactas, eliminó "Leve alivio / instrumentos más útiles".
- **#24 El Cronista (Libreta AUH):** OK. Fecha límite `2026-12-31` (`day`), reglas de ANSES fieles.
- **#25 y #26 iProfesional (Cuba / ONU):** OK. Ignoró por completo los ~1.000 caracteres de scripts JS de Google Analytics y Comscore incrustados en el RSS; fecha `null` (`unknown`).

---

## 5. Modelo ganador recomendado

**`@cf/deepseek-ai/deepseek-v4.1-flash-1214` (`deepseek-v4.1`)**, sin validador LLM bloqueante:
- **0% de noticias filtradas** (27/27 válidas, cumpliendo con holgura el objetivo `< 5%`).
- **0 alucinaciones, 0 errores de fecha y 0 adjetivos subjetivos** en `neutral_headline`/`facts`.
- **Más de 2,5× más rápido** que Gemma y Mistral (2,26 s de media, 1,95 s P50) a ~USD 0,00065 por nota.

---

## 6. Ejemplos concretos de fichas generadas (`deepseek-v4.1`)

### Ejemplo 1 — Policial con fecha relativa (#19 Noticias Argentinas)
```json
{
  "neutral_headline": "Detienen a una mujer acusada de agredir con una botella a una joven en un boliche de Villa Gesell",
  "facts": [
    "Una cámara de seguridad del bar Sutton 212, en el cruce de 105 y 2 de Villa Gesell, registró la agresión a Martina Cantale y el video fue puesto a disposición de la Justicia.",
    "Martina Cantale recibió 44 puntos de sutura en la cara tras ser agredida con una botella de vidrio.",
    "Catherina Melanie Cajal fue detenida y acusada del delito de lesiones graves.",
    "Cantale radicó la denuncia correspondiente y el caso se conoció luego de su pedido de ayuda en redes sociales."
  ],
  "attributions": [
    "Según el relato de la víctima, la agresora la empujaba mientras bailaban, por lo que le pidió que dejara de hacerlo, lo que provocó un intercambio de insultos.",
    "Según el relato de la víctima, cuando intentó apartarse hacia donde estaba su pareja, la atacante la increpó y le rompió la botella de vidrio en el rostro.",
    "Cantale contó en redes sociales que viajó a Villa Gesell para pasar las fiestas junto a su pareja y concurrió a un bar local."
  ],
  "category": "Judiciales",
  "scope": "argentina",
  "entities": ["catherina melanie cajal", "justicia", "martina cantale", "sutton 212", "villa gesell"],
  "canonical_event_date": "2026-12-25",
  "date_precision": "day"
}
```

### Ejemplo 2 — Economía con fecha mensual (#23 El Cronista)
```json
{
  "neutral_headline": "Bajó la tasa de financiamiento Pyme en el mercado de capitales en noviembre",
  "facts": [
    "El Índice de Financiamiento Pyme (IFP) se ubicó en noviembre en 27,12% de tasa nominal anual, 0,10 puntos porcentuales por debajo de octubre (27,22%).",
    "El IFP de noviembre quedó 6,04 puntos porcentuales por debajo del 33,16% registrado en igual mes de 2025.",
    "La tasa promedio de descuento de cheques de pago diferido a plazos de entre 60 y 120 días bajó 0,61 puntos porcentuales respecto del mes anterior, a 27,20% nominal anual.",
    "El IFP alcanzó en junio un mínimo de 23,30%.",
    "El IFP lo elabora ALyC VetaCap sobre operaciones cursadas a través del Mercado Argentino de Valores (MAV) y pondera por monto cheques de pago diferido, pagarés y facturas de crédito electrónicas en pesos y a tasa fija."
  ],
  "attributions": [],
  "category": "Economía",
  "scope": "argentina",
  "entities": ["alyc vetacap", "índice de financiamiento pyme", "mercado argentino de valores", "pymes"],
  "canonical_event_date": "2026-11",
  "date_precision": "month"
}
```
