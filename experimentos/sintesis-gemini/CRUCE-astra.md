# Noema · Qué se salva al descartar por oración

**11 de 64 síntesis quedan fieles con el titular original.** La [fase 1 arbitrada](ARBITRAJE-kai.md) tenía una. El descarte con citas originales recupera cinco más. Buscar también en otras notas suma otras cinco. Ninguna de las 11 conserva una distorsión grave. Son síntesis aptas para la etapa de fichas. No se evaluaron fichas ni se habilitó publicación.

| Modelo | Graves iniciales corregidos | Fieles solo podando | Candidatas automáticas con búsqueda | Fieles con búsqueda | Intentos fieles | Graves finales |
|---|---:|---:|---:|---:|---|---:|
| DeepSeek | 1 | 2 | 2 | 2/16 | 8, 62 | 0 |
| Gemma | 2 | 1 | 3 | 3/16 | 5, 21, 34 | 0 |
| Llama | 6 | 3 | 5 | 3/16 | 7, 58, 61 | 0 |
| Mistral | 6 | 0 | 4 | 3/16 | 3, 6, 25 | 0 |
| Total | 15 | 6 | 14 | 11/64 | 7 hechos distintos | 0 |

## Qué se midió

Ejecutar desde la raíz con Python 3.10 o posterior. Solo se leen las [entradas congeladas](piloto-fase1/entradas.json), el registro y los crudos. El [verificador](verificador-astra.py) no consulta dictámenes, nombres de modelos para puntuar ni claves ciegas.

```sh
python3 -B verificador-astra.py --original
python3 -B verificador-astra.py --tabla
python3 -B verificador-astra.py --json
```

La primera variante limita cada hecho a los dos pasajes originales. La segunda muestra los índices conservados y la señal léxica del titular con búsqueda libre. La tercera incluye texto, puntajes, medio, nota y fragmento de cada candidato elegido. Sin opciones se ven las piezas conservadas con sus referencias. Ninguna variante inventa texto, corrige una voz ni regenera el titular.

- **Código.** Se comparan 173 hechos y 106 versiones. Para cada hecho se buscan dos pasajes de medios distintos, uno por medio, dentro del mismo caso. Se admiten otras notas incluso si la referencia original era inválida. Para versiones se conserva el pasaje original y se exige medio correcto o nombre y señal de atribución. Se normalizan moneda, miles, decimales, escalas, algunos cardinales y fechas. Probé equivalencias como USD 23.068 millones y US$23.068.000.000, 23/12/2026 y 23 de diciembre de 2026. Se mantienen separados 23.000 y 23.068 millones. Se filtran cifras ausentes, fechas, acciones y calificadores sensibles antes de medir coincidencia de términos. Cortes exploratorios de 0,53 para hechos, 0,70 para versiones y 0,55 para titular.
- **Resultado mecánico.** Con citas originales sobreviven 26 hechos y 44 versiones. Con búsqueda, 43 hechos y las mismas 44 versiones. De los 43, 21 cambian al menos una referencia. Solo 31 respuestas retienen algún hecho y 14 superan además el filtro del titular. Las versiones sueltas nunca se publican. El contraste de Kai marcaba salidas enteras, de modo que sus 33 marcas entre 49 sin grave no equivalen a 33 síntesis perdidas.
- **Lectura editorial separada.** Revisé el núcleo contra la [rúbrica](piloto-fase1/rubrica.md), el titular contra los hechos conservados y la fidelidad contra los pasajes seleccionados, con las reglas de Kai. No permití que un dato apareciera únicamente en el titular ni que dos fragmentos se repartieran una acción. No hubo otra ronda de poda manual para mejorar el resultado. Son juicios propios sobre casos vistos. Ajusté reglas y vocabulario mirando estos ejemplos. El resultado mide este corpus y no estima precisión futura.

## Dónde funciona y dónde falla

- **3, 7 y 58** pasan de graves a fieles. En 3 se quita la voz falsa y se acredita la prohibición de otro mandato en 2027 con TN 1.2 y NA 9.3. El fragmento original 2.2 omitía el año. En 7 bastó descartar ambas versiones y conservar H1 y H2. En 58 queda la condena de Luque sin adjudicar el festejo a la familia. El resto de los graves queda bloqueado.
- **6, 21, 25 y 34** completan las cinco recuperaciones por búsqueda junto con 3. En 34 se reemplaza la pareja de El Cronista por El Cronista 2.6 y TN 11.2. En 25 las solicitudes constan en 2.3 y 5.2, la inversión y el plazo en 3.4 y 2.4.
- **Tres falsos positivos entre las 14 candidatas.** En 20 el pasaje 5.3 limita el pago a menores ingresos y no respalda toda la caracterización del bono extraordinario previsional. En 29 el titular añade cabotaje a una oración que solo conserva la aprobación de Marina Mercante. En 32 el titular agrega a Sturzenegger y 2.3 no detalla la apertura a buques extranjeros. No son nuevos graves. Son fallas de suficiencia. El caso 29 es sensible al criterio de titular. Un titular reducido a H1 lo recuperaría en otra prueba.
- **Nueve casos sin una salida fiel entre los cuatro.** Segundo AySA (quedan inversión, plazos o autoridades), Cuba (13 conserva maniobras en el Caribe y Guantánamo, sin explicitar en el cuerpo la relación EE.UU.–Cuba), bono, cabotaje, Presupuesto (queda el monto universitario), Senado, El Niño, deuda y Bocacci (queda la internación). En 55 solo un medio combina fallecimiento y edad en el mismo pasaje. Hay que reescribir más corto. En 22 queda la cotización, pero el titular asegura una suba. En 36 se quitan el cierre anterior y la brecha conflictiva, pero el cuerpo ya no fecha la cotización. No se debe confundir un bloqueo del filtro con imposibilidad de escribir una síntesis.

