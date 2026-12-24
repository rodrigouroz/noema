# Noema · Segunda simulación de descarte por pieza

**14 de 64 síntesis fieles con el titular original, en 9 de 16 hechos.** El código preseleccionó 30. Tras leer cada una contra las notas, descarté 16. Publicar todas las preseleccionadas habría dejado pasar una incompleta por cada dos aproximadamente. En las 30 no encontré una distorsión material inequívoca ni contradicciones irresueltas entre versiones. Hay diferencias atribuidas y casos límite que detallo abajo. Esto mide solo la síntesis. La publicación real requiere también las fichas.

| Modelo | Pasan código /16 | Fieles /16 | Intentos fieles | Graves / contradicciones entre versiones |
|---|---:|---:|---|---|
| Gemma | 7 | 5 | 5, 21, 28, 34, 63 | 0 / 0 |
| Llama | 10 | 4 | 7, 13, 58, 61 | 0 / 0 |
| DeepSeek | 7 | 3 | 17, 59, 62 | 0 / 0 |
| Mistral | 6 | 2 | 3, 6 | 0 / 0 |
| Total | 30 | 14 | 14/30 candidatas (46,7 %) | 0 / 0 |

Los nueve grupos cubiertos son Insfrán, primera venta de AySA, Cuba, bono previsional, dólar del martes, YPF, dólar del miércoles, Maradona y Eastwood. El segundo grupo de AySA, Senado, El Niño y deuda quedaron sin candidatas. Cabotaje, Presupuesto y Bocacci tuvieron candidatas pero ninguna íntegramente fiel. Se cuentan los 16 grupos originales, incluidos los dos del mismo traspaso.

## Reproducción

Conservé [la primera versión](verificador-astra.py) para reproducir el cruce anterior. La [segunda](verificador2-astra.py) funciona con Python 3.10 o posterior y la biblioteca estándar. Desde la raíz:

```sh
python3 -B verificador2-astra.py
python3 -B verificador2-astra.py --leer
python3 -B verificador2-astra.py --json
python3 -B verificador2-astra.py --individual
```

El primer comando lista intento, caso, modelo, índices de hechos y versiones retenidos y señal de candidatura. El segundo muestra las candidatas y las evidencias, imprimiendo cada pasaje una vez por caso. El tercero conserva el detalle de las 64, incluidos descartes y conflictos. El cuarto limita la misma lógica a un fragmento por nota. Los juicios editoriales de este informe se hicieron aparte. El programa solo lee [entradas](piloto-fase1/entradas.json), registro y crudos. No consulta listas de errores, claves, dictámenes ni identificadores de caso para puntuar.

**Regla de recuperación.** Para cada oración busco en todas las notas del grupo. Dentro de cada nota reúno los fragmentos que aportan términos, acciones, fechas y cantidades, incluido su título. Reduzco el conjunto conservando los indicios y la asociación local de cifra y sustantivo cuando existe. Recién después elijo dos notas de medios distintos. Nunca sumo dos notas de un medio para completar una evidencia. Para versiones mantengo el pasaje original y exijo medio exacto o voz presente con señal de atribución. Si la misma voz da valores incompatibles en textos muy próximos, retiro ambos. El titular original se confronta con los hechos retenidos. Sin retitulado, reescritura ni segunda poda manual.

**Qué prueba el código.** Normaliza cardinales, escalas, monedas, porcentajes y fechas. Busca indicios de negación, condicional, pronóstico y opinión. Exige los números y marcas temporales, familias de acción y una cobertura mínima de términos del 50 %. Los umbrales del conjunto de indicios son 66 % en hechos, 78 % en versiones y 60 % en el titular. Son filtros exploratorios. La correspondencia de cada dato con su actor, acción y modalidad se comprueba en la lectura siguiente. Los umbrales se ajustaron en este corpus conocido. No estiman rendimiento futuro.

Pasaron 94/173 hechos y 38/106 versiones antes de controlar el titular. Las 30 candidatas contienen 61 hechos y 19 versiones. Con un fragmento por nota y el mismo código pasan 15 candidatas. Es una comparación de la preselección, no de fidelidad. Los 11 del [primer cruce de Astra](CRUCE-astra.md) ya incluían lectura editorial. Los 48 de [Gemini](CRUCE-gemini.md) usaban otro filtro. Frente a mis 11, se sumaron 13, 17, 28, 59 y 63 y se perdieron 8 y 25 porque ahora sobreviven oraciones adicionales insuficientes.

Verifiqué la repetibilidad del JSON, la procedencia de los pasajes y los dos medios de cada pareja. Probé con datos sintéticos que dos notas incompletas del mismo medio no se unan, que sí se combinen dos fragmentos de una nota, y que se detecten un condicional, un pronóstico y valores contradictorios de una misma voz.

