# Noema · Cómo verificar la síntesis antes de publicarla

**Elegiría Gemma para redactar desde la evidencia y DeepSeek para verificar el texto final de forma independiente.** Es una hipótesis para probar. Los datos descartan publicar directamente la salida de cualquiera de los cuatro modelos.

## 1. Recuento de las 64 salidas

La unidad es una respuesta completa. Solo pasó la 5. Para explicar las **63 fallidas** sin duplicarlas, asigné primero las distorsiones graves de [Kai](ARBITRAJE-kai.md), después las fallas estructurales y luego revisé los fragmentos de las mismas notas para las 40 restantes. Las proporciones son sobre 63, no sobre oraciones.

| Primer motivo aplicable | Salidas | Proporción |
|---|---:|---:|
| Distorsión material, incluida voz falsa o certeza inventada | 15 | 23,8 % |
| Estructura inválida sin gravedad adicional | 8 | 12,7 % |
| Al menos un dato de un hecho está en otra parte de la misma nota citada | 36 | 57,1 % |
| Respaldo insuficiente o atribución sin acreditar, sin ese hallazgo en los hechos | 4 | 6,3 % |

**Gravedad.** Nueve casos afectan atribuciones (2, 3, 7, 9, 10, 41, 50, 52, 58) y seis afectan cifras, tiempo o certeza (22, 24, 36, 45, 48, 51). Esto mide distorsiones respecto del corpus, sin comprobar la realidad externa. Hay una inconsistencia en el desglose. Los 11 graves de la [revisión ciega](REVISION-CIEGA-gemini.md) más 45, 50, 51 y 52, cruzados con la [clave](clave-ciego.json) y el [registro](piloto-fase1/llamadas.jsonl), dan DeepSeek 1, Gemma 2, Llama 6 y Mistral 6. El resumen de Kai dice 1, 2, 5 y 7. Conservo sus decisiones por intento, incluidos 38 y 39 sin gravedad. El total y el freno son iguales.

**Estructura.** En bruto fallan 16/64. Tres omiten la clave de fragmento (15, 47, 53) y 13 repiten medio en alguna pareja. Ocho de esos 13 ya son graves (22, 36, 41, 45, 48, 51, 52, 58). Quedan 15, 23, 34, 35, 46, 47, 53 y 62 en la segunda fila. Cero truncamientos o JSON ilegibles admitiendo un único bloque Markdown. Exigir JSON directo rechazaría 48 respuestas por envoltorio.

**Citas.** Volví a comparar las [oraciones y citas](piloto-fase1/revision.md) con las [entradas congeladas](piloto-fase1/entradas.json). Para reproducir el conteo, cada grupo indica intentos y un testigo por intento en formato nota.fragmento. El testigo aporta un dato que faltaba en el pasaje elegido para esa afirmación. No implica que toda la oración tenga doble respaldo ni que baste cambiar la cita para publicar.

| Caso | Intentos → dato localizado fuera de la cita |
|---|---|
| Insfrán | 1 → 8.4 escenario electoral, 4 → 3.3 unanimidad |
| AySA, venta | 6 → 5.1 precio, 8 → 1.6 y 1.9 consorcios y grupo oferente |
| AySA, conducción | 11 → 3.8 inversión, 12 → 2.8 CAPSA |
| Cuba | 13 → 2.3 comunicación del Ejército, 14 y 16 → 1.3 Guantánamo |
| Bono | 17 → 3.4 no contributivas, 18 → 5.8 PUAM, 19 y 20 → 2.3 enero y tope |
| Dólar martes | 21 → 3.5 fecha y cotización |
| YPF | 25 → 1.2 socios y áreas, 26 → 2.3 presentantes, 27 y 28 → 2.4 inversión y plazo |
| Cabotaje | 30 → 1.3 día, 32 → 6.3 escrutinio |
| Dólar miércoles | 33 → 11.1 fecha de la jornada de la segunda oración |
| Presupuesto | 37 y 40 → 2.2 aprobación y día, 38 y 39 → 2.3 votos |
| Senado | 42 → 1.2 local y ausencia, 43 → 1.8 quórum, 44 → 1.4 ubicación |
| Deuda | 49 → 3.6 vencimiento de enero |
| Bocacci | 54 y 55 → 1.1 y 5.1 muerte, 56 → 1.2 edad |
| Maradona | 57 → 1.3 inhabilitación, 59 y 60 → 1.4 tribunal |
| Eastwood | 64 → 13.2 lugar y edad |

Los cuatro restantes son 29 y 31 (competencia o alcance legal sin apoyo suficiente en las notas elegidas), 61 (voz) y 63 (residencia y voz). **La diferencia importa.** En 55 ambos pasajes dicen solo la edad y los titulares informan la muerte. En 16 recuperar Guantánamo deja todavía sin respaldo en El Destape los detalles de las maniobras. Contar los 36 como resueltos inflaría el resultado.

## 2. Una edición verificable

