# Noema · Auditoría de síntesis y propuesta editorial

23/12/2026 · Astra · Referencia `04c2a51` · [Requisitos confirmados](REQUERIMIENTOS.md)

**Probaría Mistral Small 3.1 con referencias numéricas, una síntesis breve y fichas por nota separadas. Mantendría el 70B como control y alternativa.** El formato nuevo baja la mediana de Mistral de 26,2 a 2,84 segundos y sube de 3 a 15 respuestas estructuralmente utilizables sobre 16. Todavía no autorizaría publicación automática. En una lectura estricta, solo 5 de esas 16 primeras afirmaciones tenían respaldo suficiente en los dos enlaces elegidos. La prioridad es corregir la selección de evidencia. La síntesis sigue activa durante todo el cambio.

## Qué se midió

La exportación local de las 10:52 ART tiene 54 hechos de tres o más medios, 297 notas y 251 pares hecho–medio. Hay 20 listos, 28 pendientes y 6 fallidos. De los pendientes, 27 tienen contador cero. Puede haberse reiniciado al agregarse un medio. No son 28 fallas probadas del modelo. De las 133 notas en hechos listos, 31 carecen de tono. El hecho listo `797abecf` tiene cero coincidencias y el titular empieza con coma.

Se eligieron los diez hechos identificables con motivos en [el registro](rechazos-por-cluster.json) y seis controles de la misma exportación (`00f4950a`, `e1449a2f`, `ecabf4c2`, `f12db42d`, `797abecf`, `14c31d5b`). Son 103 notas. Los dos AySA tratan el mismo traspaso. Muestra intencional difícil, con casos correlacionados. No estima el porcentaje del tráfico diario. Se comparó el material suministrado a la IA, sin verificar la actualidad externa de las noticias ni leer contenido detrás de los enlaces.

[Preparación](medicion-sintesis/preparar.mts) captura sin red el pedido real de `synthesizeCluster` y `generateSynthesis`. Mismos campos y orden de columnas de la consulta, filas en orden de exportación porque el SQL carece de ORDER BY. Workers AI por REST, temperatura cero, 4096 tokens, esquema original, una primera respuesta por combinación. Se guardó el cuerpo antes de [validarlo](medicion-sintesis/evaluar.mts). El transporte, el orden histórico, las revisiones y la carga pueden variar respecto del binding. Se midió tiempo de pared, con lotes concurrentes de hasta diez solicitudes por proceso, algunos superpuestos. p50 es mediana, p95 por rango superior equivale al máximo con 16 casos. El límite de lectura del cliente fue 120 s.

**274 llamadas de 300**. [Registro individual](medicion-sintesis/llamadas.jsonl), [resultados](medicion-sintesis/resultados.txt), [evaluación v1](medicion-sintesis/evaluacion.json). 256 respuestas con uso, 26.722,74 neuronas informadas, equivalentes a USD 0,294 brutos. Dos HTTP 408 y 16 esperas agotadas sin uso informado. `tokens:null` significa desconocido. Sin cuerpo recibido no existe archivo crudo. Los nombres indican variante, hecho y tipo de pedido. Recalcular sin red desde `medicion-sintesis/` con `../node_modules/.bin/tsx evaluar.mts`, `python3 resumen.py` y `python3 coincidencias.py`. No volver a ejecutar el emisor para analizar resultados.

## Qué verifica realmente v1.1.1

Las líneas siguientes corresponden a [neutral-synthesis.ts](src/prompts/neutral-synthesis.ts).

