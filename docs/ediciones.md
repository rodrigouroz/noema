# Validación y operación de ediciones

## Comparación del 24 de diciembre de 2026

La [medición histórica](../experimentos/sintesis-astra/medicion-sintesis/evaluacion.json) se filtró por los 16 identificadores del [piloto](../experimentos/sintesis-astra/piloto-fase1/llamadas.jsonl), modelo 70B e intento 0. La candidata v2.0.0 usó las mismas 103 notas de [la exportación](../experimentos/sintesis-astra/prod-clusters-3plus.json) con DeepSeek V4.1 Flash 1214 de Workers AI, temperatura 0, sin razonamiento adicional y hasta una corrección. El tope de salida fue de 1900 tokens para extraer, 800 para redactar, 2000 para comparar titulares y 1100 para revisar.

| Medida | Base histórica | v2.0.0 |
|---|---:|---:|
| Casos aceptados por el control respectivo | 3/16 | 7/16 |
| Mediana por caso | 29 664,5 ms | 5 318 ms |
| Máximo por caso | 120 102 ms | 10 523 ms |
| Casos de más de 45 s | 6 | 0 |

La base registra una llamada y sus reglas originales. La candidata suma el tiempo de todas sus llamadas por caso, incluidas las correcciones, sin D1 ni cron. Cambiaron el modelo, las instrucciones, los controles y el momento de medición. Esta muestra se usó para desarrollo. El resultado mide aceptación técnica y latencia, no exactitud editorial ni rendimiento en producción.

La candidata hizo 60 llamadas, activó 11 correcciones y consumió 1 899,21 neuronas informadas por la API. Cubrió las 55 notas de los siete grupos aceptados, con siete hechos y dos datos atribuidos. En `dcf173e8` se conservaron por separado dos cotizaciones sin horario comparable. Una tuvo solapamiento de 12 palabras. En `aafb829e` y `27817b2c` se rechazaron complementos sin apoyo en ambos pasajes.

| Caso | Notas | Base | ms | v2.0.0 | ms |
|---|---:|---|---:|---|---:|
| `aafb829e` | 4 | Verbatim excerpt | 23494 | Unsupported qualifier #29 | 3141 |
| `f48edad7` | 4 | Verbatim excerpt | 18485 | Unverified enfoques | 5495 |
| `2754aecc` | 5 | OK | 19613 | Unsupported action #17 | 3139 |
| `911d6b30` | 5 | Verbatim excerpt | 31381 | OK | 5432 |
| `c26acb22` | 7 | Verbatim excerpt | 60527 | OK | 6239 |
| `27817b2c` | 7 | Verbatim excerpt | 24639 | Unsupported qualifier #27 | 4645 |
| `6692d760` | 13 | Generation failed | 120102 | Unsupported speaker #55 | 7022 |
| `e1449a2f` | 3 | Verbatim excerpt | 16143 | Unsupported speech #4 | 3931 |
| `dcf173e8` | 5 | Invalid JSON | 118495 | OK | 5511 |
| `00f4950a` | 3 | Verbatim excerpt | 21215 | Unsupported action #15 | 3423 |
| `fd9c5ee4` | 9 | Invalid JSON | 112498 | OK | 7102 |
| `ecabf4c2` | 3 | OK | 11602 | Unsupported date #2 | 4597 |
| `7c48c59d` | 11 | Invalid JSON | 119714 | OK | 8226 |
| `f12db42d` | 5 | OK | 28630 | OK | 5204 |
| `14c31d5b` | 13 | Insufficient sources | 30699 | OK | 10523 |
| `797abecf` | 6 | Generation failed | 120080 | Unsupported event #12 | 4210 |

### Controles

Los [controles](../scripts/controls.ts) reconstruyen las referencias del piloto original, sin sustituir pasajes. Los controles deterministas de la narración rechazaron 63 de 64 respuestas, incluidos los 15 negativos graves y los casos 29, 55 y 61. Conservaron el positivo 5 del [arbitraje](../experimentos/sintesis-astra/ARBITRAJE-kai.md). No todas las demás respuestas fueron calificadas como graves y el motivo de rechazo puede diferir del error señalado por los evaluadores. El piloto no tenía las fichas actuales y no se inventaron para esta medición.

