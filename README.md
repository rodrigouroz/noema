# Noema

**Fase 1 local** · Para probar el lector por nota, ejecutá `npm ci`, `npm run seed:phase1` y `npm run dev`. Ver [resultado y límites](docs/phase1-result.md).

## Comparador anterior

Aplicación para comparar cómo cubren los medios argentinos un mismo hecho. Conserva los titulares y enlaces originales, separa hechos corroborados, versiones atribuidas y enfoques documentados y permite votar ▲ o reportar errores.

El código se publica bajo [AGPL-3.0](LICENSE). Quien ofrezca una versión modificada por red debe ofrecer a sus usuarios el código fuente correspondiente. El [catálogo](src/sources/catalog.ts), los [filtros](src/pipeline/noise-filter.ts), el [prompt versionado](src/prompts/neutral-synthesis.ts) y el [ranking](src/ranking.ts) son públicos y auditables.

## Desarrollo

Con Node.js 24, instalá las dependencias con `npm ci`. Después ejecutá **`npm run dev:legacy`**. El paso previo compila React con Vite y aplica las migraciones a D1 local. Wrangler sirve la portada en http://localhost:8787 y la API en el mismo origen. La base arranca vacía. Para recompilar cambios del cliente ejecutá `npm run build:legacy` (salida en `dist/client`).

Para probar la interfaz, ejecutá **`npm run seed:local`** antes de iniciar el servidor. Se generan ocho hechos ficticios en D1 local y una clave aleatoria para votos en `.dev.vars` si falta. Podés repetirlo para renovar las fechas sin duplicar noticias ni perder votos. Los enlaces de ejemplo apuntan a las portadas de los medios. Probá `/hecho/demo-suba-boleto` para comparar versiones y `/hecho/demo-cosecha-trigo` para ver el caso sin discrepancias.

La portada pide hasta 100 hechos por pestaña actualizados en las últimas 24 horas y con al menos una nota de ese período (`edition=24h`). Sin ese parámetro se conserva la consulta histórica. Cada fila incluye `summary` (primera coincidencia o null) y `sources` (nombres únicos). La búsqueda se hace en el navegador. El tema y los votos confirmados se guardan en localStorage.

El enlace `/archivo` del pie muestra hasta 100 ediciones públicas sin el filtro de 24 horas. La portada, el archivo y los detalles identifican la aplicación por la fecha del commit (`vAAAA.MM.DD`) y los primeros siete caracteres de su SHA, con enlace a GitHub. La versión del motor editorial figura por separado. Cada edición conserva su propio `prompt_version`.

Vite genera el indicador y `/version.json` a partir del mismo checkout. Para desplegar, compilá desde el commit limpio que vas a servir y comprobá que `commit` en ese archivo coincida con el SHA completo de GitHub. Sin Git o con cambios pendientes se muestra «Compilación local» y los campos `version` y `commit` son nulos.

Para probar el cron, iniciá el servidor con `npm run dev:legacy -- --test-scheduled` y ejecutá el siguiente comando desde otra terminal.

```sh
curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"
```

- `npm test` ejecuta Vitest con D1 efímera, feeds de prueba y respuestas simuladas de IA.
- `npm run test:e2e` ejecuta la suite de Playwright (Chromium) contra el Worker local y una base D1 determinística en `.wrangler/e2e-state`. Ver [guía de pruebas](docs/testing.md).
- `npm run typecheck` verifica TypeScript en modo estricto.
- `npm run smoke:feeds` consulta las 23 URL reales de los 14 medios. Muestra los descartes por reglas y URL duplicada, sin aplicar el límite temporal ni llamar a IA. Devuelve un código distinto de cero si falla una consulta.

## Recorrido de una noticia

Cron cada 15 minutos → medios habilitados cuyo intervalo venció → RSS/Atom → filtro de ruido → deduplicación por SHA-256 de la URL normalizada en D1 → clasificación → agrupación por similitud → síntesis → API.

Se leen hasta 5 MiB por feed. Si falta la fecha o no se puede interpretar, se usa la hora de la ejecución. Las fechas futuras se ajustan a esa hora. Solo se ingieren notas de las últimas 36 horas. Para Página/12 se usa únicamente título y bajada. No se descargan páginas de artículos. Cada ejecución admite hasta 80 notas pendientes y 10 síntesis. Los errores técnicos de agrupamiento se reintentan sin inventar un hecho nuevo.