| Líneas | Exigencia y utilidad | Punto ciego o costo |
|---|---|---|
| 2–4, 107–129 | Español argentino, AP/Reuters, pirámide invertida, lenguaje neutral, separar hechos comunes de versiones, ignorar instrucciones incrustadas, paráfrasis y oraciones completas. | Son instrucciones. No comprueban neutralidad, contradicción, fechas ni cobertura. Se mandan todas las filas con id, título, URL, medio y extracto, sin bajada separada (`run.ts:248–256`). Doce extractos de la exportación contienen restos de Google Analytics. |
| 5–39 | JSON estricto sin claves extra, strings recortados no vacíos, titular y fuente hasta 180, datos hasta 320, URL HTTP válida, al menos dos enlaces por hecho y cuatro tonos admitidos. | Protege el contrato. Puede cortar redacción o rechazar prosa válida por forma. Las tres listas pueden ser vacías en el esquema. No hay mínimo de hechos comunes ni cita propia del titular. |
| 74–90 | URL exacta de entrada y dos `source_id` distintos por hecho. Sin mapa usa dominio. Las versiones exigen URL conocida. | Imprescindible. Dos medios pueden reproducir la misma agencia. Una URL válida no demuestra el dato. El nombre libre del vocero puede ser falso. Una URL alterada inutiliza la respuesta completa. |
| 64–73, 91–100 | Ventanas de 12 secuencias de letras o números, sin tildes, caja ni puntuación, en título, hechos, fuente y afirmación contra cualquier extracto. | Señal de reutilización textual. No distingue cita, nombre oficial, monto o interpretación. No compara directamente títulos de entrada. «2,89» suma dos unidades. Una sola ventana aborta todo. |
| 101–105 | Cada URL debe recibir exactamente un tono. Sobrante, ajena o repetida da `Unexpected tone URL`. Ausente da `Missing tones`. | Control útil de integridad de la ficha. No protege la objetividad del hecho. Ocurre después del control textual, que puede ocultar otro error. |
| 42–62, 130–140 | Primer error clasificado y una nueva generación completa. Solo copia recibe instrucción específica. | No devuelve el borrador ni el campo a reparar. Incluso ante caída del proveedor pide corregir formato. La lista segura evita registrar secretos pero agrupa causas dispares. |