## Diseño común que propongo

Coincido con [Gemini](SOLUCION-gemini.md) en empezar por afirmaciones atómicas y descartar localmente. Su dato de 14 salidas con medio repetido incluye la 47, que además omite fragmentos. Mi [primera solución](SOLUCION-astra.md) la había registrado solo por la clave faltante. La unión sigue siendo 16. Que un control marque las 15 respuestas graves no prueba que sepa localizar el error ni que todas las restantes sean publicables.

1. En la revisión congelada con todas las notas, generar con **Gemma** una entradilla y hasta dos oraciones independientes, cada una con dos medios y pasajes explícitos. Pedir discrepancias materiales y voces ancladas. Extraer identidad del título de la nota, exigir la acción en cada evidencia y conservar las cifras con su atributo, día, unidad y modalidad. Una lista de pasajes permite buscar el adecuado, sin convertir datos dispersos en corroboración.
2. Validar por pieza, buscar otras citas para hechos y eliminar versiones no respaldadas. No reasignar automáticamente una voz dudosa al medio. Si se pierde una discrepancia esencial, el núcleo o un antecedente, reparar una vez. Si solo falla el titular, derivarlo de la primera oración autónoma validada. Volver a comprobar el conjunto exacto.
3. **Cambio mi propuesta de segundo modelo obligatorio.** Hace falta verificación semántica, pero todavía no hay evidencia para confiarle el visto bueno a otro modelo. El código dejó pasar 3/14 incompletas. En el [ensayo anterior](PROPUESTA-astra.md#L81) el 70B aceptó afirmaciones sin doble respaldo y Mistral rechazó incluso ejemplos correctos. Empezaría con revisión editorial de las candidatas antes de publicar y probaría DeepSeek solo en sombra sobre las mismas piezas. No hay prueba de que haga falta en todas las solicitudes. Tampoco publicaría solo por superar un umbral léxico.
4. Conservar seis colas y D1. Verificación dentro de síntesis, fichas en paralelo por versión. Activar únicamente una edición vigente, con síntesis completa y una ficha válida por cada nota enlazada. Si falla la reparación, dejar revisión pendiente, sin bloquear otros hechos. Sin edición compatible, ocultar y devolver 404 para tres o más medios.
5. En la próxima prueba, comparar Gemma y DeepSeek como redactores con los mismos 16 casos y registrar por separado poda, cambio de cita, titular derivado y reparación. Revisar a ciegas las aceptadas y rechazadas. Para avanzar exigir cero graves aceptados, todas las aceptadas completas y al menos 14/16 completas tras una reparación. Medir el aporte del segundo modelo contra el mismo conjunto, incluidos falsos rechazos, costo y demora. Confirmar después en casos inéditos. El máximo actual de 3/16 por modelo no justifica elegir ganador.

## Anexo · Resultado por salida

H y V indican índices originales que pasan el código con búsqueda. Por ejemplo, 23 significa segunda y tercera. N y T son mi lectura de presencia del núcleo y respaldo del titular en el cuerpo superviviente, independientes de la fidelidad de cada detalle. G indica si subsiste una distorsión grave en lo habilitado, incluido el titular si pasa. Un titular rechazado se excluye y bloquea la salida. F exige además que cada pieza conservada esté sustentada. Un guion en H o V significa lista vacía. El registro completo de referencias se reproduce con `--json`.

| Intento | Caso | Modelo | H | V | N | T | G | F |
|---:|---|---|---|---|---|---|---|---|
| 1 | 6692d760 | DeepSeek | - | - | No | No | No | No |
| 2 | 6692d760 | Gemma | - | - | No | No | No | No |
| 3 | 6692d760 | Mistral | 1 | - | Sí | Sí | No | Sí |
| 4 | 6692d760 | Llama | - | - | No | No | No | No |
| 5 | 2754aecc | Gemma | 12 | 12 | Sí | Sí | No | Sí |
| 6 | 2754aecc | Mistral | 12 | 2 | Sí | Sí | No | Sí |
| 7 | 2754aecc | Llama | 12 | - | Sí | Sí | No | Sí |
| 8 | 2754aecc | DeepSeek | 1 | 12 | Sí | Sí | No | Sí |
| 9 | aafb829e | Mistral | 3 | 1 | No | No | No | No |
| 10 | aafb829e | Llama | 2 | 1 | No | No | No | No |
| 11 | aafb829e | DeepSeek | 3 | - | No | No | No | No |
| 12 | aafb829e | Gemma | 23 | 1 | No | No | No | No |
| 13 | f48edad7 | Llama | 23 | 1 | No | No | No | No |
| 14 | f48edad7 | DeepSeek | - | - | No | No | No | No |
| 15 | f48edad7 | Gemma | - | 12 | No | No | No | No |
| 16 | f48edad7 | Mistral | - | - | No | No | No | No |
| 17 | c26acb22 | DeepSeek | 2 | 2 | No | No | No | No |
| 18 | c26acb22 | Gemma | 23 | 2 | No | No | No | No |
| 19 | c26acb22 | Mistral | - | 23 | No | No | No | No |
| 20 | c26acb22 | Llama | 1 | - | Sí | Sí | No | No |
| 21 | dcf173e8 | Gemma | 1 | 12 | Sí | Sí | No | Sí |
| 22 | dcf173e8 | Mistral | 1 | - | Sí | No | No | No |
| 23 | dcf173e8 | Llama | - | 12 | No | No | No | No |
| 24 | dcf173e8 | DeepSeek | - | 12 | No | No | No | No |
| 25 | 911d6b30 | Mistral | 12 | - | Sí | Sí | No | Sí |
| 26 | 911d6b30 | Llama | 23 | - | No | No | No | No |
| 27 | 911d6b30 | DeepSeek | - | - | No | No | No | No |
| 28 | 911d6b30 | Gemma | - | - | No | No | No | No |
| 29 | 27817b2c | Llama | 1 | 12 | Sí | No | No | No |
| 30 | 27817b2c | DeepSeek | - | 23 | No | No | No | No |
| 31 | 27817b2c | Gemma | - | 3 | No | No | No | No |
| 32 | 27817b2c | Mistral | 12 | 2 | Sí | No | No | No |
| 33 | 7c48c59d | DeepSeek | - | 12 | No | No | No | No |
| 34 | 7c48c59d | Gemma | 1 | - | Sí | Sí | No | Sí |
| 35 | 7c48c59d | Mistral | - | 12 | No | No | No | No |
| 36 | 7c48c59d | Llama | 1 | 2 | No | No | No | No |
| 37 | fd9c5ee4 | Gemma | - | 2 | No | No | No | No |
| 38 | fd9c5ee4 | Mistral | 2 | - | No | No | No | No |
| 39 | fd9c5ee4 | Llama | 2 | 2 | No | No | No | No |
| 40 | fd9c5ee4 | DeepSeek | - | - | No | No | No | No |
| 41 | 00f4950a | Mistral | - | - | No | No | No | No |
| 42 | 00f4950a | Llama | - | 12 | No | No | No | No |
| 43 | 00f4950a | DeepSeek | - | - | No | No | No | No |
| 44 | 00f4950a | Gemma | - | 3 | No | No | No | No |
| 45 | e1449a2f | Llama | - | - | No | No | No | No |
| 46 | e1449a2f | DeepSeek | - | 2 | No | No | No | No |
| 47 | e1449a2f | Gemma | - | - | No | No | No | No |
| 48 | e1449a2f | Mistral | - | 1 | No | No | No | No |
| 49 | ecabf4c2 | DeepSeek | - | - | No | No | No | No |
| 50 | ecabf4c2 | Gemma | - | 2 | No | No | No | No |
| 51 | ecabf4c2 | Mistral | - | - | No | No | No | No |
| 52 | ecabf4c2 | Llama | - | - | No | No | No | No |
| 53 | f12db42d | Gemma | 2 | - | No | No | No | No |
| 54 | f12db42d | Mistral | 2 | 123 | No | No | No | No |
| 55 | f12db42d | Llama | 2 | - | No | No | No | No |
| 56 | f12db42d | DeepSeek | - | - | No | No | No | No |
| 57 | 797abecf | Mistral | - | - | No | No | No | No |
| 58 | 797abecf | Llama | 1 | - | Sí | Sí | No | Sí |
| 59 | 797abecf | DeepSeek | - | - | No | No | No | No |
| 60 | 797abecf | Gemma | - | - | No | No | No | No |
| 61 | 14c31d5b | Llama | 123 | - | Sí | Sí | No | Sí |
| 62 | 14c31d5b | DeepSeek | 12 | - | Sí | Sí | No | Sí |
| 63 | 14c31d5b | Gemma | 2 | - | No | No | No | No |
| 64 | 14c31d5b | Mistral | 3 | 2 | No | No | No | No |
