# B con fuentes · evaluación privada

Este comando de Node 24 se ejecuta desde la raíz del repositorio. No se importa en el Worker ni en React. No usa D1, cron ni la API pública. Una admisión técnica es un borrador privado que requiere revisión editorial. Los datos, recortes de prensa, respuestas completas y calificaciones se conservan fuera del checkout.

## Reproducir una captura sin red

Con las dependencias del proyecto instaladas y los archivos privados disponibles, ejecutá la reproducción usando el mismo commit de la captura.

```sh
node --import tsx scripts/private-b/cli.ts replay "$ENTRADAS" "$CAPTURAS"
```

La reproducción valida el manifiesto y la huella de las entradas, consume una respuesta registrada por cada solicitud exacta y compara la decisión completa. Falla si faltan respuestas, sobran capturas, cambia el pedido o no coincide el resultado. No llama a Cloudflare. Para reproducir el control histórico usá `--phase1` al final y un manifiesto que declare `"validator": "phase1"`. Ese modo reproduce el tratamiento histórico de ARS dentro de apellidos. Sólo está disponible al reproducir.

Para verificar el código sin capturas privadas, ejecutá `npm run typecheck` y `npm test -- tests/private-b.test.ts tests/private-b-ingest.test.ts tests/private-b-selection.test.ts`. Las pruebas usan documentos de ejemplo, un transporte simulado y respuestas locales.

## Selector experimental B

El control sigue siendo el modo predeterminado. Para reproducir fuera de línea una captura de `B-selection-1` usá el mismo conjunto de entradas y el manifiesto con `"validator": "selection"`.

```sh
node --import tsx scripts/private-b/cli.ts replay "$ENTRADAS" "$CAPTURAS_SELECCION" --selection
```

En un lote nuevo autorizado, agregá `--selection` después de `--private-flash` en el comando `run` y usá un directorio distinto al del control. Cada ejecución consume su propio presupuesto. El modo histórico `--phase1` es incompatible con `--selection`.

El [pedido de selección](selection-prompts.ts) usa la frase central verificada como titular. Para leerla, mostrá esa frase una vez, con sus citas, y mantené visible la atribución de cada dato. Debajo del relato van los enfoques y enlaces agrupados por medio, incluso si se descartó el enfoque. Un campo vacío no demuestra que un medio haya omitido información.

La [selección](selection.ts) revisa los respaldos antes de contar los cupos. Prioriza los datos que completan el hecho, las diferencias con voces identificadas, las consecuencias, los motivos y lo pendiente. Conserva hasta ocho detalles ordinarios. Las versiones de un desacuerdo se controlan por separado, sin consumir esos lugares. Una diferencia sin contraparte invalida la propuesta. El registro `audit` identifica descartes, referencias, función y posición de los aportes evaluados. `rounds` y `retries` conservan intentos y motivos de reparación.

Los pasajes cercanos sirven para detectar restricciones y antecedentes. No sustituyen una cita ni se agregan después de la revisión semántica en este modo. Los controles de solapamiento textual, cifras, modalidad y fechas son parciales. Revisá en particular la independencia de los partes citados, los verbos en presente que anuncian hechos futuros y la correspondencia de una cifra con su universo, período y unidad.

## Preparar las entradas

El contrato completo está en [trial.ts](trial.ts). El archivo es una lista de grupos, o un objeto con clave `groups`. Cada grupo tiene un `id` único, `cutoff` en milisegundos UTC, `articles` con los recortes conocidos y, opcionalmente, `additional` con una nota por medio nuevo. Cada nota lleva `id`, `source_id`, `name`, `title`, `url`, `published_at` en milisegundos UTC o nulo, `description` opcional y `excerpt` de hasta 1500 caracteres. Usá la identidad y los enlaces del catálogo. Conservá la fecha real o la ausencia de fecha. No se deduce la fecha del hecho a partir de la publicación. Cada grupo puede sumar hasta 12 notas en total.

Los comandos siguientes hacen lecturas HTTPS de los orígenes del catálogo. Cada directorio de salida debe ser nuevo y estar fuera del repositorio, con padre ya existente. No uses rutas compartidas ni variables con credenciales como argumentos.