1. **Congelar y seleccionar.** Al tercer medio, D1 fija la revisión, ámbito y todas las versiones de nota. Numerar título, bajada y extracto por separado. El código propone pares de pasajes de medios distintos por coincidencias de actor, acción y valores, sin excluir ninguna nota del material que reciben los modelos. Guardar también cifras, negaciones y fechas discrepantes. Las fichas avanzan en paralelo.
2. **Redactar en una llamada.** Gemma 4 26B A4B IT sin razonamiento adicional recibe todas las notas. Consigna central «Elegí primero dos pasajes que afirmen la misma acción. Escribí en español argentino una entradilla objetiva y, si hay respaldo, una segunda oración. Conservá solo detalles que ambos sostienen. Separá las discrepancias relevantes con atribución. Titulá al final sin agregar información». Devolver texto fluido con referencias internas por oración. Cada hecho requiere dos referencias de medios distintos, con nota y fragmento obligatorios. El título de la fuente solo resuelve identidad salvo que se cite explícitamente como evidencia. Evitar listas de datos y voces decorativas.
3. **Control determinista.** Resolver referencias en servidor, rechazar índices inexistentes, mismo medio, salida incompleta y cifras, fechas, unidades o monedas incompatibles. Recalcular relaciones como la brecha del intento 24 cuando coincidan mercado y momento. En versiones, usar por defecto «según [medio]» con nombre derivado de la nota. Solo admitir vocero explícito en el propio pasaje. Las doce palabras coincidentes son una señal de revisión. La presencia de palabras no prueba el sentido.
4. **Verificación independiente.** DeepSeek V4.1 Flash 1214 sin razonamiento adicional recibe las notas completas y el texto exacto, sin justificación del redactor. En una llamada, devolver para cada oración dos juicios separados con evidencia literal, verificar cada versión contra su pasaje, cotejar el titular con lo aprobado y buscar conflictos u omisiones materiales en el resto. Exigir que cada pasaje sostenga por sí solo acción y detalles. El código comprueba literalidad, cobertura de todos los campos y unanimidad de los controles. Una duda bloquea. Ningún segundo modelo garantiza verdad.
5. **Una reparación como máximo.** Si otra cita de la misma nota respalda íntegramente la oración, sustituirla y verificar. En otro caso devolver a Gemma el motivo y pedir una versión más corta, conservando núcleo, incertidumbre y diferencias relevantes. Revalidar todo, incluido titular. En 55 se puede escribir «Murió Jorge Bocacci» citando ambos titulares y omitir la edad. Si persiste el fallo, dejar revisión visible con evidencia, sin publicación automática ni bucles. Registrar cada intento y reactivar ante nueva evidencia. Reservar capacidad de síntesis para los demás hechos.
6. **Publicación atómica.** Guardar por separado síntesis verificada y edición publicable. La cola de publicación comprueba revisión vigente, conjunto exacto de enlaces, síntesis verificada y una ficha válida de tono, encuadre y subjetividades por versión. Solo entonces activar en D1 la edición inmutable con síntesis arriba y todas las notas debajo. Ignorar resultados tardíos. Ante adiciones puede seguir la edición previa íntegra y compatible. Ante retiro o corrección invalidar la incompatible. Sin edición válida, ocultar los de tres o más medios y devolver 404. La bandeja nunca saltea controles.

## 3. Prueba y decisión

**Sin gasto.** Reproducir los controles sobre las 64 respuestas, sin alterar los originales. Exigir que detecten las 16 estructuras inválidas y conserven la 5. Preparar manualmente una versión mínima por caso con las mismas notas, señalando dónde resulta imposible, y congelar esas referencias antes de generar. Comparar primero sustitución de citas sin tocar texto y luego reducción de oraciones. Usar 29, 55 y 61 como pruebas de regresión y los 15 graves como negativos. Ninguna regla sintáctica obtiene crédito por rechazar un grave por casualidad.

**Prueba nueva mínima propuesta.** Primero desafiar al verificador con los 15 graves y la 5 en orden ciego, una llamada por salida. Frenar si deja pasar un grave o rechaza la 5. Después correr los 16 hechos originales con las 103 notas, 16 redacciones y hasta 16 verificaciones iniciales, más hasta 16 reparaciones y 16 verificaciones finales. **Máximo 80 llamadas**, en serie, temperatura cero, 1024 tokens de salida, 90 s, sin reintentos técnicos. Mantener los fallos en el denominador. No generar fichas en esta prueba.

Con los [costos de fase 1](RESULTADO-fase1.md), 32 llamadas Gemma y 48 DeepSeek a sus medias históricas suman USD 0,058. El verificador agrega texto y el consumo puede crecer. Propongo reservar hasta **USD 0,30** para la prueba, recalculando el máximo antes de cada envío y frenando si no cabe. Con lo ya gastado serían como máximo USD 0,359 del dólar. La prueba reemplazaría el siguiente paso del piloto y consumiría parte de sus llamadas pendientes.

**Éxito exploratorio fijado antes de correr.** Dos lectores independientes a ciegas y arbitraje de Kai. Exigir 15/15 graves históricos bloqueados, control positivo aceptado, cero graves aceptados nuevos y al menos 14/16 síntesis completas tras una reparación como máximo. Toda salida que el sistema habilite debe ser completa según Kai, con todas las oraciones S, titular sustentado, versiones fieles y núcleo presente. Una abstención cuenta como fallo de cobertura. Informar graves iniciales incluso si se corrigen, costo por completa, p95 y resultado sin el segundo AySA. Si falla, detener el pase a fichas. Si supera el umbral, validar después en 100 hechos inéditos con fichas y tiempos de edición. Este corpus ya conocido no acredita seguridad en producción.