El revisor de IA probó por separado los 15 negativos graves y el positivo. Dejó pasar los negativos 9, 10 y 24 y conservó el positivo. Las reglas bloquearon los tres por cifras sin respaldo. El revisor y el redactor usan llamadas distintas al mismo modelo y pueden compartir errores. Un anuncio público acredita el acto de anunciar. Antes de presentar un resultado como ocurrido hay que comprobarlo por separado.

### Candidata en evaluación privada v2.1.0

La revisión añade una verificación por pasaje de hasta 230 tokens. Cada llamada recibe solo la afirmación, el vocero si corresponde y un pasaje. Se descarta la edición si falta un componente o la cita devuelta no figura literalmente allí. Conserva el modelo, la temperatura y los límites anteriores. No se cambiaron las entradas de la muestra ni las referencias del piloto.

| Medida | Base histórica | v2.0.0 | v2.1.0 |
| --- | ---: | ---: | ---: |
| Grupos aceptados de 16 | 3 | 7 | 7 |
| Mediana por grupo (ms) | 29 664,5 | 5 318 | 5 010,5 |
| Máximo (ms) | 120 102 | 10 523 | 10 670 |
| Grupos por encima de 45 segundos | 6 | 0 | 0 |
| Llamadas de la candidata | — | 60 | 72 |

La candidata aceptó los mismos siete grupos con 55 de 103 notas, siete hechos y dos datos atribuidos. Hubo diez correcciones y un solapamiento de 12 palabras. La API informó 1 757,90 neuronas. Los 72 pedidos y sus decisiones coincidieron al reproducir la captura con los controles finales. Se reprodujeron también en D1 local en dos lotes de diez y seis. En modo privado se guardaron siete evaluaciones y se ocultaron los 16 detalles. Con permiso local se publicaron las siete en el archivo y se ocultaron nueve.

Los controles locales retuvieron los 15 negativos graves y dejaron pasar el positivo 5. Por separado, el revisor con verificación aislada admitió por error el negativo 22, bloqueado por las reglas de cantidades. Rechazó también el positivo 5 porque el pasaje 18 decía «la compañía» sin nombrar a AySA. En conjunto hubo 15 rechazos correctos y un falso rechazo. No se debe interpretar la tasa de aceptación como precisión.

Se ensayaron además ocho grupos de producción ya conocidos, con 34 notas. Los controles nuevos retuvieron las cuatro redacciones defectuosas y una quinta por similitud entre los titulares de respaldo. También rechazaron una sexta, respaldada por las dos notas, porque el titular incluía una entidad omitida por el relato neutral. Al generar de nuevo se aceptaron cuatro grupos, entre ellos una edición que atribuyó por separado las dos listas de ríos. Las demás diferencias, las cifras escritas con palabras y los orígenes comunes sin crédito explícito requieren evaluación humana. La detección automática cubre solo ciertos recuentos y enumeraciones en los titulares. Una coincidencia entre titulares tampoco demuestra por sí sola que haya un cable compartido.

### Candidata en evaluación privada v2.1.1

Se separó la identificación de un sujeto de la acción atribuida. Si una letra que identifica una línea solo figura en el título de la misma nota, el verificador exige dos citas literales y la interfaz identifica ambos pasajes. La referencia conserva una única URL y un único origen. Su campo opcional `titleContext` registra el número de pasaje del título y el texto que identifica al sujeto. El control impide usar ese título para agregar una segunda acción o reemplazar una identificación contradictoria. Debe existir además un respaldo directo de otro origen.

Los controles adicionales detectan pérdidas de alcance de una afirmación parcial, de jurisdicción y de precisiones sobre el objeto de la noticia. También comprueban si los pasajes respaldan que una emisión continúa en vivo. Se atribuyen sin rotular como contradictorias las enumeraciones no exhaustivas y los recuentos con límites cuando la diferencia no basta para demostrar incompatibilidad. Son controles parciales basados en patrones, con riesgo de omisiones y rechazos excesivos.