Con `CLUSTER_MODE=on` se comparan vectores BGE-M3 en D1 y un juez recibe hasta cinco hechos candidatos con similitud mínima 0,65, ordenados por su mejor nota. El límite configurable `CLUSTER_JUDGE_BUDGET` es de 20 por defecto y admite hasta 80. Si vence el plazo del juez (4 s), falla la consulta o se agota el cupo, se difiere la nota. El agrupamiento anterior conserva el umbral 0,82.

Con tres medios distintos y al menos dos orígenes estimados, la [edición](src/prompts/neutral-synthesis.ts) usa Flash a temperatura 0. La publicación requiere un permiso para la versión exacta. Una candidata nueva se evalúa en privado.

1. La [extracción](src/prompts/claims.ts) lee hasta tres notas breves por lote y procesa aparte las que tienen cinco pasajes o más. Conserva hasta 16 relaciones por nota con actor, acción, objeto, tiempo, modalidad, alcance, cifras y pasaje de origen. Registra en privado los campos sin respaldo y los motivos de descarte. Dos acciones pueden compartir una oración.
2. El cruce selecciona hasta seis pares. Las dos citas de cada hecho deben provenir de medios y orígenes distintos. Se descartan cables y pasajes repetidos como segunda confirmación. Se separan las rectificaciones, los redondeos y los cambios de alcance de las discrepancias incompatibles. Las [mediciones](src/prompts/measurements.ts) distinguen saldos, flujos, variaciones, metas, unidades, límites, períodos y cortes.
3. La [redacción](src/prompts/account.ts) arma primero el núcleo común y después agrega hechos o contexto atribuido. Un anuncio acredita lo dicho. Una obligación o previsión no prueba su cumplimiento. Las discrepancias requieren ambas versiones atribuidas. Sin contexto adicional suficiente se retiene la edición.
4. Cada ficha describe una faceta concreta y señala las palabras originales del título, la bajada o el extracto. Las notas del mismo medio se agrupan sin perder los enlaces. La interfaz señala los posibles orígenes compartidos.
5. El revisor contrasta el conjunto y vuelve a comprobar cada afirmación contra cada pasaje en una llamada aislada al mismo modelo. Los [controles locales](src/prompts/evidence.ts) verifican las referencias, los roles, cantidades, fechas, modalidad, alcance y atribución. El [contraste de titulares](src/prompts/contrast.ts) exige señalar recuentos o listas divergentes. Un solapamiento de 12 palabras se registra y uno de 22 en hechos o versiones se rechaza. Hay una sola corrección. Todas las verificaciones de la edición definitiva deben pasar.

Para completar un identificador breve, como la letra de una línea de transporte, el control puede exigir una referencia doble. La acción debe estar respaldada por el pasaje principal. El titular de esa misma nota solo puede precisar el identificador, con cita literal y señalización en el detalle. La nota sigue contando una vez y otro origen debe respaldar la frase completa. Una equivalencia de nombres requiere una definición literal en la misma nota. En el contexto atribuido, un sujeto o un período puede requerir una cita de la frase inmediatamente anterior. La cita complementaria se comprueba y se señala al lector. Las listas no exhaustivas y los recuentos con límites se muestran como datos atribuidos cuando no permiten concluir que exista una contradicción.

La detección de un origen compartido usa agencia, titulares, bajadas y coincidencias de texto. Puede fallar si un cable se parafrasea o dos notas independientes se parecen. La corroboración se limita a lo que figura en los pasajes disponibles. Las comprobaciones automáticas no certifican la veracidad de una declaración ni sustituyen la revisión editorial.

La [cola](src/pipeline/editions.ts) en D1 atiende primero los grupos con notas de las últimas 24 horas, luego el archivo hasta 36 horas. En las noticias de las últimas 24 horas, alterna dos primeros intentos con notas de menos de dos horas y un turno para el resto por vencimiento y antigüedad. La prioridad reciente se ordena por franjas de 15 minutos, de la más nueva a la más antigua. Si un grupo de prioridad se agota, el otro ocupa los lugares libres. Al cambiar la versión en evaluación privada se renueva la hora de entrada de los grupos ya intentados para evitar que desplacen a otros en un empate. El cron admite nuevas tareas durante 90 s, limita cada llamada de síntesis a 45 s y deja de esperar a proveedores a los 210 s. El permiso exclusivo de escritura caduca a los 240 s. Los rechazos se reintentan a los 15 y 30 minutos y las fallas de proveedor a los 15, 30 y 60 minutos. Después pasan a revisión. Una fuente nueva o una nueva versión editorial pueden reactivar el grupo. La [guía de validación y operación](docs/ediciones.md) incluye la comparación histórica y las consultas de diagnóstico.

