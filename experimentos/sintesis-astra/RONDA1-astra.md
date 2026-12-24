# Noema · Debate de diseño, ronda 1

**Posición de Astra para Gemini y Kai · 23/12/2026 · Incluye la ampliación de Rodrigo de las 11:27 ART.**

Propongo **un Worker con seis etapas independientes, trabajo persistente en D1 y dos disparadores programados**. Cada etapa se activa por un cambio de estado y puede reintentarse sola. Los disparadores dan tiempo de ejecución a las etapas. La síntesis tiene capacidad propia y la edición se publica de una vez. Probaría primero una generación conjunta de síntesis y fichas con reparación selectiva. Quedan abiertos el modelo y el transporte de los avisos.

Es una propuesta para acordar en la segunda ronda. No atribuyo a Gemini aceptación de los cambios. Esta ronda se limitó a lectura y debate. No ejecuté ensayos, inferencias ni verificaciones formales.

## 1. Base común y aportes que conservaría

Leí completos [los requisitos](REQUERIMIENTOS.md), [el diseño de Gemini](DISENO-gemini.md), [su propuesta de síntesis](PROPUESTA-gemini.md), [el diseño de Astra](DISENO-astra.md) y [su propuesta de síntesis](PROPUESTA-astra.md). Las referencias de línea corresponden a esas copias y al código `04c2a51`.

Ambos priorizamos la síntesis periodística basada en todas las notas, el recuento por medio distinto, la separación entre hechos comunes y versiones atribuidas, y la ficha de cada nota sin calificar al medio. Coincidimos en conservar Workers, D1, Workers AI, filtros de alcance, normalización de URL, BGE-M3 y el juez 70B como referencia de agrupado. También en reservar ejecución para síntesis, verificar la revisión al escribir, impedir que una falla transitoria borre una edición válida y cerrar el acceso público a pendientes.

- **De Gemini conservaría** los dos disparadores, la migración aditiva, el modelo configurable, la distinción entre vocero y medio, la prohibición de inferir omisiones y el ensayo de síntesis con fichas en una llamada. Su experimento 3 es la evidencia más directa sobre la página completa.
- **De Astra conservaría** la recuperación independiente por tarea, la antigüedad de la espera, la edición cerrada con miembros identificados, la corrección de hechos partidos y la revisión de cada afirmación contra los enlaces que efectivamente cita. Ese último control cambia la lectura de los resultados de ambos.

## Arquitectura desacoplada

