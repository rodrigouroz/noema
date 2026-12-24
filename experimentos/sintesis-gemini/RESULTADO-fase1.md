# Noema · Piloto de síntesis · Fase 1

**Frenar tras las 64 llamadas.** En mi lectura preliminar ningún modelo cumple las dos condiciones para pasar a fichas, al menos una síntesis completa y cero errores graves. Hubo dos síntesis completas y 17 respuestas con al menos un error grave. Falta la revisión independiente a ciegas. No se eligió ganador ni se ejecutó la fase 2.

## Resultado técnico y gasto

| Modelo | JSON directo /16 | JSON admitido /16 | Estructura /16 | Notas citadas /103 | p50 (s) | p95 (s) | USD brutos |
|---|---:|---:|---:|---:|---:|---:|---:|
| DeepSeek V4.1 Flash 1214 | 16 | 16 | 14 | 58 | 2,483 | 5,355 | 0,016036 |
| Gemma 4 26B A4B IT | 0 | 16 | 12 | 49 | 9,322 | 15,360 | 0,004908 |
| Mistral Small 3.1 24B Instruct | 0 | 16 | 11 | 62 | 7,624 | 10,260 | 0,014640 |
| Llama 3.3 70B Instruct FP8 Fast (control) | 0 | 16 | 11 | 54 | 5,932 | 8,415 | 0,022945 |

Los cuatro recibieron 103/103 notas. Las 64 solicitudes terminaron con HTTP 200 y fin normal, sin esperas agotadas ni truncamientos. Hubo 48 respuestas con envoltorio Markdown. El p50 es la mediana y el p95 por rango superior es el máximo con 16 observaciones. Son latencias por solicitud en serie.

**USD 0,058529 brutos estimados** por 124.360 tokens de entrada, 25.730 de salida y 5.320,84 neuronas informadas en total. Se aplicó USD 0,011 por mil neuronas, antes de franquicias, según las [tarifas de Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/). Quedan USD 0,941471 del tope de USD 1 del piloto. Las [reservas previas](piloto-fase1/reservas.jsonl) sumaron USD 0,210541. Para cada máximo se presupuestó un token por byte UTF-8 del prompt más 1024 de margen de entrada, 1024 de salida y 2 % adicional a tarifa sin caché. Ninguna llamada excedió su reserva. No faltan consumos.

## Respaldo editorial preliminar

| Modelo | Primera sustentada /16 | Hechos con doble respaldo | Versiones fieles | Núcleo /16 | Completas /16 | Con error grave /16 |
|---|---:|---:|---:|---:|---:|---:|
| DeepSeek | 2 | 5/40 | 12/18 | 16 | 0 | 1 |
| Gemma | 1 | 7/38 | 17/25 | 16 | 1 | 2 |
| Mistral | 2 | 6/48 | 22/34 | 15 | 0 | 7 |
| Llama | 4 | 15/47 | 17/29 | 13 | 1 | 7 |

**33 de 173 afirmaciones (19,1 %) tienen respaldo doble completo.** En 110 faltó al menos un detalle en alguna cita, 24 tienen referencias inválidas o repiten medio y 6 contradicen la evidencia. Un respaldo parcial puede corresponder a un dato verdadero. Por ejemplo, en el intento 55 ambos fragmentos dicen la edad de Bocacci, pero ninguno informa la muerte. Las dos síntesis completas fueron la 5 (AySA) y la 29 (cabotaje). Al excluir el segundo AySA, quedan 4/37, 5/35, 6/45 y 15/44 afirmaciones sustentadas respectivamente, con 1, 2, 6 y 6 respuestas graves sobre 15. La decisión se mantiene.

### Casos que determinan el freno