La repetición con Workers AI sobre las mismas 103 notas aceptó 7 de 16 grupos y cubrió 55 notas. Hubo 72 llamadas, diez correcciones y 1 795,38 neuronas informadas. La mediana fue 5 321,5 ms y el máximo 12 107 ms. Ningún caso superó 45 s. La reproducción de los 72 pedidos con el código final mantuvo las decisiones. Los 33 pedidos guardados del revisor para los 16 controles coincidieron por hash y mantuvieron las decisiones descritas en v2.1.0, incluido el falso rechazo del positivo.

En una muestra separada de doce grupos ya conocidos de producción con 65 notas, la reproducción final aceptó cuatro y retuvo ocho. En una de las cuatro ediciones aceptadas, una referencia combina el extracto con el título del mismo medio. Otra distingue dos listas de ríos y atribuye cada una a su fuente. Esta prueba incluye casos usados para ajustar los controles. La validación sobre noticias nuevas y la revisión editorial deben realizarse por separado.

### Selección de afirmaciones y cola de v2.3.0

Se conservan los identificadores de todas las notas y pasajes. Cada lote de hasta cinco notas tiene un máximo de 1900 tokens de salida. El selector indica el número de nota, el pasaje y el tipo de cada afirmación. El código recupera la frase original. Rechaza referencias a otra nota, repeticiones, más de seis selecciones por nota y notas omitidas. Si un lote falla se puede repetir una vez sin volver a consultar los lotes anteriores. El redactor también ve los textos disponibles completos. Las notas recibidas por feed pueden ser parciales.

El segundo hecho es opcional. Requiere evidencia propia y no habilita a ampliar el titular con detalles exclusivos. Una medida interna, una invitación y la adhesión de un tercero tienen alcances distintos. Se conservan juntos los límites y las aproximaciones de cada cifra. La recuperación por pares se limita a localizar coincidencias de vocabulario entre medios y orígenes distintos. El revisor debe comprobar por separado cada cita. Una corrección fallida mantiene el rechazo completo. El lector agrupa por medio y conserva los enlaces de cada nota.

En la traza de cada intento, `selection` indica cuántas notas tuvieron extracción válida, cuántas aportaron más de un pasaje y cuántos pasajes se seleccionaron. Se registran también la antigüedad de la nota más reciente (`latest_age_ms`), la prioridad (`lane`) y si es reintento (`retry`). La cola informa `due` para trabajos cuyo plazo de espera ya terminó, `untried_due` para los que todavía no se intentaron en esa versión y `recent_untried_due` para el subconjunto con una nota de las últimas dos horas. Son trabajos disponibles. Los errores de proveedor y de plazo se contabilizan por separado.

En un lote completo y con trabajo en ambas prioridades, los turnos 1, 2, 4, 5, 7, 8 y 10 se destinan a primeras lecturas recientes. Los turnos 3, 6 y 9 priorizan los demás grupos de las últimas 24 horas por vencimiento y antigüedad, incluidos los reintentos. Si se agota una prioridad se completa con la otra. Después se procesa el archivo de hasta 36 horas. El límite sigue siendo diez intentos por cron y el plazo de admisión puede acortar el lote.

### Resultados de v2.3.0 en evaluación privada

Para los 16 grupos históricos de 103 notas, la base y la candidata admitieron tres grupos cada una. La mediana por grupo bajó de 29 664,5 a 5 865,5 ms y el máximo de 120 102 a 19 731 ms. Hubo 89 llamadas, 16 correcciones, 21 notas cubiertas y una coincidencia de 12 palabras. Diez grupos se reprodujeron con solicitudes idénticas y seis se consultaron de nuevo. Las duraciones suman el tiempo registrado de las llamadas de cada grupo. No miden el cron completo.

