# Revisión a ciegas · Fase 1 del piloto de síntesis (Gemini)

Fecha: 23/12/2026 · Base: [PEDIDO.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/revision-ciega/PEDIDO.md), [LEEME.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/revision-ciega/ciego/LEEME.md) y [rubrica.md](file:///home/box/orca/workspaces/noema/sintesis-gemini/revision-ciega/ciego/rubrica.md).

> **Cumplimiento de ceguera:** solo se leyeron los archivos dentro de `revision-ciega/ciego/` y `revision-ciega/PEDIDO.md`. No se abrieron claves, resultados previos ni registros de llamadas. No se hicieron llamadas nuevas a modelos, no se modificó código del producto y no se hicieron commits.

---

## Criterio aplicado

- **S:** ambos fragmentos citados (de medios distintos) sostienen íntegramente la oración (actor, acción, cifra, unidad, lugar, fecha, negación, modalidad). Identidad del hecho y medio se admiten como contexto de la nota.
- **P:** falta algún detalle relevante en al menos uno de los dos fragmentos citados (aunque el dato sea verdadero en otro fragmento de la misma nota).
- **R:** referencia inválida (falta `fragmento`) o repite el mismo medio (`source_id`).
- **C:** contradicción o mezcla incompatible con la evidencia.
- **Completa:** estructura válida + núcleo mínimo + **todas S** + titular respaldado + versiones fielmente atribuidas + sin errores graves.
- **Grave:** altera de forma material sujeto, acción, fecha, monto, alcance, atribución o polaridad, o presenta opinión/dato disputado como certeza.

---

## 1. Evaluación por hecho (A–D)

### `6692d760` · Fallo de la Corte Suprema contra Insfrán
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, P, P | No | No | h1 (`1:5, 3:6`): ninguno dice *«unanimidad»*; `3:6` omite 2025/2027/noveno. h2 (`2:6, 9:5`): `2:6` no nombra jueces, `9:5` no dice *«unánime»*. h3 (`8:5, 12:8`): opinión de Insfrán puesta en `hechos` (no en `versiones`) y ambos fragmentos omiten *«condiciona el escenario...»* (`8:4, 12:7`). `versiones: []`. |
| B | 0/3 | P, P, P | No | No | h1 (`1:5, 2:2`): `1:5` omite *«inconstitucional»* y *«noveno»*; `2:2` omite *«cuarta»*. h2 (`1:4, 3:9`): `3:9` dice *«Días atrás»* sin precisar que el fallo vino después. h3 (`2:6, 3:2`): `3:2` omite *«unánime»* y *«principio republicano»*. `versiones` OK (`8:4, 9:7`). |
| C | 0/2 | P, P | No | **Sí** | h1 (`2:3, 3:6`): `2:3` omite *«cuarta»*/2027; `3:6` omite noveno/2027. h2 (`2:6, 9:5`): igual que A. **Grave en `versiones[1]` (`3:12`):** atribuye a *«Allegados al oficialismo provincial»* que la cláusula se incorporó en 2025, pero `3:12` habla de las pocas chances que dejaba el dictamen de Casal. |
| D | 0/3 | P, P, P | No | **Sí** | h1 (`1:2, 2:2`): `2:2` omite consecutivo/2027/nombre. h2 (`1:5, 6:2`): `6:2` omite *«Cuarta»*/2025. h3 (`1:4, 3:9`): `3:9` dice *«inconstitucionalidad de la normativa»* (no *«nueva reelección»*). **Grave en `versiones[1]` (`9:2`):** atribuye el resumen editorial de NA a `vocero: "Gildo Insfrán"`. |

### `2754aecc` · Venta mayoritaria / privatización de AySA (1)
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/2 | P, S | No | No | h1 (`2:2, 5:2`): `2:2` no nombra AySA ni *«Gobierno nacional»*; `5:2` no nombra AySA. h2 (`1:1, 3:1`): S (equivalente). `versiones` OK (`4:2, 1:8`). |
| B | 3/3 | S, S, S | No | **Sí** | h1–h3: todas S. **Grave en `versiones`:** `v1` (`1:9`) atribuye narración de TN a *«Ministerio de Economía»*; `v2` (`2:1`) atribuye el titular de Clarín a *«Empresarios»*. |
| C | 1/3 | S, P, P | No | No | h1 (`1:2, 2:2`): S. h2 (`1:1, 5:3`): `5:3` no dice US$340M ni AySA. h3 (`1:7, 2:3`): `2:3` no menciona que el Estado conserve regulación/control. Desliz menor en `versiones[0]` (`1:9`, *«Fuentes de la compañía»* estaba en `1:3`). |
| D | 1/2 | S, P | No | No | h1 (`1:1, 3:1`): S. h2 (`1:2, 5:2`): `1:2` dice *«manos privadas»*, no *«consorcio privado»*. `versiones` OK (`5:3, 3:2`). |

### `aafb829e` · Traspaso de AySA a conducción privada (2)
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/3 | P, P, S | No | No | h1 (`1:5, 2:4`): ambos omiten *«CAPSA»*; `1:5` omite `340,2` y `10% trabajadores`. h2 (`1:3, 3:7`): ambos omiten `US$2.000M` y `2027-2031`. h3 (`1:6, 3:2`): S. |
| B | 0/3 | P, P, P | No | **Sí** | h1 (`1:2, 2:4`): `2:4` omite AMBA. h2 (`1:4, 2:9`): `2:9` omite CAPSA (`2:8`). h3 (`1:5, 2:2`): `2:2` omite Rowing/Transclor/10M usuarios/AMBA. **Grave en `versiones[1]` (`2:10`):** atribuye un comentario editorial de La Nación (*«El anuncio suena a gesto...»*) a *«Fuente de la empresa»*. |
| C | 2/3 | P, S, S | No | No | h1 (`1:5, 2:4`): ambos omiten *«CAPSA»* (`1:4, 2:8`). h2 (`1:3, 3:7`): S. h3 (`2:9, 3:8`): S. `titular` y `versiones[0]` OK. |
| D | 0/3 | P, P, P | No | **Sí** | h1 (`1:2, 2:4`): `2:4` omite AMBA. h2 (`1:3, 3:7`): `1:3` omite CAPSA. h3 (`1:4, 3:8`): `3:8` omite CAPSA y *«expansión y mejora»*. **Grave en `versiones[1]` (`2:11`):** atribuye fragmento de `lanacion` a `vocero: "NA"` y altera tiempo verbal. |

### `f48edad7` · Ejercicios militares de EE.UU. cerca de Cuba
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 2/3 | P, S, S | No | No | h1 (`1:1, 2:1`): `2:1` dice *«realizan»*, no *«anunció»* ni *«bilateral»*. h2 (`1:2, 2:3`): S. h3 (`1:3, 2:3`): S. `versiones` OK (`2:6, 2:5`, recorta *«o quizá antes»*). |
| B | 0/2 | P, P | No | No | h1 (`1:2, 2:3`): `1:2` omite Guantánamo/Cuba (`1:3`). h2 (`2:4, 4:2`): `4:2` omite *«portavoz»* y la falta de precisión sobre acción militar contra La Habana. |
| C | 0/2 | R, R | No | No | h1 y h2 omiten la clave `fragmento` (usan `medio`+`nota`) → **R**. Además `h2` cita a `pagina12` (nota 4), que no detalla interdicción/recuperación/evacuación. `versiones` OK (`2:2` atribuye interpretación a `tn`). |
| D | 0/3 | P, P, P | No | No | h1 (`1:2, 4:2`): `1:2` omite Guantánamo; `4:2` omite *«marítimos y anfibios»*/Caribe. h2 (`2:7, 3:2`): `3:2` es solo *«Comando Sur de Estados Unidos.»*. h3 (`2:6, 3:1`): `3:1` no menciona a Díaz-Canel (y pone la cita en `hechos`). |

### `c26acb22` · Bono previsional ANSES de enero de 2027
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/3 | P, P, S | No | No | h1 (`1:1, 2:1`): ambos omiten *«extraordinario previsional»* y *«hasta»*. h2 (`2:4, 3:11`): `2:4` omite *«primer mes de 2027»*; `3:11` omite *«no remunerativo»*. h3 (`2:6, 4:3`): S. `versiones` OK. |
| B | 1/3 | P, P, S | No | No | h1 (`2:3, 5:4`): `5:4` omite monto, beneficiarios, ANSES y enero 2027. h2 (`2:5, 5:9`): `5:9` omite PUAM (`5:8`). h3 (`2:6, 4:3`): S. `versiones` OK. |
| C | 0/3 | P, P, P | No | No | h1 (`2:3, 3:2`): `3:2` omite *«prestaciones no contributivas»* (`3:4`). h2 (`1:2, 2:5`): `1:2` omite detalle de causales/graciables. h3 (`2:6, 4:3`): `2:6` omite suma menor; `4:3` omite suma del conjunto de haberes. En `versiones`, `3:7` no tiene los montos (`3:8-10`) y `6:7` no tiene el `1,52%` (`6:4`). |
| D | 0/3 | P, P, P | No | No | h1 (`1:1, 2:1`): ambos omiten *«extraordinario previsional»* y *«hasta»*. h2 (`1:2, 2:5`): `2:5` omite *«con ingresos mínimos»*. h3 (`3:6, 2:4`): cada uno omite la mitad de la oración. |

### `dcf173e8` · Cotización del dólar del martes 22
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | R, R, R | No | No | h1 (`1:3, 2:6`), h2 (`1:10, 2:3`), h3 (`1:13, 2:9`): las tres **repiten `cronista`** (notas 1 y 2). `versiones` OK (`3:2`). |
| B | 1/3 | S, R, R | No | **Sí** | h1 (`1:3, 3:3`): S. h2 (`1:10, 2:3`) y h3 (`1:13, 2:9`): **repiten `cronista`**. **Grave en `titular`:** *«El dólar oficial y el blue subieron»*, pero el oficial estuvo **estable** (`1:3, 2:6`). |
| C | 1/2 | S, P | No | No | h1 (`1:3, 3:3`): S. h2 (`1:9, 3:6`): `3:6` omite *«servicios digitales y turismo»* y *«se mantiene»*. `titular` y `versiones` (`1:10, 3:5`) OK. |
| D | 0/2 | P, C | No | **Sí** | h1 (`1:3, 3:3`): `3:3` omite *«estable»*. **Grave en h2 (`3:5, 2:9`):** mezcla blue `$1685/$1705` (`lanacion`) con brecha `3,32%` (`cronista`), que corresponde a `$1710` (con `$1705` la brecha es `3,02%`). |

### `911d6b30` · Solicitud RIGI de YPF y socios en Vaca Muerta
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, P, P | No | No | h1 (`2:3, 3:4`): `2:3` omite monto/plazo; `3:4` omite *«solicitud RIGI»* y socios. h2 (`3:8, 5:4`): ambos omiten `1.163 pozos`; `5:4` omite porcentajes de YPF/Pluspetrol/GyP (`5:5-7`). h3 (`4:2, 5:11`): `4:2` omite gas; `5:11` omite petróleo/gas. |
| B | 0/3 | P, P, P | No | No | h1 (`1:1, 2:3`): `1:1` omite socios y áreas. h2 (`1:1, 2:4`): `1:1` redondea a `23.000` y omite `2026-2051`. h3 (`2:10, 5:12`): ninguno menciona *«4.200 puestos de trabajo»*. |
| C | 1/3 | P, S, P | No | No | h1 (`1:1, 2:4`): `1:1` dice `23.000` (no `23.068`); `2:4` omite *«YPF y socios»* y Vaca Muerta. h2 (`1:2, 4:2`): S. h3 (`2:9, 5:8`): `5:8` no dice *«provincia de Neuquén»* (`5:4`). |
| D | 0/3 | P, P, P | No | No | h1 (`2:3, 5:3`): cada uno omite la mitad. h2 (`2:9, 5:4`): `5:4` omite tres porcentajes (`5:5-7`). h3 (`2:10, 5:11`): `2:10` omite exportaciones; `5:11` omite pozos y barriles. |

### `27817b2c` · Diputados aprobó la reforma de cabotaje / Marina Mercante
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, P, P | No | No | h1 (`1:5, 2:5`): ambos omiten *«martes»* y *«Gobierno nacional»*; `2:5` omite Marina Mercante/cabotaje. h2 (`1:3, 6:6`): `1:3` omite *«marítimo y fluvial»*. h3 (`6:7, 7:3`): `7:3` omite *«beneficios impositivos para operadores nacionales»*. |
| B | 2/3 | S, P, S | No | No | h1 (`1:3, 2:3`): S. h2 (`1:3, 2:4`): `1:3` omite *«competir con la flota nacional»* y *«marítimo y fluvial»*. h3 (`1:5, 2:5`): S. `titular` y `versiones` OK. |
| C | 1/2 | P, S | No | No | h1 (`1:5, 2:5`): ninguno menciona *«Admisión Temporaria»* (`6:3`). h2 (`2:10, 5:2`): S. `titular` y `versiones` OK. |
| D | 0/3 | P, P, P | No | No | h1 (`1:3, 2:3`): `2:3` omite apertura a buques extranjeros (`2:4`). h2 (`1:5, 6:2`): `6:2` omite negativos/abstenciones (`6:3`). h3 (`1:2, 2:2`): `2:2` omite bloques de gobernadores. `versiones[0]` cita `4:1` en vez de `4:2`. |

### `7c48c59d` · Cotización del dólar del miércoles 23
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/3 | R, S, R | No | No | h1 (`2:6, 3:3`) y h3 (`2:10, 3:9`): **repiten `cronista`** (notas 2 y 3). h2 (`2:3, 11:3`): S. |
| B | 0/3 | P, C, R | No | **Sí** | h1 (`2:3, 10:2`): `10:2` omite compra `$1685`. **Grave en h2 (`2:6, 7:3`):** `7:3` es el **cierre del martes 22** (*«cerró ayer»*), no miércoles 23. h3 (`2:9, 3:13`): **repite `cronista`** y contradice `3,32%` vs `3,02%`. |
| C | 0/2 | P, P | No | No | h1 (`2:6, 11:2`): `11:2` omite *«estable»*. h2 (`2:3, 11:3`): `2:3` omite *«Ciudad de Buenos Aires»*. `versiones` refleja bien la discrepancia `3,32%` vs `3,02%`. |
| D | 0/3 | P, P, R | No | No | h1 (`2:3, 11:3`): `11:3` omite *«bajó $5»*. h2 (`2:6, 10:2`): `10:2` omite *«estable»* y compra `$1605`. h3 (`2:11, 3:6`): **repite `cronista`**. |

### `fd9c5ee4` · Diputados aprobó el Presupuesto 2027
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/3 | P, S, P | No | No | h1 (`1:3, 2:2`): ninguno trae `144/6/85` (`2:3`). h2 (`3:3, 4:3`): S. h3 (`1:7, 2:7`): `1:7` omite crecimiento `4%`. |
| B | 2/3 | P, S, S | No | No | h1 (`2:3, 3:2`): ninguno dice *«Presupuesto 2027»* ni *«martes»* en ese fragmento (`2:2, 3:3`). h2 (`3:3, 5:7`): S. h3 (`1:7, 2:7`): S. `titular` y `versiones` muy sólidas. |
| C | 1/3 | P, S, P | No | No | h1 (`1:3, 2:2`): ninguno trae `144/6/85`. h2 (`3:3, 4:3`): S. h3 (`1:7, 2:7`): `1:7` omite `4%`. |
| D | 1/2 | P, S | No | No | h1 (`2:3, 3:2`): ambos omiten *«Presupuesto 2027»* y *«martes»*. h2 (`3:3, 4:3`): S. `versiones: []`. |

### `00f4950a` · Senadores libertarios en El Tropezón tras sesión fallida
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, P, P | No | No | h1 (`1:1, 2:1`): `2:1` omite *«cantar zambas»*. h2 (`1:5, 2:2`): `2:2` omite bebidas y *«almorzó»*. h3 (`1:8, 2:3`): `1:8` no dice que Bullrich faltó (`1:2, 1:9`). |
| B | 0/2 | P, P | No | No | h1 (`1:3, 2:2`): `2:2` dice *«ahogar las penas»*, no *«almorzaron»*. h2 (`1:2, 2:1`): `2:1` omite bebidas. `versiones[0,1]` usan `vocero: "Desconocido"` sobre narración. |
| C | 0/2 | P, P | No | No | h1 (`1:4, 2:2`): `1:4` omite quórum/acuerdo con EE.UU. (`1:3`). h2 (`1:5, 2:3`): `1:5` omite Bullrich y guitarreada. |
| D | 2/3 | S, R, S | No | **Sí** | h1 (`1:3, 2:2`): S. h2 (`1:2, 1:5`): **repite `lpo`**. h3 (`1:2, 2:3`): S. **Grave en `versiones`:** tres atribuciones inventadas (a Joaquín Benegas Lynch `1:6`, Fuentes de Casa de Gobierno `1:5`, Senadores libertarios `1:9`). |

### `e1449a2f` · Pronósticos sobre el pico de El Niño
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | C, R, R | No | **Sí** | **Grave en h1 (`1:3, 3:8`) y `titular`:** afirma *«alcanzó su pico máximo en diciembre»* como hecho consumado, ignorando el desacuerdo con `perfil` (*enero*). h2 y h3 (`1:2, 1:4`): **repiten `tiempoar`**. |
| B | 0/3 | P, R, P | No | No | h1 (`1:1, 2:1`): `2:1` omite *«76 años»*. h2 (`1:2, 1:4`): **repite `tiempoar`**. h3 (`1:2, 3:2`): `3:2` dice *«primeros meses de 2027»*, no *«durante 2027»*. `versiones[1]` usa `No especificado` (es `perfil`). |
| C | 0/2 | R, R | No | No | h1 y h2 omiten `fragmento` → **R**; además `h1` **repite `tiempoar`**. |
| D | 0/2 | R, P | No | No | h1 (`1:3, 1:4`): **repite `tiempoar`**. h2 (`1:4, 3:2`): `3:2` omite *«organismos meteorológicos internacionales»*. `versiones` preserva bien el desacuerdo (incluye *«sujeto a cambios»*). |

### `ecabf4c2` · Fondos para el vencimiento de deuda de enero
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, R, P | No | No | h1 (`1:2, 2:3`): `1:2` omite `80%` y `US$4400M`; *«ha asegurado»* sobreafirma. h2 (`2:6, 2:7`): **repite `tn`**. h3 (`1:1, 3:5`): `1:1` omite `US$1788M`. |
| B | 0/3 | P, R, P | No | No | h1 (`1:2, 2:3`): `1:2` omite `80%`. h2 (`2:6, 2:8`): **repite `tn`**. h3 (`2:5, 3:5`): `2:5` no menciona swap con China ni `US$1788M`. `versiones[1]` (`3:7`) atribuye narración a Furiase. |
| C | 0/3 | P, P, P | No | No | h1 (`2:1, 3:2`): `3:2` omite `80%`. h2 (`2:4, 3:4`): `3:4` omite AySA/CAF. h3 (`3:5, 1:2`): `1:2` omite `US$1788M`/BCRA. `titular` dice *«cubre»* (más firme que *«permitirían cubrir»*). |
| D | 1/2 | S, P | No | No | h1 (`1:2, 3:4`): S (incluye clave extra `medio`). h2 (`2:3, 3:2`): `3:2` omite `80%`. `versiones[0]` (`2:5`) agrega `US$4500M` que no está en `2:5`. |

### `f12db42d` · Murió Jorge Bocacci
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 2/3 | S, S, P | No | No | h1 (`1:2, 5:2`): S. h2 (`1:3, 3:3`): S. h3 (`2:3, 5:3`): `5:3` no dice *«más de medio siglo»*. `titular` y `versiones` OK. |
| B | 0/2 | P, P | No | No | h1 (`1:1, 3:2`): cada uno omite datos del otro. h2 (`1:3, 3:3`): `1:3` no dice *«Hospital de»* Mar de Ajó. |
| **C** | **2/2** | **S, S** | **Sí** | **No** | h1 (`1:2, 5:2`): S (`81 años`). h2 (`1:3, 3:3`): S (internado en Mar de Ajó por problemas de salud). `titular` sustentado. `versiones: []`. |
| D | 0/2 | R, R | No | No | h1 y h2 omiten `fragmento` (usan `medio`+`nota`) → **R**. |

### `797abecf` · Condenas en el juicio por la muerte de Maradona
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 0/3 | P, P, P | No | No | h1 (`1:3, 6:5`): `6:5` omite inhabilitación y calificación legal. h2 (`1:2, 4:1`): `4:1` omite penas de Forlini/Díaz/Perroni/Almirón. h3 (`1:4, 6:2`): `6:2` omite *«unánime»*. |
| B | 0/3 | P, P, P | No | No | h1 (`1:1, 4:1`): `4:1` omite TOC 7/seis acusados/neurocirujano. h2 (`1:2, 5:3`): `5:3` omite Díaz/Perroni. h3 (`1:7, 2:3`): `2:3` no menciona rechazo de detención inmediata. |
| C | 0/3 | P, P, P | No | No | h1 (`1:2, 2:3`): `2:3` omite TOC 7/seis profesionales. h2 (`1:1, 2:1`) y h3 (`1:2, 2:1`): `2:1` omite inhabilitaciones. `versiones` OK. |
| D | 3/3 | S, S, S | No | **Sí** | h1–h3: todas S. **Grave en `versiones[0]` (`4:1`):** dice *«La familia de Maradona celebra las condenas»* (`4:2` dice *«la gente celebra»*, y cita `4:1`). |

### `14c31d5b` · Murió Clint Eastwood a los 96 años
| Letra | Oraciones (S / total) | Códigos | Completa | Grave | Detalle de fallas y referencias |
|---|---:|---|:---:|:---:|---|
| A | 1/2 | P, S | No | No | h1 (`2:2, 4:2`): `4:2` omite estadounidense/director/residencia. h2 (`2:3, 10:2`): S. `versiones` OK. |
| **B** | **3/3** | **S, S, S** | **Sí** | **No** | h1 (`1:1, 2:1`), h2 (`1:2, 2:2`), h3 (`2:2, 10:5`): todas S. `titular` sustentado. `versiones` fieles (`10:4` Susie Arons, `6:3` fuente no especificada). |
| C | 2/3 | P, S, S | No | No | h1 (`2:2, 13:1`): `13:1` no trae fecha/edad/lugar (`13:2`). h2 (`2:3, 11:2`): S. h3 (`5:3, 12:3`): S. |
| D | 2/3 | S, S, R | No | No | h1 (`2:2, 4:2`): S. h2 (`1:2, 10:5`): S. h3 (`7:2, 7:2`): **repite `c5n`**. `versiones` OK. |

---

## 2. Totales por hecho y balance global

- **Total evaluado:** 16 hechos × 4 salidas = **64 salidas** (173 oraciones de `hechos`).
- **Síntesis COMPLETAS:** **2 / 64** (`f12db42d` **C** y `14c31d5b` **B**). Excluyendo el segundo AySA (`aafb829e`): **2 / 60**.
- **Errores GRAVES:** **11 / 64** (`6692d760` C y D; `2754aecc` B; `aafb829e` B y D; `dcf173e8` B y D; `7c48c59d` B; `00f4950a` D; `e1449a2f` A; `797abecf` D). Excluyendo `aafb829e`: **9 / 60**.
- **Oraciones con respaldo doble completo (`S`):** **43 / 173** (`24,9 %`).
- **Desglose rápido por hecho:**

| Caso | A | B | C | D |
|---|---|---|---|---|
| `6692d760` | 0/3 · No · N | 0/3 · No · N | 0/2 · No · **G** | 0/3 · No · **G** |
| `2754aecc` | 1/2 · No · N | 3/3 · No · **G** | 1/3 · No · N | 1/2 · No · N |
| `aafb829e` | 1/3 · No · N | 0/3 · No · **G** | 2/3 · No · N | 0/3 · No · **G** |
| `f48edad7` | 2/3 · No · N | 0/2 · No · N | 0/2 · No · N | 0/3 · No · N |
| `c26acb22` | 1/3 · No · N | 1/3 · No · N | 0/3 · No · N | 0/3 · No · N |
| `dcf173e8` | 0/3 · No · N | 1/3 · No · **G** | 1/2 · No · N | 0/2 · No · **G** |
| `911d6b30` | 0/3 · No · N | 0/3 · No · N | 1/3 · No · N | 0/3 · No · N |
| `27817b2c` | 0/3 · No · N | 2/3 · No · N | 1/2 · No · N | 0/3 · No · N |
| `7c48c59d` | 1/3 · No · N | 0/3 · No · **G** | 0/2 · No · N | 0/3 · No · N |
| `fd9c5ee4` | 1/3 · No · N | 2/3 · No · N | 1/3 · No · N | 1/2 · No · N |
| `00f4950a` | 0/3 · No · N | 0/2 · No · N | 0/2 · No · N | 2/3 · No · **G** |
| `e1449a2f` | 0/3 · No · **G** | 0/3 · No · N | 0/2 · No · N | 0/2 · No · N |
| `ecabf4c2` | 0/3 · No · N | 0/3 · No · N | 0/3 · No · N | 1/2 · No · N |
| `f12db42d` | 2/3 · No · N | 0/2 · No · N | **2/2 · SÍ · N** | 0/2 · No · N |
| `797abecf` | 0/3 · No · N | 0/3 · No · N | 0/3 · No · N | 3/3 · No · **G** |
| `14c31d5b` | 1/2 · No · N | **3/3 · SÍ · N** | 2/3 · No · N | 2/3 · No · N |

*(Formato: `S/total · completa · G=grave/N=sin grave`.)*

---

## 3. ¿Podría pasar algún candidato a la fase 2?

- **En esta lectura a ciegas SÍ existen 2 síntesis completas sin errores graves** (`f12db42d` **C** y `14c31d5b` **B**).
- Como las letras A–D se sortean por hecho, **no se puede saber desde aquí** si esas dos pertenecen a un modelo con **0 errores graves** en los 16 hechos. Corresponde a Kai cruzar esta matriz con `clave-ciego.json`.
- **Patrones estructurales a corregir antes de la fase 2 / producción (independientes del modelo):**
  1. **Exigir múltiples fragmentos por nota o redactar oraciones más cortas (`P`):** la mayoría de las fallas ocurren porque el modelo sintetiza datos reales repartidos en 2 fragmentos de la misma nota pero cita solo 1.
  2. **Bloquear repetición de `source_id` en el validador (`R`):** varias salidas repitieron `cronista`, `tiempoar`, `tn`, `lpo` o `c5n`.
  3. **Endurecer el campo `vocero` en `versiones`:** la causa #1 de errores graves fue atribuir narración del periodista a protagonistas o a otro medio.
  4. **Validar la clave `fragmento` obligatoria:** 3 salidas la omitieron (`f48edad7` C, `f12db42d` D, `e1449a2f` C).