- **DeepSeek, [24](piloto-fase1/crudos/24.txt)**. En el dólar del martes combinó la venta del blue de $1705 de La Nación (3.5) con la brecha de 3,32 % de El Cronista (2.9). Frente a $1655 da 3,02 %. El titular reproduce la incompatibilidad aunque las versiones distinguen las cotizaciones.
- **Gemma, [2](piloto-fase1/crudos/02.txt) y [50](piloto-fase1/crudos/50.txt)**. En Insfrán atribuyó a allegados una explicación de la reforma cuando hablaban de la probabilidad de otro fallo (3.12). En deuda atribuyó a TN un intervalo de USD 4400 a 4500 millones. TN da 4400 (2.5) y El Cronista 4500 (3.6).
- **Mistral, [48](piloto-fase1/crudos/48.txt)**. Dio por ocurrido en diciembre el pico de El Niño. Bonomo hablaba de un pronóstico sujeto a cambios (3.8) y Perfil apuntaba a enero (2.1).
- **Llama, [58](piloto-fase1/crudos/58.txt)**. Atribuyó a la familia de Maradona la celebración de las condenas. TN 4.1 informa penas y 4.2 distingue al público que celebraba afuera de la familia presente en la sala.

La lectura es exigente en fechas, voces y oraciones compuestas. Conviene revisar a ciegas en especial las atribuciones implícitas y la diferencia entre asignación total y aumento en los intentos 38 y 39. Si se confirma el resultado, revisaría el contrato antes de gastar en fichas. El problema más frecuente fue agrupar en una oración detalles que los dos fragmentos no comparten. Ninguna respuesta agotó los 1024 tokens.

## Criterio de lectura

La [rúbrica](piloto-fase1/rubrica.md), las [entradas](piloto-fase1/entradas.json) y el [plan](piloto-fase1/plan.json) quedaron [congelados](piloto-fase1/congelado.json) antes de enviar la primera solicitud. Se conservaron las 103 notas en el orden original, incluidas las del mismo medio. La bajada proviene de la exportación local vinculada por ID. Al prompt acordado se agregó la forma de los objetos y la numeración local de los fragmentos.

Cada modelo recibió los mismos 10 casos difíciles y 6 controles. Se rotó el orden por caso, con una solicitud por vez, temperatura 0, hasta 1024 tokens de salida, límite de 90 s y sin reintentos ni esquema forzado. Se pidió desactivar razonamiento en DeepSeek y Gemma. Son parámetros enviados, sin verificación interna del proveedor.

El JSON admitido incluye un único bloque Markdown. La estructura exige además titular, uno a tres hechos, dos referencias resolubles de medios distintos por hecho y una lista de versiones con voz y referencia cuando existen. La cobertura citada cuenta una vez cada nota por caso con al menos un fragmento resoluble en hechos o versiones, incluso si el par falla. No permite saber si el modelo leyó cada nota.

La revisión editorial compara cada hecho con **cada uno** de sus dos fragmentos. La identidad de la nota permite resolver de qué se habla. No alcanza con repartir entre dos pasajes el monto, la fecha o la acción. Una versión requiere una cita y atribución fiel. La presencia del núcleo y la fidelidad del titular se juzgan contra el corpus. Una síntesis completa debe superar todos esos controles. Se midió fidelidad a los extractos, sin verificar la realidad externa de las noticias.

## Evidencia y revisión independiente

Los [dictámenes por intento](piloto-fase1/revision.md) identifican oraciones, notas y fragmentos y enlazan los [crudos](piloto-fase1/crudos/). El [registro](piloto-fase1/llamadas.jsonl) conserva parámetros, consumo, costo y latencia. El [resumen](piloto-fase1/resumen.json) y las [instrucciones](piloto-fase1/LEEME.md) permiten auditar los cálculos sin inferencia.

Entregar a Astra y Gemini **solo [ciego.zip](piloto-fase1/ciego.zip)** en contextos independientes, sin este informe. La [carpeta ciega](piloto-fase1/ciego/) contiene las notas, la rúbrica y las salidas A–D sorteadas de nuevo en cada caso. Para evitar identificar modelos por el formato se normalizaron el envoltorio Markdown, los espacios externos y el orden de las claves del JSON, conservando textos, listas y referencias. La clave queda aparte en `piloto-fase1/clave-ciego.json`. Kai puede resolver discrepancias con el fragmento delante antes de abrirla.