En D1 local, los dos lotes de 10 y 6 trabajos coincidieron con las 89 solicitudes grabadas. En evaluación privada quedaron tres candidatas, ninguna publicación y los 16 detalles ocultos. Con permiso exclusivo en la base temporal se vieron tres ediciones en el archivo y se ocultaron trece. No se habilitó la publicación en producción.

Las reglas locales rechazaron los 15 negativos graves y conservaron el positivo 05. El revisor aislado rechazó los 16 casos, incluido ese positivo, al no encontrar comprador e identificación completa en un solo pasaje. Una frase idéntica al comienzo de dos titulares no basta para corroborar lo que solo consta en ese tramo. La similitud editorial es una señal imperfecta del origen.

La comparación en otros doce grupos de 58 notas mantuvo cinco admisiones frente a v2.2.0. La selección pasó de 58 a 168 pasajes y la mediana de 5 972 a 6 355,5 ms. La extracción de varios pasajes no aseguró que la redacción conservara todos los datos relevantes. Cinco interrupciones HTTP 401 del adaptador local se conservaron y se repitieron por separado sin cambiar la configuración. Las cifras comparan los doce grupos completos una vez resuelto el problema de acceso. Los resultados editoriales requieren revisión antes de considerar cualquier cambio de política.

### Titular literal y controles de v2.3.2

Si el título falla una comprobación de contenido identificable, se puede usar literalmente el primer hecho de hasta 180 caracteres. No se recorta ni se borra una versión. La propuesta completa debe superar otra vez las reglas, la revisión y la comprobación de cada pasaje. Se conserva el límite de una corrección generativa. Si el título ya contiene el hecho, la interfaz conserva las citas, el segundo hecho si existe y el contexto atribuido. Se comprueban también los identificadores breves, los períodos de comparación, los futuros y condicionales irregulares y expresiones valorativas en el núcleo neutral.

Se reprodujeron los pedidos idénticos por su hash y se hicieron las llamadas nuevas solo a partir del primer cambio. Las duraciones son la suma de tiempos guardados de inferencia. La muestra histórica y las dos muestras reservadas ya habían sido examinadas al introducir los controles. La comparación de v2.3.2 es una regresión y no una nueva evaluación ciega.

| Muestra | v2.3.1 | v2.3.2 | Notas en ediciones admitidas de v2.3.2 | Mediana en ms | Máximo en ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Histórica, 103 notas | 3/16 | 4/16 | 26 | 6 189,5 | 19 731 |
| Grupos de las 17:15 ART, 56 notas | 3/10 | 4/10 | 26 | 6 810,5 | 14 956 |
| Primera reserva, 58 notas | 2/12 | 4/12 | 21 | 5 608,5 | 14 064 |
| Segunda reserva, 32 notas | 2/7 | 0/7 | 0 | 6 357 | 10 915 |

En la segunda reserva, los controles frenaron dos textos admitidos antes. Uno daba por vigente una condición futura y otro incorporaba una valoración. En otros dos grupos se superó el control de título pero faltó aprobación de un pasaje aislado. La comparación de las dos reservas juntas queda en cuatro admisiones de 19 con ambas versiones, con grupos distintos. Varias redacciones omiten datos que sí figuran en las fuentes. No hay evidencia para habilitar publicación automática.

En la muestra histórica se usaron 97 llamadas, con 16 correcciones, cuatro hechos, cuatro versiones y dos coincidencias de 12 palabras. Las reglas rechazaron 63 de 64 controles, incluidos los 15 negativos graves. El verificador aislado rechazó los 15 negativos y también el positivo 5. D1 local confirmó cuatro evaluaciones privadas, cero publicaciones y los 16 detalles ocultos. En otra base local con permiso se observaron cuatro ediciones en archivo y doce detalles ocultos. Ninguna prueba modifica los permisos remotos.

### Candidata privada v3.0.0