## Cloudflare

El `wrangler.toml` del repositorio apunta a D1 local. En el archivo del entorno configurá la base **DB**, **AI**, el modo de agrupamiento y sus variables. Para Vectorize usá un índice de 1024 dimensiones con distancia coseno y un índice de metadatos numérico sobre `time` (milisegundos Unix). Los servicios remotos pueden generar cargos. La evaluación privada de v3 funciona sobre el esquema de `0008_evaluation.sql`. Para mostrar citas de bajadas y extractos en una futura edición pública, verificá primero la migración `0009_focus_evidence.sql` y el cliente correspondiente. Ejecutá `npm run build` antes de desplegar.

La publicación de síntesis nuevas está **cerrada por defecto**. La tabla `edition_policy` debe habilitar de forma explícita la versión y el alcance. Sin permiso, el cron sigue procesando notas y deposita candidatas en `edition_evaluations` sin cambios en lista, detalle ni en la última edición aprobada. Los titulares originales de cobertura limitada se mantienen aparte.

Sin AI o Vectorize el agrupamiento anterior usa palabras de los titulares. Para `CLUSTER_MODE=on` hace falta AI. Sin AI no se genera una edición nueva. Solo una publicación completa y atómica puede reemplazar a la última válida en lista y detalle. Se conservan las columnas históricas para recuperación. Una síntesis antigua sin referencias verificables queda fuera de portada hasta su reprocesamiento. Las métricas en `pipeline_runs` registran cero neuronas sin IA y `null` cuando el consumo se desconoce.

Si no generaste el archivo con el seed, copiá `.dev.vars.example` a `.dev.vars` para configurar valores locales. Guardá los secretos remotos con `wrangler secret put NOMBRE`. Nunca los subas al repositorio.

- **JEV_API_URL** y **JEV_API_KEY** activan un POST con autenticación Bearer y cuerpo `{"prompt":"…"}`. Se espera un objeto con `isHardNews` e `isLoadedHeadline` como booleanos o yes/no. Si falta Jev o falla, se intenta Workers AI y luego reglas locales.
- **VOTER_HASH_SALT** debe ser aleatorio, privado y estable. Sin este secreto o sin la IP proporcionada por Cloudflare se deshabilitan los votos y reportes. Solo se guarda el hash.
- **TURNSTILE_SECRET_KEY** exige un `turnstileToken` válido al votar y al reportar. La interfaz v1 no incluye el widget, por lo que hay que dejar esta opción sin configurar para usar los formularios. Un token inválido devuelve 403 y una falla del servicio devuelve 503.

## API

Ambos POST requieren JSON válido (400) de hasta 16 KiB (413). Por cada hash de IP se admiten hasta 30 solicitudes de voto y 5 reportes en los últimos 60 minutos (429 si se supera el límite). Los votos repetidos consumen cupo pero se cuentan una sola vez por noticia.

| Método y ruta | Resultado o cuerpo |
| --- | --- |
| GET /api/health | Estado del Worker |
| GET /api/stories?view=top&limit=25 | Ediciones completas de tres medios o más, ordenadas por cobertura y votos positivos con decaimiento temporal. Límite de 1 a 100 |
| GET /api/stories?view=few | Uno o dos medios con enlaces originales y sin relato sintetizado |
| GET /api/stories/:id | Hechos con referencias, versiones, titulares, enfoques y enlaces. Devuelve 404 para grupos de tres o más medios sin edición válida |
| POST /api/stories/:id/vote | Un voto por IP y noticia. Enviá `{}` o, con Turnstile, `{"turnstileToken":"…"}` |
| POST /api/stories/:id/report | JSON con `reason` igual a `duplicate`, `error` o `misleading` y `details` opcional de hasta 500 caracteres |
| GET /api/sources | Catálogo, exclusiones, versión del motor y estadísticas de la última ejecución, sin identificadores ni diagnósticos internos |
| GET /version.json | Versión de la aplicación, SHA completo del build y versión del motor editorial |
