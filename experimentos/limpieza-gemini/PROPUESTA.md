# Propuesta: auditoría estructurada por ítem (sin citas de fragmentos) + regla determinista

Fecha: 23/12/2026  
Trabajo sobre: [piloto-simple](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-simple/RESULTADO.md) y [piloto-limpieza](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-limpieza/RESULTADO.md).  
Prueba nueva: [evidencia/piloto-auditoria](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-auditoria/) ([ejecutar.py](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-auditoria/ejecutar.py), [analizar.py](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-auditoria/analizar.py), [llamadas.jsonl](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-auditoria/llamadas.jsonl), `crudos/`).  
No se modificó código del producto, no se hizo deploy, no se publicó y solo se usó Workers AI.

## Diagnóstico: por qué falló la segunda pasada de `piloto-limpieza`

La segunda pasada pidió al modelo **reescribir el JSON entero en una sola salida libre** mientras aplicaba todas las reglas a la vez. Eso produjo dos fallas opuestas:
1. **Errores que pasaron de largo**: el modelo deja pasar verbos subjetivos o pronósticos en titulares (`celebran`, `alcanza su pico`), sujetos invertidos en `diferencias` (`[LPO] El fallo adelantó...`), o cláusulas secundarias de un solo medio dentro de oraciones mixtas (`junto con los haberes de ese mes`).
2. **Borrado de datos con respaldo de dos medios**: cuando un solo modelo duda si una oración completa tiene 2 medios, o cuando una oración combina un núcleo de 2 medios con un modificador de 1 medio (`Solís` + `"tercer mandato consecutivo"`, `gremios marítimos` + `"impacto en el empleo nacional"`), la reescritura libre **elimina la oración entera**.

## Qué probamos

**Auditoría por ítem numerado + decisión determinista en código**, sin pedir citas de fragmentos ni reescritura libre del JSON:

1. Se numeran explícitamente todos los ítems de la síntesis del pedido simple: `T` (titular), `C0..Cn` (oraciones de `comun`) y `D0..Dm` (`diferencias`).
2. Dos modelos independientes en Workers AI (**Gemma 4 26B** y **DeepSeek v4.1 Flash**, `temperature: 0`, `max_tokens: 3072`, thinking desactivado) reciben las notas completas y la síntesis numerada. **No reescriben la síntesis**: solo devuelven un veredicto JSON por ítem:
   - Para `T` y cada `Ci`:
     - `medios`: nombres exactos de medios distintos (tomados de la lista del caso) que confirman los datos de esa oración.
     - `estado`: `ok` | `parcial` | `solo_un_medio` | `conflicto` | `pronostico_o_opinion` | `sin_respaldo`.
     - `motivo` (máx. 15 palabras) y `correccion` (solo para `T` o `parcial`).
   - Para cada `Dj`:
     - `respaldado`: `true` / `false`.
     - `quien_corregido`, `texto_corregido` y `motivo` (solo si hay error factual, de sujeto o de atribución).
3. **Código determinista** decide qué queda (sin volver a dejarle el borrado al LLM):
   - Descarta cualquier nombre de medio en `medios` que no exista en las notas del caso.
   - **Titular (`T`)**: regla estricta; si cualquiera marca error (`estado != "ok"`), se corrige o se marca.
   - **Relato común (`comun`)**: regla conservadora de **unión de medios válidos**: una oración **no se borra** si la unión de `medios` entre Gemma y DeepSeek es `>= 2` (salvo que **ambos** marquen `conflicto`, `pronostico_o_opinion` o `sin_respaldo`).
   - **Diferencias (`diferencias`)**: aplica `quien_corregido` o `texto_corregido` cuando se detecta error factual o de sujeto; solo borra un ítem si **ambos** coinciden en `respaldado: false` sin corrección.

### Alcance de la corrida