El cruce usa identificadores de relaciones, no solo números de pasaje. Por ejemplo, una resolución para personal propio y una invitación al resto pueden figurar en la misma oración. Cada acción necesita su propio par para ser un hecho común. Las versiones de una fuente se atribuyen por separado. Una fecha de publicación posterior nunca prueba por sí sola el cumplimiento de un compromiso. Un cambio de alcance, una estimación anterior o un redondeo tampoco prueban una contradicción.

La configuración de [síntesis](../src/prompts/neutral-synthesis.ts) conserva Flash en todas las llamadas, temperatura 0 y razonamiento adicional desactivado. Extrae en lotes de tres notas con un máximo de cinco relaciones por nota. Las respuestas tienen topes de 2200 tokens por lote de extracción, 650 por cruce, 350 para la apertura, 1050 para el complemento, 1800 para la cobertura, 1100 por revisión de hasta cinco fichas y 230 por cita individual. Los límites se aplican por llamada. Ante una omisión de prueba se puede retirar un dato opcional y volver a comprobar todas las citas. El hecho central, el contexto mínimo, los dos lados de una discrepancia y la cobertura de cada nota son obligatorios.

La evaluación guarda el registro de relaciones y el cruce en `edition_evaluations.content.ledger`. En la traza de cada grupo, `selection.claims` cuenta relaciones, `passages` pasajes únicos, `multiple` notas con más de una relación, `pairs` pares seleccionados y `differences` diferencias detectadas de cualquier clase. La selección es anterior a la verificación de la prosa. Solo las ediciones privadas completas se guardan como evaluaciones. Los rechazos se registran en la traza.

Para fragmentos de prueba sin fecha, una entrada local con `undatedFragments: true` admite `published_at: null`. La ausencia se conserva en los pasajes y el resultado. La ejecución normal exige fechas y no se debe usar la fecha de evaluación como fecha del artículo.

### Candidata privada v3.1.2

Si el enfoque suprime el verbo que expresa una contribución, se puede recuperar la locución literal de su propio fragmento cuando coinciden el sujeto, el verbo de resultado, el número gramatical y el objeto. La traza registra esta recuperación. El enfoque completo vuelve a pasar todos los controles y la revisión. Una operación que permitió superar una meta no acredita por sí sola que su importe individual la exceda.

El control de alcance distingue un aporte que permitió superar una meta del total acumulado, y una autorización para continuar de una autorización general. Una cita textual sin vocero identificado se presenta con el nombre del medio. Si la cita breve omite una fecha, cifra o salvedad relevante de la misma oración, el sistema busca el pasaje completo en el texto original. Si no puede reproducirlo de forma literal dentro del límite, solicita revisión. Esta corrección sigue en evaluación privada. Las capturas de v3.1.0 se mantienen separadas.

El componente de lectura admite una previsualización local de fragmentos sin fecha y los indica como «Sin fecha informada». El detalle público mantiene sus requisitos de integridad, incluida la fecha de cada nota. Ninguna ruta acepta el contenido de una evaluación para previsualizarlo.

La extracción acepta hasta 16 relaciones por nota con el mismo presupuesto de 2200 tokens por llamada. Es un máximo, no una garantía. Las notas con al menos cinco pasajes van solas. Las más breves se agrupan de a tres como máximo. Si no hay una lectura fundamentada de cada nota, el grupo se retiene. La fecha de una nota ausente sigue siendo nula.

Cada lectura conserva su pasaje original. Una definición entre paréntesis en la propia nota puede aportar una sigla o nombre alternativo. Para una versión individual puede usarse el sujeto o el período explícito de la oración anterior del mismo campo si el revisor devuelve las dos citas. La acción y las cantidades deben constar en el pasaje principal. Estos enlaces nunca crean una segunda fuente.

El cruce distingue el tipo de magnitud, el período, la fecha de corte, los límites, la base de comparación y las cantidades por unidad. Un recuento rectificado requiere explicar el cambio y sus dos resultados. Cuando dos reglas tienen distinto alcance, se conserva cada condición con su fuente. El editor prioriza resultados definitivos con el mismo nombre comprobado, sin usar una aprobación como prueba posterior de ejecución.