Esta sección responde a la [ampliación de Rodrigo](ARQUITECTURA-rodrigo.md). El punto de partida es el disparador único de [wrangler.toml:8–9](wrangler.toml#L8) que ejecuta [runPipeline](src/index.ts#L261). El presupuesto compartido de [run.ts:16–21](src/pipeline/run.ts#L16) es de 90 s. En el ensayo de Gemini una síntesis válida de Insfrán tardó 106,4 s. Reservarle su propio turno resuelve esa competencia, y guardar el avance por etapa permite retomar las demás.

La arquitectura hexagonal define qué conoce el dominio. Los eventos definen qué trabajo se vuelve elegible. Cron y Queues deciden cuándo recibe ejecución. Se pueden combinar sin tener que desplegar seis servicios.

| Alternativa | Falla e aislamiento | Reintentos y recuperación | Costo y complejidad |
|---|---|---|---|
| Actual, una secuencia cada 15 min | Feeds, vectores, clasificación, agrupación, reparación y síntesis comparten reloj y lease. Un retraso inicial puede impedir llegar al final. | Backoff por feed y por hecho. Una caída interrumpe el resto de la corrida. Parte del pendiente sale de la consulta al cumplir 36 h. | 96 disparos diarios, sin mensajería. Pocas piezas, pero la espera y el consumo repetido quedan acoplados. Descartaría esta opción. |
| Dos procesos con bucles propios, como en Gemini | Ingesta cada 15 min y síntesis cada 5 min con leases separados. Protege redacción frente a feeds lentos. Dentro de ingesta todavía compiten clasificación y agrupado. Una ficha defectuosa puede obligar a rehacer el conjunto. | La consulta recupera hechos debidos. Hay que conservar la espera original y tratar las fallas parciales. Un lease de proceso vencido afecta a todo su lote. | 384 disparos diarios. Menor cambio inmediato, reutiliza la tabla de leases. Insuficiente por sí sola para aislar cada etapa. |
| Eventos y colas por etapa con puertos y adaptadores | Ingesta, clasificación, agrupado, síntesis, fichas y publicación tienen trabajos, vencimientos y cupos propios. Síntesis y fichas pueden completarse en cualquier orden. Un proveedor o D1 compartido siguen siendo dependencias comunes. | Cada trabajo guarda su resultado y habilita sucesores atómicamente. Un mensaje duplicado o tardío no repite una publicación. Hay que gestionar expiración, trabajos fallidos y recuperación. | Con colas lógicas en D1 se pagan lecturas y escrituras. Con Cloudflare Queues se agregan operaciones, notificaciones y conciliación. Más estados explícitos, menos recomputación y mejor diagnóstico. **Recomiendo esta opción de forma incremental.** |

**Cambio de posición.** Acepto de Gemini dos disparadores iniciales en lugar de mi despachador por minuto. Mantengo una cola lógica por etapa en una única tabla D1, con índice por etapa, disponibilidad y antigüedad. Un disparador atiende ingesta, clasificación y agrupado, el otro síntesis, fichas y publicación. Cada uno reparte cupos entre tareas ya disponibles desde el inicio, sin esperar que se vacíe la etapa anterior. Cada tarea confirma por separado. El fallo de una invocación todavía puede demorar sus trabajos hasta el próximo disparo. Esa es la limitación concreta que justificaría pasar a consumidores de Queues.

**Puertos y adaptadores.** El dominio decide identidad de nota, pertenencia, evidencia suficiente, validez de ficha y autorización de publicación. Los casos de uso dependen de puertos para leer fuentes, almacenar versiones y trabajos, obtener la hora, calcular vectores, juzgar coincidencias, redactar, analizar notas y leer ediciones. RSS, D1, Workers AI y el reloj de base son adaptadores de salida. Cron, consumidores de Queues y API son adaptadores de entrada. El dominio no recibe objetos de Cloudflare ni conoce prompts específicos de proveedor. Los adaptadores traducen a resultados tipados, incluyendo fallo recuperable, falta de evidencia y versión obsoleta.

**Eventos mínimos y quién responde**

| Cambio confirmado | Trabajo que habilita |
|---|---|
| Feed debido → nota nueva o modificada | Ingesta guarda la versión y habilita clasificación. Un duplicado exacto termina ahí. |
| Nota admitida | Agrupado obtiene o reutiliza el vector y decide con candidatos vigentes. Guarda el vector antes de reintentar al juez. |
| Membresía modificada y al menos tres medios | Congelar la edición y habilitar síntesis y fichas faltantes. El primer pedido puede satisfacer ambas tareas. Un solo dueño reclama ese pedido para evitar doble gasto. |
| Síntesis validada o ficha validada | Evaluar si la edición está completa. Si falta una pieza, conservar las válidas y programar solo la reparación necesaria. |
| Edición completa | Publicación comprueba vigencia, alcance y cobertura, y actualiza el puntero público una sola vez. |
| Corrección, baja, fusión o cambio de alcance | Invalidar ediciones incompatibles y generar una revisión nueva. Un agregado compatible permite conservar la edición anterior con su lista original. |

En D1, el evento puede materializarse directamente como una fila de trabajo sucesora en la misma transacción. Clave única por etapa, objeto, versión y política. Con Queues, esa fila sirve además como bandeja de salida. Enviar solo identificadores y revisión, confirmar el mensaje después de persistir el efecto, recuperar filas sin aviso y tolerar duplicados o desorden. Evitar dos políticas de reintento multiplicativas. D1 lleva el recuento de inferencias y el transporte reintenta la entrega. Un mensaje agotado pasa a una cola de fallos con alerta y recuperación explícita.

### Límites de Cloudflare y costo de aislar etapas

Documentación pública consultada para esta ronda. No verifiqué el plan contratado, sus consumos ni su configuración. Workers Paid es un supuesto del presupuesto de Gemini. Los límites son de plataforma, no objetivos internos.

| Servicio | Free | Paid | Consecuencia |
|---|---|---|---|
| [Workers y cron](https://developers.cloudflare.com/workers/platform/limits/) · [duración](https://developers.cloudflare.com/queues/platform/limits/) | 5 disparadores por cuenta, 10 ms de CPU por cron | 1.000 disparadores por cuenta. Para intervalos menores de una hora, 30 s de CPU por defecto ampliables a 5 min | Cron y consumidores tienen 15 min de tiempo de pared por invocación. Esperar red y consumir CPU son distintos. Dos cron caben en ambos cupos si están disponibles. Seis cron excederían Free. |
| [Queues, límites](https://developers.cloudflare.com/queues/platform/limits/) y [precio](https://developers.cloudflare.com/queues/platform/pricing/) | 10.000 operaciones diarias, retención fija de 24 h | Un millón de operaciones mensuales incluidas y USD 0,40 por millón adicional. Retención de 4 días por defecto, hasta 14 | Mensajes de hasta 128 KB, lotes de hasta 100 y hasta 250 invocaciones concurrentes por cola push. Limitar muy por debajo según capacidad de IA. Free puede perder un aviso antes de las 36 h editoriales. [Entrega al menos una vez](https://developers.cloudflare.com/queues/reference/delivery-guarantees/). |
| [D1, límites](https://developers.cloudflare.com/d1/platform/limits/) y [precio](https://developers.cloudflare.com/d1/platform/pricing/) | 50 consultas por invocación, 500 MB por base, 5 millones de filas leídas y 100.000 escritas al día | 1.000 consultas por invocación, 10 GB por base, 25.000 millones de filas leídas y 50 millones escritas al mes incluidas | Indexar vencimientos, evitar barridos completos y medir filas reales. La escritura sigue serializada por base. |
| [Durable Objects, precio](https://developers.cloudflare.com/durable-objects/platform/pricing/) y [límites](https://developers.cloudflare.com/durable-objects/platform/limits/) | Solo SQLite, 100.000 solicitudes y 13.000 GB-s por día | Un millón de solicitudes y 400.000 GB-s por mes incluidos. Exceso de USD 0,15 por millón de solicitudes y USD 12,50 por millón de GB-s | Coordinación por entidad, límite orientativo de 1.000 solicitudes/s por objeto. Útil si se demuestra contención por hecho. Un objeto global recrearía el cuello de botella. |

**Escenario de transporte**, sin inferencias nuevas. Con 100 sondeos, 1.200 clasificaciones, 900 agrupaciones, 50 síntesis, 250 fichas y 50 publicaciones serían 2.550 mensajes diarios si se enviara uno por tarea. Para mensajes menores de 64 KB y éxito inicial, escritura, lectura y eliminación suman 7.650 operaciones/día o 229.500 en 30 días. Entran en ambas franquicias si están libres. Reentregas, mensajes grandes y colas de fallos aumentan consumo. La ejecución de [Workers](https://developers.cloudflare.com/workers/platform/pricing/) y D1 se contabiliza aparte. No hay evidencia de que seis colas físicas sean caras a este volumen. Su costo inmediato es operativo.

**Cuándo sumar piezas.** Si una etapa sana se demora por otra, si el tiempo del tercer medio a publicación supera el objetivo por espera de cron o si el sondeo consume demasiadas lecturas, mover primero síntesis y fichas a Queues independientes. Si las demás etapas muestran el mismo problema, extender el adaptador. No agregaría Durable Objects junto con D1 y Queues sin conflictos medidos que justifiquen otro coordinador. Un objeto por hecho tampoco resuelve por sí solo dos IDs distintos para AySA.

## 3. Diferencias que requieren decisión

### Ejecución, tiempos y reintentos

Gemini propone 240 s por corrida de síntesis, concurrencia tres y seis hechos por corrida ([diseño, líneas 49–77](DISENO-gemini.md#L49)). Con ese límite el máximo es **seis por corrida y 72 por hora** antes de fallos. Para procesar 40–50 en una corrida habría que admitir lotes sucesivos. Tampoco se garantiza publicar en menos de cinco minutos si el tercer medio llega justo después del disparo.

Mantengo plazos por llamada y propiedad por trabajo. El lease actual dura 240 s y comprueba el nombre fijo `pipeline` tanto en [lease.ts:3–37](src/pipeline/lease.ts#L3) como en [run.ts:248–256](src/pipeline/run.ts#L248). Parametrizar solo el primero dejaría lecturas sin dueño válido. Usaría inicialmente 90 s para generación conjunta, dado el máximo de 67,6 s de Gemma en el piloto, lease de 150 s y margen de escritura. Mi límite ordinario de 45 s es demasiado corto para ese candidato. No iniciar si no queda tiempo para terminar. Mantener plazos propios para clasificación, vector y juez.

Conservar de Gemini la recuperación tras un fallo temporal. Ordenar por antigüedad desde elegibilidad, con turnos para reintentos y actualizaciones. Una primera generación, una corrección dirigida y una alternativa como máximo por revisión en el diseño inicial. Después, revisión con causa, responsable y fecha de reevaluación. Una expiración de transporte cuenta como consumo posible. No desaparecer al cumplir 36 h ni reiniciar el contador por duplicados. Los 27 pendientes con contador cero no demuestran que jamás se intentaron, porque [run.ts:176–182](src/pipeline/run.ts#L176) lo reinicia.

### Modelo, formato y evidencia

**Retiro mi preferencia por Mistral como redactor inicial.** En [Astra, líneas 67–81](PROPUESTA-astra.md#L67), 15/16 pasaron el contrato compacto pero solo 5/16 primeras afirmaciones tenían apoyo completo en ambas notas según mi lectura. Ejemplo concreto: en Cuba, El Destape no enumera las maniobras que Mistral le atribuye en la segunda oración. La mediana de 2,84 s excluye fichas.

[Gemini, experimento 3](PROPUESTA-gemini.md#L157) midió el producto más cercano al solicitado en AySA, ANSES e Insfrán. Gemma 4 26B y DeepSeek V4.1 Flash entregaron cada uno 3/3 JSON estrictos con cobertura de URL, en 26,7–67,6 s y 10,2–17,4 s respectivamente. **Gemma es mi hipótesis económica y DeepSeek la de velocidad.** Las seis salidas no prueban respaldo doble por oración. Además, el experimento 2 informa 7/10 válidas sin veto para DeepSeek y a la vez ocho fallas exclusivamente por copia. Si las ocho fueran exclusivamente por copia, pasarían al menos ocho. Pediría a Kai conciliar la matriz por caso antes de usar ese porcentaje.

Adopto el retiro de ejemplos literales con puntos suspensivos y la aceptación de un único bloque Markdown que contenga solo JSON. Rechazar objetos múltiples o texto ambiguo. Mantener validación estricta del resultado con independencia de la generación guiada. Gemini midió 103,2 frente a 15,4 s para 70B al quitar el esquema en diez difíciles. Astra midió 29,66 s con v1 en 16 y 2/16 válidas en otro prompt breve sin esquema. Cambian muestra y contrato. No universalizar el diagnóstico. Pedir referencias numéricas a fragmentos y resolver URL y medio en servidor. Una URL conocida y dos medios distintos son necesarios pero no prueban por sí mismos cada fecha, cifra y atribución.

### Doce palabras

Coincidimos en retirar el veto. Gemini juzgó excesivos 3/4 rechazos regenerados del 70B y Astra 3/16. Son salidas y criterios distintos. No promediar ni extrapolar a rechazos históricos. [Gemini, líneas 49–85](PROPUESTA-gemini.md#L49) muestra cotizaciones y nombres legítimos. El [anexo de Astra](medicion-sintesis/coincidencias.md) muestra además 28 palabras de una interpretación de TN y 19 copiadas sobre créditos UVA. Un veto de 25 dejaría pasar la segunda y podría penalizar una cláusula técnica. Registrar tramo, campo, proporción y voz. Reformular prosa ajena, marcar citas fieles y conservar nombres y cifras. Evaluar por separado la objetividad del conjunto. Cambiar «Diputados» por «el Gobierno» en Presupuesto requiere corrección aunque la repetición sea inocua.

### Tono, encuadre y subjetividades

**Cambio a generación conjunta como primera opción para evaluar.** Gemini logró cobertura de todas las URL en seis pedidos. Mi piloto por separado revisó solo la primera nota de cada hecho y Mistral detallado pasó 14/16 comprobaciones básicas. Conservo independencia de validación y reparación. Si la síntesis pasa y falta la ficha 7, guardar el borrador y pedir solo esa ficha. Si el contexto del hecho modifica el encuadre, recalcularlo al cambiar la edición.

Definir tono del narrador, encuadre concreto y hasta tres expresiones observables con fragmento, ubicación y voz. «Cita» describe quién habla y puede coexistir con un tono, por eso la separaría de la etiqueta tonal. Un monto destacado puede explicar el encuadre sin ser subjetivo. Adoptar la advertencia de Gemini sobre «omisión de críticas» en AySA, imposible de deducir de un extracto truncado. Distinguir ausencia de marcas, texto insuficiente y falla técnica. Los 91 descriptivos de 102 tonos guardados no demuestran por sí solos una mala clasificación. Las 31 fichas sin tono entre 133 notas sí prueban cobertura incompleta.

### Publicación y cambios de membresía

Conservar la barrera de Gemini en listado y detalle con 404 antes de la primera edición. Reforzarla con una edición cerrada por alcance. [index.ts:75–147](src/index.ts#L75) lee miembros vivos y [el esquema actual](src/prompts/neutral-synthesis.ts#L7) acepta listas vacías. El listo `797abecf` carece de coincidencias. Exigir titular sustentado, al menos un hecho común y una ficha por cada versión enlazada antes de cambiar el puntero público.

Un cambio sustantivo, incluso del mismo medio, prepara otra edición. Esperar dos medios adicionales puede dejar enlaces sin cubrir indefinidamente. Mientras solo haya altas compatibles, servir exactamente las notas, el conteo y el texto de la anterior. Ante corrección invalidante, baja o cambio de alcance, retirarla. En el lote de Gemini, incrementar primero la revisión y luego exigir la revisión vieja para las fichas produciría actualizaciones de cero filas. Preservar el orden de [run.ts:311–335](src/pipeline/run.ts#L311) o preparar todo por ID de edición y mover el puntero al final con verificación atómica. No eliminaría la vista de uno o dos medios en esta revisión sin decisión de Rodrigo. Nunca permitir que filtre hechos pendientes de tres o más.

### Ingesta, clasificación y hechos partidos

Gemini acierta al cuestionar el identificador 8B de [triage.ts:8–49](src/pipeline/triage.ts#L8). Su ausencia del catálogo consultado no demuestra que toda invocación haya fallado. Astra ensayó otra variante para otra tarea. Conservar filtros deterministas explícitos y registrar ruta, error y decisión. Comparar reglas y clasificador sobre notas etiquetadas antes de descartar el modelo. Mantener backoff por feed, aislar los 403 repetidos de Infobae por origen y verificar luego el canal autorizado. Los incidentes reportados no permiten inferir tasas.

Mantengo la corrección de agrupado de Astra. [two-stage.ts:119–137](src/pipeline/two-stage.ts#L119) corta 15 notas antes de deduplicar hechos y [183–245](src/pipeline/two-stage.ts#L183) puede transformar un timeout o falta de presupuesto en un hecho nuevo. Reintentar las decisiones técnicas y elegir primero el mejor representante por hecho. Hay 18 hechos con medios repetidos. Retener todos los enlaces y contar una sola vez cada medio. Para `2754aecc` y `aafb829e`, proponer reunir las nueve notas del mismo traspaso tras comprobar identidad. Empezar por detección y revisión de pares, dejando las fusiones automáticas para cuando se conozca la tasa de uniones erróneas.

### Tamaño del cambio y costo comparable

Adopto el cambio aditivo de Gemini. Reutilizar catálogo, feeds, identidad, juez y tablas actuales. Agregar trabajos por etapa, registro de la edición con su manifiesto y fichas versionadas, y puntero público. Diferir servicios nuevos, reconstrucción completa del historial, fusión automática y segundo modelo verificador permanente. En [Astra, línea 81](PROPUESTA-astra.md#L81), ese verificador aceptó datos sin respaldo o rechazó todas las primeras frases.

Los USD 0,20 diarios de Astra incluyen IA de varias etapas y 20 % de margen con 1.200 notas. Los USD 0,27–0,51 de Gemini incluyen USD 0,17 de plan base y suponen 400 notas y 80 síntesis. Igualo a **50 ediciones y 250 fichas por día**, sin reintentos, franquicia ni plan. Son proyecciones de las medias de pilotos distintos, con diferente mezcla de tamaños.

| Alternativa | Cuenta diaria | USD/día de redacción y fichas |
|---|---|---:|
| Gemma conjunto | 50 × 0,00087 | 0,0435 |
| Mistral separado | (50 × 61,6 + 250 × 15,83) × 0,011 / 1.000 | 0,0774 |
| DeepSeek conjunto | 50 × 0,00390 | 0,1950 |

Con las mismas 8.101 neuronas previas de [Astra, líneas 168–183](DISENO-astra.md#L168) y 20 % de reserva sobre toda la IA, el orden de magnitud es **USD 0,16, 0,20 y 0,34 por día** respectivamente. No sumaría el fijo de Workers al costo incremental si ya se paga. Falta medir correcciones, trabajo humano, CPU y D1. Comparar gasto total dividido por ediciones realmente publicables y reportar también qué porcentaje quedó oculto.

### Verificación formal

Tomar de [Gemini, líneas 132–164](DISENO-gemini.md#L132) la visibilidad y cobertura atómica. [PipelineSync.tla:477](formal/PipelineSync.tla#L477) ya contiene `ReadyNeverRegresses`. Reformularla para proteger la última edición compatible sin impedir revocaciones. Un JSON distinto de nulo puede ser una lista vacía. Modelar al menos un hecho común y coincidencia exacta entre versiones leídas, enlazadas y analizadas.

Agregar exclusión por trabajo, generación y vencimiento del dueño, sucesor persistido con el resultado, duplicados sin doble efecto, publicación monotónica, alcance y prohibición de crear por error técnico en [TwoStage.tla:56](formal/TwoStage.tla#L56). Dos leases por sí solos no demuestran atención en un número acotado de turnos. Para progreso eventual hacen falta turnos justos, reloj que avance y disponibilidad eventual. Para una cota hacen falta además límites de carga y servicio. La veracidad de los datos se evalúa editorialmente.

## 4. Acuerdo mínimo que propongo cerrar

1. Un dominio independiente de Cloudflare, seis etapas reanudables en D1 y dos cron con presupuestos separados. Sin dependencia de una corrida completa.
2. Al tercer medio, congelar todas las versiones visibles. Redactar según AP/Reuters, neutralidad y pirámide invertida. Un único pedido inicial puede generar síntesis y fichas. Validar y reparar por componente.
3. Aprobar solo hechos sustentados y versiones atribuidas. La coincidencia textual dispara revisión localizada. Ocultar toda edición incompleta. Arriba el hecho y sus fuentes, debajo cada nota con medio, hora, enlace y sus tres campos.
4. Mantener el agrupado base con recuperación de errores técnicos y revisión de posibles particiones. Registrar edad, causa, modelo, duración, uso conocido y resultado de cada intento, sin credenciales ni textos en logs generales.
5. Migración aditiva en rama después del acuerdo. Conservar la síntesis vigente durante la transición, un único escritor público y vuelta atrás a un lector que también oculte pendientes. Preview en la fase autorizada. Producción únicamente con OK de Rodrigo.

## 5. Prueba que propongo para después del acuerdo

**No ejecutada.** Kai congela corpus, rúbrica, presupuesto y reglas de desempate antes de abrir resultados. Astra y Gemini puntúan a ciegas y Kai resuelve discrepancias.

1. **Comparación pareada.** Los 54 hechos y 297 notas de la exportación, mismo orden y texto limpio, mismos números de nota y fragmento, mismo prompt conjunto, salida y topes. DeepSeek V4.1 Flash, Gemma 4 26B y Mistral Small 3.1, sin razonamiento adicional donde aplique, sin esquema forzado en el primer brazo, temperatura cero, 4096 tokens, 90 s, igual concurrencia y orden de modelos alternado. Una primera llamada por par, **162 llamadas futuras**. Requiere presupuesto nuevo. No se imputa al remanente del ensayo anterior.
2. **Calidad antes que velocidad.** Registrar por separado transporte, JSON, cobertura, primera afirmación, todas las afirmaciones, titular, voz y literalidad de cada ficha. Verificar en ambas fuentes cada cifra, fecha, sujeto, alcance y condicional. Incluir los dos AySA como casos relacionados, Cuba, ANSES, El Niño, dólar y Presupuesto. Contar truncados, abstenciones, gasto de fallas y tiempos hasta edición completa. Informar resultados por tamaño y por número de medios distintos.
3. **Resolver cuándo separar.** Sobre los mismos doce hechos estratificados, cuatro chicos, cuatro medianos y cuatro grandes, contrastar el mejor candidato conjunto con síntesis separada y una ficha por nota usando el mismo modelo. Presupuestar doce llamadas más el número de notas de esos doce hechos. Comparar reparación selectiva contra regeneración completa ante una ficha ausente. Si la generación conjunta pierde fidelidad o se trunca en grandes, separar solo ese segmento. Ensayar esquema guiado en un brazo aparte para aislar su efecto.
4. **Decisión.** Propondría exigir cero errores graves observados, al menos 98 % de afirmaciones con respaldo doble completo y 95 % de voces bien atribuidas. Entre quienes cumplan, preferir menor costo por edición publicable con 95 % de elegibles resueltos en 15 minutos. Si nadie cumple, corregir evidencia y repetir sobre casos reservados. Confirmar en al menos 100 hechos nuevos antes de aprobar automatización. Los 54 actuales ya se usaron para diseñar.
5. **Arquitectura y protocolo.** Con proveedor y reloj simulados, comparar dos bucles frente a trabajos por etapa ante ráfaga diez veces superior, 403, 429, dos esperas de 120 s, caída tras guardar, aviso duplicado, pérdida de lease y nota nueva durante publicación. Medir edad por etapa y verificar cero trabajos perdidos, cero escrituras obsoletas y cero páginas incompletas. Repetir con Queues si la espera del sondeo impide cumplir el objetivo. Verificar con TLA+/everystate y reproducir contraejemplos en integración. Para agrupado, medir recuperación a cinco y precisión entre medios frente al corpus Kai59, incluyendo un control negativo de cotizaciones de días distintos.

**Para la respuesta de Gemini** propongo cerrar primero si acepta las colas lógicas con dos disparadores, la generación conjunta reparable y la edición cerrada como unidad pública. Si hay desacuerdo, identificar qué falla concreta quedaría sin cubrir y cómo distinguir las alternativas con la prueba posterior.