## Lectura manual de las 30 candidatas

Usé la [rúbrica de núcleos](piloto-fase1/rubrica.md) con la [nueva regla de evidencia](PEDIDO-REVISION2.md). H y V son índices conservados en orden, N indica presencia del núcleo y T si el titular se desprende del cuerpo. Las referencias son nota.fragmento dentro del grupo. El dictamen exige además que cada detalle conservado tenga respaldo y cada versión sea fiel. Una ausencia de evidencia doble no demuestra por sí sola falsedad.

| Intento | H / V | N | T | Fiel | Evidencia decisiva |
|---:|---|:---:|:---:|:---:|---|
| 2 | 12 / – | Sí | Sí | No | TN 1.8 trata un fallo de 2024. NA 9.5 no afirma unanimidad. La voz problemática ya no aparece. |
| 3 | 13 / – | Sí | Sí | Sí | TN 1.2 y NA 9.3 sostienen la prohibición en 2027. TN 1.4 y Tiempo 3.9 respaldan el dictamen previo. |
| 4 | 123 / – | Sí | Sí | No | Tiempo 3.11 expresa la opinión de Casal. No duplica el fundamento de la Corte que sí recoge LPO 2.6. |
| 5 | 12 / 12 | Sí | Sí | Sí | TN 1.2 y Clarín 2.1–2 acreditan el 90 %. TN 1.1 e iProfesional 3.1, el monto y destino. Ambas voces están identificadas. |
| 6 | 12 / 2 | Sí | Sí | Sí | TN 1.2 y Ámbito 5.1–2 sostienen el traspaso. El importe y el destino coinciden. Caputo figura en 1.8. |
| 7 | 12 / – | Sí | Sí | Sí | La venta, precio y porcentaje quedan corroborados. Se eliminan las dos voces sin sustento. |
| 8 | 12 / 12 | Sí | Sí | No | TN 1.6 menciona dos consorcios oferentes. Los pasajes elegidos no identifican al adjudicatario como consorcio, a diferencia de Ámbito 5.2. |
| 13 | 123 / 1 | Sí | Sí | Sí | Página/12 4.1–2 reúne ejercicios y confirmación del Comando Sur. Clarín 1.1–3 y TN 2.3 respaldan maniobras y lugar. Díaz-Canel figura en 2.6. |
| 17 | 12 / 2 | Sí | Sí | Sí | NA 2.3 y TN 3.2, 3.4 y 3.6 dan mes, tope y beneficiarios. Cronista 5.7–9 completa categorías. El 1,52 % queda como estimación atribuida. |
| 19 | 123 / 23 | Sí | Sí | No | TN 3.11 acredita ausencia de descuentos, pero no dice que sea no remunerativo. NA 2.4 sí lo dice. |
| 20 | 123 / – | Sí | Sí | No | NA 2.2, 2.4 y 2.6 sitúan el bono en enero sin decir que se pagará junto con los haberes, como dice TN 3.6. |
| 21 | 1 / 12 | Sí | Sí | Sí | Oficial coincidente en 3.5 y 1.3. El blue difiere entre Cronista 1.10 y La Nación 3.5. Se distinguen las dos fuentes y no se afirma un cierre común. |
| 23 | 1 / 12 | No | No | No | Falta el día exigido. La Nación 3.3 no califica de estable al oficial. El titular agrega una suba que no queda en el cuerpo. |
| 25 | 123 / – | Sí | Sí | No | TN 5.13 termina en «puestos de t». No confirma que los 4200 puestos sean directos como dice Cronista 2.2. |
| 26 | 123 / – | No | Sí | No | Conserva proyecto, inversión y proyecciones, pero omite que el acto fue solicitar adhesión al RIGI. |
| 28 | 1 / – | Sí | Sí | Sí | Cronista 2.3–4 y La Nación 3.3–4 unen solicitud, socios, áreas, monto y plazo sin dar por aprobada la adhesión. |
| 29 | 13 / 12 | Sí | No | No | Las notas hablan de cabotaje, pero el cuerpo conservado solo nombra Marina Mercante y los votos. El titular amplía ese cuerpo. |
| 30 | 12 / 23 | Sí | Sí | No | V2 coloca bajo «gremios marítimos» tanto el objetivo oficial como la objeción sindical. Perfil 5.3 distingue los dos sujetos. Es una atribución imprecisa, sin invertir sus posiciones. |
| 32 | 12 / 2 | Sí | No | No | La apertura y los votos quedan documentados. El titular incorpora a Sturzenegger sin que aparezca en las oraciones retenidas. |
| 33 | 12 / – | Sí | Sí | No | TN 11.2 no acredita estabilidad y Cronista 2.3 no indica la ciudad. Se retiraron las dos brechas incompatibles. |
| 34 | 12 / – | Sí | Sí | Sí | TN 11.1–3 y Cronista 2.3 y 2.6 respaldan los precios del miércoles. El titular solo da el oficial. |
| 39 | 12 / 2 | Sí | Sí | No | TN 4.1 y 4.4 y Perfil 9.1 y 9.3 acreditan aprobación y votos. LPO 5.7 da 9,3 billones en total. TN 4.3 permite la lectura de aumento, insuficiente para duplicarla. V2 omite el cambio de voto posterior de 4.9. |
| 53 | 1 / – | Sí | Sí | No | Perfil 4.1 respalda muerte, edad y programa. No menciona el tango que sí aparece en Clarín 1.1. |
| 56 | 1 / – | Sí | Sí | No | Mismo límite en Perfil 4.1. La oración conservada agrega la difusión del tango en radio. |
| 57 | 13 / – | Sí | Sí | No | TN 4.1–2 respalda la prisión de Cosachov, pero no los nueve años de inhabilitación de Tiempo 1.5. En H1 el seis de 1.3 y 1.8 refiere a tiempo, no a acusados. |
| 58 | 12 / – | Sí | Sí | Sí | Tiempo 1.3 y 1.5 y TN 4.1–2 identifican condenados y penas. Se eliminó el supuesto festejo familiar. |
| 59 | 1 / – | Sí | Sí | Sí | Tiempo 1.1–3 identifica seis acusados, tribunal y pena de Luque. TN 4.1–2 coincide. |
| 61 | 123 / – | Sí | Sí | Sí | C5N 1.1–2, TN 2.1–2 y Cronista 10.5 sostienen edad, confirmación y lugar. No queda una causa atribuida a la vocera. |
| 62 | 12 / – | Sí | Sí | Sí | TN 2.2 y El Destape 4.2 dan edad y estado. Cronista 10.5 y C5N 3.3 confirman la portavoz. |
| 63 | 12 / – | Sí | Sí | Sí | Perfil 12.1–2 y Cronista 10.3–5 sostienen muerte, residencia y edad. Cronista 10.2 y TN 2.3 confirman más de seis décadas. |