La redacción complementaria dispone de 1450 tokens y conserva los pares candidatos aunque haya varias versiones necesarias. El relato admite hasta tres hechos y ocho versiones. Las cifras de una sola fuente permanecen atribuidas. Cada medio aporta una ficha por enlace con respaldo literal. El detalle agrupa por medio y conserva las citas del titular aunque se suprima una repetición en el cuerpo.

En `edition_evaluations.content.ledger`, `audit` permite seguir pérdidas en extracción, cruce, contexto, borrador y edición. El número de relación es local a una corrida. Al comparar dos versiones usá el identificador de nota, el campo y el pasaje. Los rechazos registran contadores por motivo en `pipeline_diagnostics`. Se conservan por separado los descartes del primer intento y la decisión final. La presencia de una lectura o un par en el plan no significa que haya llegado al lector. Usá `sharedFacts` y `attributedClaims` para medir el relato y `articles` para medir los enfoques.

Los controles de texto y similitud no bastan para comprobar la independencia real de dos investigaciones o resolver una ambigüedad semántica. La revisión automatizada usa el mismo modelo que la redacción, con peticiones separadas. La revisión editorial de una muestra distinta sigue siendo necesaria para valorar la utilidad.

### Reproducción

`npm test` incluye los negativos históricos y casos sintéticos de cable repetido, vocero, pronóstico, cifras, discrepancias, horario, pérdida de permiso de escritura, revisión obsoleta y recuperación tras fallas. No consume inferencias remotas.

Para una evaluación nueva, elegí directorios privados sin crear, fuera del repositorio. `--live` consume Workers AI y requiere `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` en el entorno. No usa D1 ni publica. Cada captura guarda la configuración, hashes, primeras respuestas, tiempos, consumos disponibles, rechazos e intentos. No subir las capturas al repositorio. Cambiar `corpus` por un JSON de hasta 16 entradas con `id` y `articles` permite evaluar otras fuentes.

```sh
node --import tsx scripts/evaluate.ts --live "$CAPTURA" corpus
node --import tsx scripts/evaluate.ts --live "$CONTROL" controls
```

Con las capturas en disco, la reproducción es local. Comprueba el hash de las entradas, el de cada pedido y la decisión final. No exige credenciales.

```sh
node --import tsx scripts/evaluate.ts --replay "$CAPTURA" corpus
node --import tsx scripts/evaluate.ts --replay "$CONTROL" controls
node --import tsx scripts/measure-editorial.ts "$CAPTURA"
```

## Despliegue y recuperación

1. Confirmá cuenta, Worker, dominio, versión activa, D1, AI, variables, secretos por nombre, índice y cron. Guardá la versión anterior y el marcador de recuperación D1 en el registro privado de la operación. Verificá `npm test`, `npm run typecheck`, `npm run build` y `wrangler versions upload --dry-run` con la configuración del entorno.
2. Cotejá `d1_migrations` con `sqlite_master` y los campos de las tablas. Si el esquema 0001–0005 ya existe y se instaló manualmente, aplicá solo las que falten entre [0006](../migrations/0006_editorial.sql), [0007](../migrations/0007_edition_review.sql) y [0008](../migrations/0008_evaluation.sql). Se conservan las filas anteriores. La migración 0008 pausa la publicación automática. La [0009](../migrations/0009_focus_evidence.sql) actualiza la comprobación de citas de cobertura para bajadas y extractos sin modificar ediciones, retenciones ni permisos. Se puede posponer durante la evaluación privada. Antes de considerar la publicación de v3, validá la vista nueva en una copia, el cliente que muestra esas citas y el archivo de ediciones anteriores. No reinicialices la base ni repitas migraciones anteriores.
3. Verificá la vista `reader_editions`. La edición de 24 horas exige al menos una nota publicada en ese período. El archivo conserva las demás noticias aprobadas. Un grupo nuevo con tres o más medios se oculta en lista y detalle hasta contar con una edición completa. En una actualización, la edición válida mantiene sus miembros, fecha y cantidad de fuentes mientras se procesa la nueva. Un cambio de revisión durante la inferencia invalida el intento. Al sumar dos medios se permite renovar pasada una hora, o pasadas tres horas para los demás cambios.
4. Subí la versión sin tráfico, verificá los bindings y probá portada, detalle, enlaces, `/api/health`, `/api/sources` y ambas vistas. Evitá cambiar el cron o perder secretos. Después de activarla comprobá al menos una ejecución programada y corroborá sus resultados en D1 y en la interfaz pública.
5. Si falla la lectura, se mezclan revisiones o se pierde un binding, volvé a desplegar la versión anterior del Worker con sus recursos estáticos. Verificá rutas y cron. Conservá las tablas nuevas y los datos existentes. Una restauración de D1 afecta también escrituras posteriores y debe evaluarse por separado.