- **26 síntesis** del pedido simple × **2 modelos** = **52 llamadas**:
  - Las **16 candidatas** de [piloto-simple/RESULTADO.md](file:///home/box/orca/workspaces/noema/limpieza-gemini/evidencia/piloto-simple/RESULTADO.md): `2, 5, 11, 14, 18, 21, 27, 30, 34, 40, 43, 47, 50, 56, 59, 63`.
  - Los **10 casos con errores conocidos**: `17, 22, 24, 33, 42, 45, 46, 48, 51, 60`.
- **52/52 HTTP 200**, `finish_reason: stop`, **0 errores de JSON**, **0 truncaciones**.

## Comparación directa contra las notas

### 1. Errores que `piloto-limpieza` dejó y esta auditoría SÍ corrigió

| Caso | Problema | Resultado en `piloto-auditoria` |
|---|---|---|
| Insfrán `n=02`, `D0` | `[LPO] El fallo adelantó que se firmaría esta semana.` (LPO dice *"que LPO adelantó se firmaría esta semana"*) | **Corregido por ambos.** DeepSeek: `"LPO adelantó que el fallo se firmaría esta semana."` Gemma: `"El medio adelantó que el fallo se firmaría esta semana."` |
| Senado `n=42`, `T` | Titular dice que *"celebran"* (no aparece en ninguna nota) | **Corregido por ambos** (`pronostico_o_opinion`). DeepSeek: *"Senadores de La Libertad Avanza se reúnen con tragos y música después de sesión fallida en el Senado"*. |
| El Niño `n=45`, `T` | Titular dice *"alcanza su pico máximo"* | **Corregido por ambos** (`pronostico_o_opinion`) a *"se aproxima a su pico máximo..."* |
| El Niño `n=46`, `T` | Titular dice *"alcanzará su pico máximo"* | **Corregido por ambos** (`pronostico_o_opinion`) a *"se aproxima a su pico..."* |
| El Niño `n=48`, `T` | Titular dice *"alcanza su pico de intensidad"* | **Corregido por DeepSeek** (`pronostico_o_opinion`) a *"se aproxima a su pico de intensidad..."*. *(Detalle de regla en `analizar.py`: priorizó la corrección `parcial` de Gemma sobre la de DeepSeek; en producción hay que priorizar `pronostico_o_opinion` / `sin_respaldo` por encima de `parcial`.)* |

### 2. Errores que `piloto-limpieza` ya corregía y esta auditoría también corrigió (+1 hallazgo nuevo)

| Caso | Resultado en `piloto-auditoria` |
|---|---|
| Deuda `n=51` | Bajó `C2` (`más del 80%`, solo TN). Gemma además corrigió el titular de *"activó"* a *"activaría"* (solo Cronista menciona el swap). |
| Maradona `n=60`, `D0` | Corrigió la inhabilitación de Cosachov de **diez** a **nueve** años (Tiempo Argentino dice nueve). |
| Dólar 22 `n=22` | DeepSeek corrigió `T` (*"oficial cotizó estable"*) y ambos bajaron `C1` (blue de El Cronista). |
| Dólar 22 `n=24` | Ambos bajaron `C1` (`$1705`, solo La Nación). |
| Dólar 23 `n=33` | Ambos bajaron las comparaciones de El Cronista (`C3`–`C6`). |
| **Hallazgo nuevo** — Deuda `n=50`, `D5` | La síntesis atribuía a **El Cronista** los depósitos del Tesoro por **US$1663 millones según Outlier**. Las notas confirman que ese dato está solo en **TN**. La auditoría corrigió `quien` de `cronista` a `tn`. |

### 3. Oraciones con respaldo de ≥2 medios que `piloto-limpieza` borró y esta auditoría CONSERVÓ

| Caso | Oración | Por qué sobrevivió |
|---|---|---|
| RIGI `n=27`, `C8` | US$44.000 millones (El Cronista y La Nación) | **Ambos** marcaron `estado: ok`, `medios: ["cronista", "lanacion"]`. |
| Presupuesto `n=40`, `C4` | Inflación proyectada de 18% (El Cronista y TN) | Gemma listó solo `["cronista"]`, pero **DeepSeek listó `["cronista", "tn"]` (`ok`)**. La regla de unión la conservó. |
| Maradona `n=59`, `C5` | Homicidio simple con dolo eventual (Tiempo Argentino, Página 12 y La Nación) | **Ambos** marcaron `estado: ok`, `medios: ["tiempoar", "pagina12"]`. |

### 4. Oraciones buenas que SE PERDIERON (bajas erróneas) y por qué

En las 16 candidatas hubo **3 bajas en `comun`** (de 67 oraciones totales):
1. **Cabotaje `n=30`, `C3`** (*"El proyecto ya tenía media sanción del Senado"*): solo lo dice El Cronista → **baja correcta**.
2. **Insfrán `n=02`, `C3`** (*"La decisión judicial también afecta al vicegobernador Eber Walter Solís, quien estaba habilitado por dicha cláusula para competir por un tercer mandato consecutivo."*): **baja injusta del núcleo**. Tanto **NA** como **Perfil** dicen que el fallo alcanza al vicegobernador Eber Solís; pero *"Walter"* y *"para competir por un tercer mandato consecutivo"* aparecen solo en NA. Ambos auditores fueron literales y marcaron `["na"]`.
3. **Cabotaje `n=30`, `C5`** (*"Los gremios marítimos rechazan la reforma por su impacto en el empleo nacional."*): **baja injusta del núcleo**. Tanto **El Cronista** (cuestionamientos/advertencias de los gremios marítimos) como **Perfil** (rechazan por su impacto en el empleo nacional) mencionan la postura de los gremios marítimos; pero *"por su impacto en el empleo nacional"* solo está en Perfil. Ambos marcaron `["perfil"]`.

### 5. Errores que QUEDARON sin detectar

- **Bono `n=17`, `C1`** (*"El bono se pagará en enero de 2027 junto con los haberes de ese mes"*): **quedó arriba**. Gemma marcó `ok` con `["na", "tn"]` y DeepSeek `ok` con `["na", "tn", "cronista"]`, aunque *"junto con los haberes del primer mes de 2027"* solo está en **TN**. Es el mismo patrón que `Solís` y `gremios` pero al revés: una **oración mixta** donde el hecho principal (*enero de 2027*) está en 3 medios y el agregado (*junto con los haberes*) solo en 1.
- **Dólar 22 `n=24`, `T` y Dólar 23 `n=33`, `T`**: aunque ambos bajaron la oración `C1` con `$1705`, ambos dejaron `$1705` en el **titular** (no incluido en el chequeo cruzado contra El Cronista).
- **Prioridad en `analizar.py` para `n=48`, `T`**: ambos detectaron problema en el titular de El Niño `n=48`, pero la regla simple del prototipo tomó la corrección `parcial` de Gemma (*"El Niño alcanza su pico de intensidad."*) en lugar de la `pronostico_o_opinion` de DeepSeek (*"El Niño se aproxima a su pico de intensidad..."*).

## Costo medido

| Etapa | Llamadas | Costo (USD) |
|---|---:|---:|
| Fase 1 previa (referencia en `piloto-limpieza/ejecutar.py`) | — | `0,058529` |
| `piloto-simple` (`llamadas.jsonl`) | 64 | `0,068810` |
| `piloto-limpieza` (`llamadas.jsonl`) | 128 | `0,095786` |
| **Subtotal previo** | — | **`0,223125`** |
| **`piloto-auditoria` — Gemma** (`llamadas.jsonl`) | 26 | `0,015527` |
| **`piloto-auditoria` — DeepSeek** (`llamadas.jsonl`) | 26 | `0,043902` |
| **Total `piloto-auditoria`** | **52** | **`0,059429`** |
| **Total acumulado del piloto** | — | **`0,282554`** |

Quedan **USD 0,717446** dentro del tope de USD 1,00.  
En uso normal (1 síntesis + auditoría doble por hecho):
- Síntesis (`piloto-simple` promedio): ~**USD 0,0011** / hecho.
- Auditoría doble (Gemma `USD 0,0006` + DeepSeek `USD 0,0017`): ~**USD 0,0023** / hecho.
- **Total estimado por hecho**: ~**USD 0,0034** (unos **USD 0,054** cada 16 hechos).

## Recomendación concreta para dejar una síntesis usable por hecho

Mantener el pedido simple (sin citas de fragmentos) y reemplazar la reescritura libre de `piloto-limpieza` por **auditoría estructurada por ítem + regla determinista en código**, con tres ajustes puntuales sobre lo probado:

1. **Nunca borrar en silencio una oración de `comun` que `union_m < 2`**: bajarla a `diferencias` atribuida al medio encontrado (ej. `[na]`, `[perfil]`), o recortarla conservando el núcleo común si el código detecta que sus entidades/cifras clave (ej. `Solis`, `gremios`) aparecen en `>= 2` medios distintos.
2. **Prioridad de corrección en titulares (`T`)**: ante desacuerdo entre auditores, priorizar `sin_respaldo` / `pronostico_o_opinion` / `conflicto` por sobre `parcial` / `solo_un_medio` (corrige el caso `El Niño n=48`).
3. **Reducir oraciones mixtas en origen (sin pedir citas)**: en el prompt de generación simple, pedir oraciones más cortas y atómicas en `comun` (una afirmación verificable por oración). Eso ataca directamente el único error residual (`junto con los haberes`) y las dos bajas injustas (`Solís`, `gremios`) al mismo tiempo.