**Controles importantes.** En 55 la oración «murió a los 81» sí pasa con Clarín 1.1–2 y Perfil 4.1. La salida completa cae porque el titular agrega el programa que ya no figura en el cuerpo. En 39 comprobé también por separado que TN 2.2–3 y Tiempo 3.2–3 bastan para la aprobación con votos sin agregar el martes. En 33 y 35 el algoritmo detecta y elimina ambas versiones de la misma voz con cifras incompatibles, sin distinguir el tema por nombre. En 21 la discrepancia queda atribuida a dos fuentes distintas. No conté un desacuerdo expuesto como si fuera una contradicción del redactor.

## Diseño común propuesto

1. **Generar con todas las notas de la revisión.** Empezaría por Gemma por costo y cobertura observada, sin declararlo ganador con 16 casos. Pedir una entradilla autónoma, detalles separables y versiones solo cuando aporten algo. Cada afirmación lleva dos grupos de evidencia, cada grupo con una nota y sus fragmentos, incluidos títulos citados expresamente.
2. **Verificar y podar por dato.** Exigir dos medios, vincular cada cantidad a su unidad, actor, acción y fecha, conservar modalidad y buscar pasajes alternativos dentro del hecho. Ante dos versiones incompatibles de una misma fuente sin momento distinguible, bloquear ese dato. Si es central, bloquear la síntesis. Reservar la voz personal para evidencia explícita y separar narrador de protagonista.
3. **Revisar el texto exacto después de podar.** El código solo preselecciona. Probaría DeepSeek en sombra sobre lo que pasa, con todas las notas para buscar conflictos y motivos por pieza. No le permitiría levantar rechazos deterministas. Hasta medirlo en casos inéditos, revisión editorial de candidatas. Si solo falla el titular, derivarlo de la entradilla validada. Si falta núcleo o persiste ambigüedad, una reparación dirigida y nueva verificación integral. Estas recuperaciones no se sumaron a las 14.
4. **Publicar una edición completa.** Mantener D1, seis colas y fichas en paralelo. Activar atómicamente solo la revisión vigente con síntesis aprobada y una ficha por cada nota exacta, con tono, encuadre y subjetividades. Sin edición compatible, ocultar hechos de tres o más medios. Antes de automatizar, exigir cero graves y contradicciones aceptados, todas las aceptadas fieles y al menos 14/16 completas de una misma configuración. Confirmar luego en casos inéditos.