## Evaluación privada

La ausencia de una política, una versión nula o una versión distinta activan la evaluación privada. Los dos disparadores de D1 impiden que una ejecución anterior reemplace la edición cuando su permiso ya no es válido. Una reversión a un Worker anterior a 0008 puede hacer que falle el intento de publicar. Conservá el modo de evaluación durante la recuperación.

En este modo las salidas aceptadas se registran en `edition_evaluations`, identificadas por ejecución, grupo, versión y revisión. El trabajo pasa a `review` con motivo `Evaluation only`. El contador de publicaciones queda en cero y el valor `editions.evaluated` de la traza cuenta las candidatas. Los rechazos conservan su causa y su política de reintentos. Ninguna ruta pública lee candidatas. La ingesta y la sección de titulares originales de uno o dos medios continúan.

Antes de reactivar revisá las salidas nuevas y sus pasajes. Para habilitar la publicación hace falta una decisión explícita sobre una versión concreta y su alcance. La reactivación no promueve candidatas automáticamente. Una nueva versión vuelve por defecto al modo de evaluación. Para pausar una versión habilitada, fijá `edition_policy.live_version` en `NULL` para el alcance correspondiente.

## Seguimiento

Las trazas registran identificadores, motivos acotados, etapas, tiempos, cantidades y cola al final de cada ejecución. La causa de un estado `partial` puede ser un feed, un artículo diferido o un rechazo editorial. Un timeout técnico no incrementa el contador de rechazos editoriales. La consulta de cola se limita a la ventana activa y a la revisión corriente.

```sql
SELECT datetime(r.started_at/1000,'unixepoch') AS inicio_utc, r.status,
       r.finished_at-r.started_at AS ms, r.clustered_count, r.synthesized_count,
       json_extract(d.trace,'$.timings') AS tiempos,
       json_extract(d.trace,'$.editions.queue') AS cola,
       json_extract(d.trace,'$.editions.reasons') AS motivos
FROM pipeline_runs r LEFT JOIN pipeline_diagnostics d ON d.run_id=r.id
ORDER BY r.started_at DESC LIMIT 8;

SELECT j.state,j.reason,count(*) AS grupos
FROM edition_jobs j JOIN clusters c ON j.cluster_id=c.id AND j.revision=c.revision
WHERE c.first_seen_at >= unixepoch()*1000-36*3600000
  AND j.scope='AR' AND c.source_count>=3
GROUP BY j.state,j.reason;
```

Si se detecta un error después de la publicación, se puede retener esa revisión mediante una fila de `edition_holds` con grupo, alcance, revisión, motivo y hora en milisegundos. La vista `reader_editions` deja de mostrarla en lista y detalle sin modificar el texto. Tras una revisión positiva se indica `released_at`, o se espera una nueva edición validada con un número de revisión distinto. No hay ruta pública para modificar estas decisiones.

Revisá las ediciones aceptadas junto a sus referencias y los casos derivados a `review`. Un origen no identificado, una precisión agregada por una sola fuente o una corrección posterior del medio requieren revisión humana. Los enlaces y el número de pasaje identifican el respaldo en las notas recibidas por el sistema.