```sh
node --import tsx scripts/private-b/cli.ts discover "$HALLAZGOS" tn lacapital cenital
node --import tsx scripts/private-b/cli.ts collect "$RECORTES" "$COLECTA"
```

1. Revisá en `discovery.json` la identidad del evento, fechas y canal. Elegí los medios antes de ver resultados. Un artículo de opinión, una verificación y una noticia tienen usos distintos. Los agregadores no cuentan como medios. Las consultas documentales de [primary.ts](primary.ts) validan respuestas ya obtenidas y quedan fuera del material editorial.
2. Confirmá el permiso para cada uso. [catalog.ts](catalog.ts) restringe medios y rutas. [access.ts](access.ts) verifica robots y señales de exclusión. [transport.ts](transport.ts) fija una dirección pública IPv4 sobre TLS, sin redirecciones, cookies o proxy, limita tamaños y tiempos, procesa hasta cuatro dominios y una petición por dominio a la vez, espera al menos 1,5 s por dominio y corta ante bloqueos. El límite por invocación es 500 lecturas y 350 notas en 60 grupos.
3. `collect` conserva los recortes base. Los pasajes complementarios se extraen de contenido visible del mismo artículo y se verifican contra título, fechas y acceso. Sólo se elige el cuerpo sindicado o `articleBody` si coincide con la página visible. Si la página está restringida, se conserva el recorte permitido. El indicador de posible integridad es heurístico. Es posible que el original haya cambiado incluso si no tiene fecha de modificación.
4. `collection.json` incluye los grupos, políticas, resultados por URL, origen probable y referencias de pasajes. Para cada ampliación se guardan método, fechas, huella del cuerpo normalizado y hasta seis oraciones de 440 caracteres, con máximo conjunto de 1300 por nota. Los índices UTF-16 son inicio incluido y fin excluido sobre el cuerpo normalizado. Conservá los hashes del paquete fuera de la carpeta de trabajo para detectar cambios. Una huella por sí sola no acredita autoría ni disponibilidad futura.

## Generar un lote nuevo

Este paso consume Workers AI. Requiere autorización para el lote, una sesión local de Wrangler vigente y la cuenta prevista en `CLOUDFLARE_ACCOUNT_ID`. Revisá primero que el contenido se pueda enviar. El proceso no guarda el token. El comando exige una marca explícita, conserva capturas de cada decisión y se detiene ante un error de transporte. No reintenta grupos de otro directorio ni suma su gasto. Registrá el presupuesto acumulado fuera del comando si se separa una misma evaluación en varios lotes.

```sh
node --import tsx scripts/private-b/cli.ts run "$COLECTA/collection.json" "$CAPTURAS" --private-flash
```

Se evalúan los recortes originales (`rss`), los mismos artículos ampliados (`expanded`) y esos artículos con medios nuevos (`media`). Si se repiten entradas y orígenes dentro del grupo se referencia la captura anterior. Se conserva el identificador de cada pasaje y se agregan los nuevos al final. El modelo Flash, las instrucciones y los límites se definen en [prompts.ts](prompts.ts), [structured.ts](structured.ts) y [provider.ts](provider.ts). Temperatura cero, razonamiento desactivado, hasta 45 s por solicitud y 210 s por edición, una reparación editorial, presupuesto preventivo de 35.000 neuronas por proceso. El consumo informado o estimado no equivale al importe de una factura.

## Revisar

Leé el núcleo, los datos con sus fuentes y las versiones, y después el enfoque de cada medio con sus pasajes. Mantené la atribución al leer cada renglón. Comprobá por separado si una cifra tiene el mismo alcance y corte, si un dato es una declaración y si una fuente reproduce otra. El detector de origen combina coincidencias textuales, agencias e indicios de atribución. Puede omitir relatos de un mismo parte o entrevista. Distintos identificadores de origen no garantizan corroboración independiente.

Fijá objetivos, universo y criterio de crédito antes de la evaluación. Preservá rechazos, errores, primera respuesta y reparación. Al comparar condiciones, informá todos los grupos y aparte aquellos cuyas entradas cambiaron. Controlá las coincidencias literales y el significado de titular, relato y enfoques. Una cita localizable no garantiza que sostenga toda la afirmación. Ningún resultado de este comando autoriza publicación automática.