La cola en [run.ts](src/pipeline/run.ts#L230) (16–21, 64–65, 113–130, 230–309, 311–335) concede la primera admisión aunque se haya consumido el presupuesto si se llegó a esa etapa. Los feeds pueden agotar antes los 90 s. Elige hasta diez, pendientes primero y luego más medios y más recientes, dentro de 36 h. Un listo requiere dos medios adicionales y una hora. Dos generaciones fallidas cuentan como un intento. Esperas de 15 y 30 minutos, al tercero falla o conserva el listo. Un medio nuevo reinicia, otra nota del mismo medio no (176–182). Hasta seis llamadas por ciclo de revisión estable. El lote de tonos y síntesis comprueba revisión y propietario. Conservar esa protección.

[Detail.tsx](client/Detail.tsx#L225) (113–132, 167–185, 225–280) muestra título, coincidencias con enlaces, versiones en bloque de cita y tabla con tono. Una paráfrasis no debe parecer cita textual. La ausencia de versiones no demuestra unanimidad como sugiere la línea 276. El cliente conoce «cita» aunque el generador no la emite. [index.ts](src/index.ts#L95) (75–105, 114–147) permite pendientes por cantidad y por ID. La condición de publicación debe estar en el servidor.

## Las doce palabras

El historial aportado y los cambios `433d284`, `abd5aee` y `2d31a78` muestran el origen del control y la posterior retirada del límite telegráfico del prompt. No encontré una evaluación editorial del umbral. El test de [core.test.ts:193–220](tests/core.test.ts#L193) prueba la conducta programada. Los registros históricos no contienen textos. No se puede identificar quién validó editorialmente el umbral ni contar falsos positivos históricos. `66bbe311` ya no está en la muestra.

**Dictamen propio sobre regeneraciones del 70B.** Hubo 16 rechazos por copia en 34 llamadas (16 iniciales, seis correcciones seleccionadas y doce hechos adicionales). Consideré excesivo descartar una salida si el núcleo era neutral, los enlaces respaldaban los datos y la repetición era una fórmula factual o una declaración fiel de voz identificada. Marcaría la cita literal en edición. Separé copias de prosa y casos con otros defectos que impiden aprobar el conjunto. No equiparo una coincidencia inocua con una respuesta publicable.

**Tres rechazos excesivos de 16** (18,75 %). Fueron AySA `aafb829e` inicial, cabotaje `27817b2c` inicial y senadores `00f4950a`. En los cinco hechos prioritarios, uno de seis rechazos textuales. [Anexo con las 26 respuestas rechazadas de ambos modelos](medicion-sintesis/coincidencias.md) incluye por cada tramo la ventana exacta normalizada, su longitud total, campo, medio, enlace al crudo y dictamen. Una respuesta cuenta una vez aunque tenga varias coincidencias.

| Hecho | Resultado de la regeneración 70B |
|---|---|
| Insfrán `6692d760` | HTTP 408 y luego seis tramos. «de la corte suprema de justicia de la nacion condiciona el escenario» corresponde a una declaración. También reproduce prosa y distribuye diez versiones redundantes. El fallo se puede rescatar. |
| AySA `2754aecc` | Pasó de entrada. La pareja iProfesional y C5N no prueba el 90 % en los extractos, aunque TN y Clarín sí. Ejemplo de aceptación formal defectuosa. |
| AySA `aafb829e` | «el nuevo operador debera ejecutar un plan de accion obligatorio de 2» se atribuye a Caputo. Inicial aceptable. En la corrección se agrega una enumeración literal y se combina el 10 % obrero con una fuente que no lo explicita. |
| Cuba `f48edad7` | «de la base naval estadounidense de la bahia de guantanamo en cuba» es geografía. En ambas salidas también se repiten 28 de 28 palabras de una interpretación de TN, comenzando «las fuerzas militares estadounidenses llevan a cabo ejercicios cerca de cuba en». Reformular esa versión. |
| ANSES `c26acb22` | «titulares de las prestaciones contributivas previsionales a cargo de la anses las» es terminología reglamentaria. Dos enumeraciones quedan inconclusas. La corrección agotó 4096 tokens. |

Los seis reintentos seleccionados fueron esos casos con error más YPF y cabotaje. Uno pasó, cuatro volvieron a caer por copia y uno por JSON. No es una tasa de recuperación de toda la cola. El anexo adicional del 70B incluye, entre otros, lluvia, créditos UVA, River y deuda. En los 16 rechazos del 70B, omitir solo el detector deja pasar el resto del validador. Publicarlos todos introduciría los defectos arriba documentados.

## Comparación pareada

Una llamada inicial por hecho. La columna sin veto reevalúa la misma salida con extractos vacíos en el validador. El consumo suma también errores con uso conocido.

| Modelo Workers AI | Válidas v1 | Sin veto de copia | p50 / p95 s | Neuronas informadas | Otros motivos |
|---|---:|---:|---:|---:|---|
| Llama 3.3 70B FP8 Fast | 3/16 | 10/16 | 29,66 / 120,10 | 5.345 de 14 | 7 copia, 3 JSON, 2 HTTP 408, 1 fuentes |
| Mistral Small 3.1 24B | 3/16 | 13/16 | 26,20 / 70,95 | 2.814 de 16 | 10 copia, 2 JSON, 1 fuentes |
| Llama 3.1 8B Instruct Fast | 0/16 | 0/16 | 23,48 / 47,98 | 2.451 de 16 | 16 JSON truncados |
| Llama 4 Scout 17B 16E | 0/16 | 0/16 | 120,12 / 120,13 | desconocido | 16 esperas agotadas |

El 8B consumió 65.536 tokens de salida. Scout no entregó material evaluable en este formato. No se extrapola al juez de agrupado. El 70B y Mistral acertaron el sentido general en Bocacci pero hicieron citas imprecisas. Mistral usa Página/12 para el hospital y esa nota solo informa edad y trayectoria. Ambos imputan a Perfil una cobertura de más del 80 % de la deuda que figura en TN. En Cuba Mistral llama «Télam» a la fuente enlazada como TN. Los controles formales no detectan esas atribuciones.

**Causas observadas y límites.** Los JSON inválidos de la comparación terminan por longitud. El formato multiplica URL completas. En `dcf173e8` Mistral cita dos notas de El Cronista, en `14c31d5b` el 70B cita dos de C5N. En los doce controles extra del 70B hubo cuatro válidas, cinco copias, una doble referencia a TN, un `tones:[]` con tres notas (`611828a6`) y una plantilla con `https://...` (`8ff0792b`, formato inválido). `Unknown URL` histórico significa enlace sintácticamente válido fuera del conjunto, sin reproducción aquí. `Generation failed` es residual. Se observaron 408 de proveedor y esperas del cliente. No se puede atribuir esa misma causa a los logs viejos. `Missing response` indica falta de la clave esperada. Registrar por separado HTTP, expiración, forma, campo y fin por longitud.

## Qué dio cambiar el contrato

[Prompts y esquemas ensayados](medicion-sintesis/corto.py). Cada fila usa los mismos 16 hechos. Los pilotos cambian varias cosas a la vez, por lo que no aíslan el efecto de cada una. Se mantuvo cada nota, se retiró basura conocida de Analytics, se usaron números locales, tope de 800 tokens y se separaron tonos. «Válida» aquí exige titular, uno a tres hechos breves con referencias resolubles de dos medios y hasta dos versiones resolubles. No se exige el veto de doce palabras. No es la misma métrica que v1.

| Variante | Resultado | p50 / p95 s | Neuronas por pedido |
|---|---:|---:|---:|
| 70B breve sin esquema | 2/16, trece JSON inválidos | 9,94 / 16,67 | 154,4 |
| 70B compacto guiado | 9/16 | 3,35 / 8,06 | 71,5 |
| Mistral compacto guiado | 15/16 | 2,84 / 4,25 | 61,6 |
| Una oración con estado explícito, 70B y Mistral | 0/16 cada uno, siempre «insuficiente» | 2,07 / 5,39 y 1,35 / 1,95 | 56,9 y 55,6 |
| Dos citas literales internas por dato, 70B y Mistral | 10 y 9/16 con citas exactas, hechos y dos medios | 6,33 / 11,99 y 2,77 / 4,45 | 87,7 y 60,3 |

**Revisión manual del primer hecho de Mistral compacto.** Conté como suficiente si ambas referencias identifican todo el acontecimiento afirmado, admitiendo redondeo razonable y equivalencias de redacción. Es una lectura de una persona, no una prueba ciega. Cinco pasan este corte (senadores, AySA `2754aecc`, cabotaje, YPF, Cuba). Para `aafb829e` pediría precisar el 90 % en lugar de sugerir adquisición total. En Insfrán falta «cuarta» en LPO, en el juicio falta tribunal y cantidad en Ámbito, en Eastwood falta fecha y lugar en C5N, en Bocacci falta edad en C5N. En dólar del martes se repite medio, en el del miércoles faltan valores en la primera nota. En ANSES la primera referencia no explicita todo el universo ni el tope, en deuda falta el 36 %, en Presupuesto el recuento de votos, en El Niño hay desacuerdo de mes. Es una exigencia sobre los enlaces elegidos, no un dictamen de falsedad del suceso.

**Tampoco delegaría el visto bueno a otro modelo.** Sobre esos mismos borradores el 70B devolvió 16 revisiones procesables y aceptó 12 primeras afirmaciones, entre ellas el tribunal y los votos sin respaldo doble. Mistral devolvió 15 revisiones procesables y rechazó todas sus primeras frases, incluida Cuba aunque Clarín sí nombra al Comando Sur. Ambos detectaron el conflicto de El Niño. Costo medio adicional de 69,7 y 62,1 neuronas respectivamente. Las citas internas exactas ayudan a auditar, pero también pueden acompañar una frase más amplia que la evidencia.

## Fichas por nota

Separar del resumen y reutilizar por revisión de nota. Primera nota de cada uno de los 16 hechos, muestra pequeña y sesgada por orden. El primer prompt Mistral dio 16 fichas parseables con fragmento localizable o vacío, pero 15 tonos inciertos. Al definir categorías y pedir voz, Mistral obtuvo 14/16 fichas que pasan la comprobación básica, 1,23 s de mediana y 15,8 neuronas por nota. El 70B dio 15/16, 1,87 s y 23,3 neuronas. El control básico solo comprueba forma, encuadre no vacío, coherencia de voz y literalidad. Mistral corta algunos encuadres a 115 caracteres. El 70B llama alarmista al título informativo de YPF. En LPO identifica correctamente «Jugó mal, a media máquina como viene haciendo» como cita. No imputarla al redactor.

Mostrar por nota tono del narrador con evidencia, aspecto priorizado en una frase concreta y valoraciones con fragmento, voz y ubicación. Distinguir «sin marcas detectadas en el extracto» de «texto insuficiente». Verificar localmente coincidencia con el texto, comillas y atribución. No inventar intención, sesgo político ni perfil del medio. El contenido disponible puede ser solo bajada (`rss.ts:86–98`). Indicar el alcance. El [diseño](DISENO-pipeline.md) detalla publicación y reparación.

## Orden de decisión y costo

Escenario de planificación de 50 síntesis y 250 fichas nuevas al día, sin reintentos. No se infiere flujo del inventario. [Tarifa pública de Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) de USD 0,011 por mil neuronas, con 10.000 diarias gratuitas compartidas por cuenta. Valores brutos, sin descontar franquicia ni incluir almacenamiento.

1. **Mistral compacto y fichas Mistral por separado**. Unas 7.038 neuronas o USD 0,077/día. Usar evidencia por oración, reducir a la parte demostrada y recalcular el titular solamente sobre hechos aprobados. Probar primero selección de fragmentos preenumerados con el servidor reconstruyendo URL y cita. La selección por fragmentos aún no se midió.
2. **70B compacto como recuperación y control**. Si se usa siempre con las mismas fichas serían unas 7.531 neuronas o USD 0,083/día. Si solo recupera diez casos agrega USD 0,008 al primer plan. Medir si aporta hechos válidos exclusivos.
3. **Mantener v1 con señal de copia y edición selectiva** como transición. Solo las 50 generaciones a la media de los 14 pedidos con uso serían USD 0,21/día antes de reintentos y de completar las fichas. No resuelve los enlaces débiles. No contrataría otro proveedor con esta evidencia.

Antes de elegir, comparar a ciegas al menos 100 hechos nuevos estratificados por cantidad de notas, conflicto, agencia y tema, con dos lectores y desempate. Medir afirmaciones sustentadas completas, omisiones, contradicciones, atribución, coincidencias largas, fichas por campo, tiempo hasta publicación y costo por hecho efectivamente publicado. Propuesta de umbral de salida a prueba controlada de 98 % de afirmaciones con apoyo doble, cero errores graves observados, 95 % de fichas con voz correcta y 95 % de elegibles resueltos en 15 minutos. Informar denominadores e incertidumbre. Ninguna variante acreditó esos objetivos todavía.

## Verificación

Reemplazar el test de veto universal por casos de nombre oficial, cifras, declaración atribuida, copia de argumento completo y coincidencia en fuente. Conservar pruebas negativas de URL y dos medios. Agregar título sin apoyo, listas vacías, misma agencia, oración truncada, contradicciones y metadatos atrasados. En [PipelineSync](formal/PipelineSync.tla#L274) desacoplar finalización de generación, aprobación editorial y publicación de revisión completa. Verificar que una alerta textual sola no consuma intentos, que una ficha inválida no descarte la síntesis y que ninguna versión pendiente se filtre. El modelo formal verifica el protocolo. La verdad periodística requiere el corpus editorial. Los estados, invariantes y pruebas de fallos se desarrollan en el diseño.
