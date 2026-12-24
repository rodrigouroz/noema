# Control experimental de síntesis de Noema (determinista, sin LLM)

## Objetivo y alcance

Se probó un control determinista, sin llamar a Workers AI ni a ningún otro modelo, para verificar si cada oración del `titular` y de `comun` (y sus partes) aparece en al menos dos medios distintos en las notas fuente.

- **Salidas controladas:**
  - `/home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/resultados_auditados.json`
  - `/home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/crudos/` (generación atómica)
- **Notas fuente:** `/workspace/Projects/noema/piloto-simple/entradas.json`
- **Candidatas revisadas (17):** `2, 5, 11, 14, 17, 18, 21, 27, 30, 34, 40, 43, 47, 50, 56, 59, 63` (104 oraciones en `auditados`, 114 en `crudos`).
- **Script experimental:** [control_frases.py](file:///home/box/orca/workspaces/noema/frases-gemini/control_frases.py). No se tocó código del producto ni se hicieron commits/deploys.

---

## Regla probada

### Regla base (`v1`)

1. **Separación de notas:** divide `entradas.json[caso].prompt` por bloques `Medio: <slug>`.
2. **Normalización:** minúsculas y remoción de tildes (`á→a`, `í→i`, etc.).
3. **Tokenización:** palabras alfanuméricas conservando números con separadores de miles/decimales como un único token (`44.000`, `23.068`, `1,52`).
4. **Stopwords:** se descartan palabras vacías del español, **conservando `no`** porque la negación cambia el sentido (ej. `"no remunerativo"`).
5. **Partes verificadas por oración:**
   - **Números (`num_fallas`):** cada cifra debe aparecer en ≥ 2 medios distintos.
   - **Tokens de contenido (`tok_fallas`):** cada palabra de contenido debe aparecer en ≥ 2 medios distintos.
   - **Bigramas de contenido (`un_medio_bg`):** cada par consecutivo de tokens de contenido debe aparecer en ≥ 2 medios distintos (se reportan los que aparecen en exactamente 1 medio).

Si alguna parte aparece en `< 2` medios, la oración queda marcada.

### Variantes comparadas (`v2` y `v3`)

No se ajustó ninguna regla a mano para los casos conocidos. Se compararon dos extensiones generales:
- **`v2`:** `v1` + normalización de símbolos de moneda (`u$s`, `us$`, `usd`, `u$d` → `usd`; `$` → `pesos_sym`).
- **`v3`:** `v2` + stemming ligero de sufijos regulares en español (`-aciones`, `-amiento`, `-ando/-iendo`, `-ado/-ada`, `-es/-s`).

---

## Qué detectó en las 5 fallas conocidas (cotejadas contra `entradas.json`)

| Caso | Fuente / slot | Qué dice la nota | Resultado de `v1` | Evaluación |
|---|---|---|---|---|
| **Bono 18** (`c26acb22`) | `auditados` `C4`: *"El adicional tiene carácter no remunerativo y no estará sujeto a descuentos."* | `"no remunerativo"`: solo **NA**. `"no estará sujeto a descuentos"` / `"no será susceptible de descuentos"`: **NA** y **TN**. | Marca `'remunerativo'(na)`, `'no remunerativo'(na)`, `'caracter no'(na)` y también `'sujeto'(na)`, `'no sujeto'(na)`, `'sujeto descuentos'(na)`, `'adicional'(tn)`, `'tiene'(0)`. | **Detectó** `"no remunerativo"` (solo NA), pero **marcó de más** `"no estará sujeto a descuentos"` como solo NA por paráfrasis (`sujeto` vs `susceptible`). |
| **RIGI 27** (`911d6b30`) | `auditados` `C8`: *"Es la tercera solicitud de ingreso al RIGI que completa YPF."* | **La Nación** dice `"tercera iniciativa"` y `"completó las tres solicitudes de ingreso al RIGI"`. **Cronista** dice `"tercer proyecto"` (no usa `tercera` ni `ingreso`). | Marca `'tercera'(lanacion)`, `'ingreso'(lanacion)`, `'ingreso rigi'(lanacion)`, `'completa'(0)`. | **Detectó** el tramo exclusivo de La Nación. |
| **RIGI 27** (`911d6b30`) | `auditados` `C9`: *"En conjunto, las tres iniciativas representan inversiones por aproximadamente US$44.000 millones en un horizonte de 26 años."* | `44.000` está en **Cronista** (`u$s 44.000 millones`) y **La Nación** (`US$44.000 millones`). | **`NUM_FALLAS = []`** (aprueba `44.000`). Pero marca la oración por `'representan'(cronista)`, `'horizonte'(lanacion)` y bigramas (`'us 44.000'(lanacion)`, `'conjunto tres'(cronista)`, etc.). | **Dejó pasar el número** `44.000`, pero **marcó de más** la oración completa por redacción mixta y símbolo de moneda (`u$s` vs `US$`). |
| **Bono 17** (`c26acb22`) | `auditados` `C10`: *"El bono se pagará junto con los haberes de enero de 2027."* | `"junto con los haberes"`: solo **TN**. | `NUM_FALLAS = []`, `TOK_FALLAS = []`. **Bigramas:** marca `'junto haberes'(tn)` (y `'pagara junto'(cronista)`). | **Se le escapó a nivel token/número**; **lo detectó a nivel bigrama**. |
| **Solís** (`6692d760`, `n=2`) | No está en `titular`/`comun`; está en `diferencias` / `difs_cambios` (el auditor reasignó `quien` de `LPO` a `na`). | `Solis` y `Eber` están en **NA** y **Perfil** (`"Eber Walter Solis"` en NA, `"Eber Solis"` en Perfil). | En el chequeo de la oración de `diferencias`, `'solis'` y `'eber'` **no** fallan (2 medios), pero la oración se marcaría igual por `'alcanza'(na)`, `'walter'(na)`, `'habilitado'(na)`, `'tercer'(na)` y `'walter solis'(na)`. | El dato **Solís** se reconoce correctamente en 2 medios, pero la **oración entera** quedaría marcada por el resto de sus palabras exclusivas de NA. |
| **Gremios marítimos** (`27817b2c`, `n=30`) | `crudos/30.txt` `C6`: *"Los gremios marítimos rechazan la reforma por su impacto en el empleo nacional."* (en `auditados` ya había sido bajada a `comun_bajas`/`diferencias`). | `"gremios marítimos"`: **Cronista** y **Perfil**. `"empleo nacional"`: solo **Perfil**. | `'gremios maritimos'` **no** falla. Marca `'rechazan'(perfil)`, `'empleo'(perfil)`, `'impacto empleo'(perfil)`, `'empleo nacional'(perfil)`. | **Detectó** `"empleo nacional"` como solo Perfil sin marcar `"gremios marítimos"`. |

---

## Resumen numérico (`v1` vs `v2` vs `v3`)

| Variante | Fuente | Oraciones | `tok_o_num` | `bg_1m` | Unión (`tok_o_num \| bg_1m`) | Sin marca (`tok_o_num \| bg_1m`) |
|---|---|---:|---:|---:|---:|---:|
| `v1` (base) | `auditados` | 104 | 70 (67,3%) | 75 (72,1%) | **88 (84,6%)** | 16 (15,4%) |
| `v1` (base) | `crudos` | 114 | 80 (70,2%) | 85 (74,6%) | **98 (86,0%)** | 16 (14,0%) |
| `v2` (+ moneda) | `auditados` | 104 | 70 (67,3%) | 76 (73,1%) | **88 (84,6%)** | 16 (15,4%) |
| `v2` (+ moneda) | `crudos` | 114 | 80 (70,2%) | 86 (75,4%) | **98 (86,0%)** | 16 (14,0%) |
| `v3` (+ stemming) | `auditados` | 104 | 67 (64,4%) | 77 (74,0%) | **88 (84,6%)** | 16 (15,4%) |
| `v3` (+ stemming) | `crudos` | 114 | 77 (67,5%) | 87 (76,3%) | **98 (86,0%)** | 16 (14,0%) |

En `v1`, si además se cuentan bigramas de **0 medios**, las marcadas suben a **97/104 (93,3%)** en `auditados` y **107/114 (93,9%)** en `crudos`.

---

## Qué marcó de más (falsos positivos)

Exigir que cada palabra de contenido y cada bigrama aparezcan en ≥ 2 medios marca ~85% de las oraciones. Los patrones dominantes de falso positivo fueron:

1. **Paráfrasis y sinónimos periodísticos:**
   - `bono 18 C4`: `"sujeto a descuentos"` marcado como solo NA porque TN dice `"susceptible de descuentos"`.
   - `n=5 TITULAR/C2`: `"dólares"` marcado como 0 medios (las notas usan `u$s`, `US$`, `USD`).
   - Verbos/sustantivos neutrales del resumen (`postule`, `concretado`, `adquirio`, `monto`, `pagado`, `realiza`, `oficializado`, `produce`, `contexto`).
2. **Flexiones verbales y plurales:**
   - `n=17 C5` (`oficializado`), `n=27 C3` (`desarrollada`), `n=59 C1` (`condenado`), `n=50 C2` (`recursos`, `organismos`).
3. **Oraciones que sintetizan dos medios distintos con vocabulario mixto:**
   - `n=27 C9` (RIGI): combina `"representan"` (Cronista) y `"horizonte"` (La Nación), aunque `44.000` millones está en ambos.
   - `n=17 C5`: combina `"2026 publicado"` (NA) y `"publicado boletin"` (TN).
4. **Símbolos de moneda distintos:**
   - `n=27 C9` (`us 44.000` solo LN en `v1` porque Cronista escribe `u$s 44.000`).

---

## Qué se le escapó

- **A nivel token/número solo (`tok_o_num`):** se le escapó **`bono 17 C10`** (*"El bono se pagará junto con los haberes de enero de 2027"*), porque cada palabra individual (`bono`, `pagara`, `junto`, `haberes`, `enero`, `2027`) aparece en ≥ 2 medios. Solo fue capturado al exigir **bigramas de contenido** (`'junto haberes'(tn)`).
- **Límite estructural:** una regla puramente léxica no distingue entre *paráfrasis fiel de un hecho compartido* (`"no estará sujeto a descuentos"` vs `"no será susceptible de descuentos"`) y *dato exclusivo de un solo medio* (`"no remunerativo"` solo en NA).

---

## Qué otros casos cambia cada extensión (`v1 → v2 → v3`)

### `v1 → v2` (normalización de moneda)
- `n=5 TITULAR`: agrega `BG_1M` `'aysa 340'` al filtrar el token de moneda (empeora el detalle de bigramas).
- `n=27 TITULAR`: reemplaza `'rigi us'` por `'rigi 23.068'`.
- `n=27 C1`: elimina `'inversion us'`.
- `n=27 C7`: elimina `'us 52.325'`.
- `n=27 C9`: reemplaza `'us 44.000'` por `'aproximadamente 44.000'`.
- Ninguna oración cambia su resultado global de `tok_o_num | bg_1m`.

### `v2 → v3` (stemming ligero de sufijos)
Cambia el par `(flag_tok_o_num, bg_1m)` en **6 oraciones** (iguales en `auditados` y `crudos`):
- `n=17 C5`: `(True, True) → (False, True)` (`oficializado` deja de fallar; sigue marcada por `BG_1M`).
- `n=21 TITULAR`: `(False, False) → (False, True)` (**regresión**: aparece `'cotiz dolar'(tn)`).
- `n=27 C1`: `(False, True) → (False, False)` (**mejora**: queda limpia).
- `n=27 C3`: `(True, True) → (False, True)` (`desarrollada` deja de fallar; sigue marcada por `BG_1M`).
- `n=50 C2`: `(True, False) → (True, True)` (agrega `'organismo credito'(cronista)`).
- `n=59 C1`: `(True, True) → (False, True)` (`condenado` deja de fallar; sigue marcada por `BG_1M`).

---

## Conclusión

- Un control léxico determinista estricto (`v1` con tokens + números + bigramas) **detecta** las fallas conocidas (`no remunerativo`, `tercera solicitud`, `junto con los haberes`, `empleo nacional`) y **no** marca `44.000` ni `Solís` ni `gremios marítimos` como tokens de un solo medio.
- Pero **como filtro automático de bloqueo directo es demasiado agresivo**: marca ~85% de las oraciones por paráfrasis, sinónimos y flexiones. Sin distinguir paráfrasis de dato nuevo, sirve como **detector de señales / lista de revisión** (o para proteger cifras y negaciones), no como podador automático final de `comun`.

---

## Comando para repetirlo

```bash
python3 /home/box/orca/workspaces/noema/frases-gemini/control_frases.py --variant v1 --source ambos
```

Para ver la comparación exacta `v1 → v2 → v3`:

```bash
python3 /home/box/orca/workspaces/noema/frases-gemini/control_frases.py --compare --source ambos
```
