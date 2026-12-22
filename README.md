# Noema

Aplicación para comparar cómo cubren los medios argentinos un mismo hecho. Conserva los titulares y enlaces originales, distingue coincidencias de afirmaciones atribuidas y permite votar ▲ o reportar errores.

El código se publica bajo [AGPL-3.0](LICENSE). Quien ofrezca una versión modificada por red debe ofrecer a sus usuarios el código fuente correspondiente. El [catálogo](src/sources/catalog.ts), los [filtros](src/pipeline/noise-filter.ts), el [prompt versionado](src/prompts/neutral-synthesis.ts) y el [ranking](src/ranking.ts) son públicos y auditables.

## Desarrollo

Con Node.js 24, instalá las dependencias con `npm install`. Después ejecutá **`npm run dev`**. El paso previo compila React con Vite y aplica las migraciones a D1 local. Wrangler sirve la portada en http://localhost:8787 y la API en el mismo origen. La base arranca vacía. Para recompilar cambios del cliente ejecutá `npm run build` (salida en `dist/client`).

Para probar la interfaz, ejecutá **`npm run seed:local`** antes de iniciar el servidor. Se generan ocho hechos ficticios en D1 local y una clave aleatoria para votos en `.dev.vars` si falta. Podés repetirlo para renovar las fechas sin duplicar noticias ni perder votos. Los enlaces de ejemplo apuntan a las portadas de los medios. Probá `/hecho/demo-suba-boleto` para comparar versiones y `/hecho/demo-cosecha-trigo` para ver el caso sin discrepancias.

La portada pide hasta 100 hechos por pestaña actualizados en las últimas 24 horas (`edition=24h`). Sin ese parámetro se conserva la consulta histórica. Cada fila incluye `summary` (primera coincidencia o null) y `sources` (nombres únicos). La búsqueda se hace en el navegador. El tema y los votos confirmados se guardan en localStorage.

Para probar el cron, iniciá el servidor con `npm run dev -- --test-scheduled` y ejecutá el siguiente comando desde otra terminal.

```sh
curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"
```

- `npm test` ejecuta Vitest con D1 efímera, feeds de prueba y respuestas simuladas de IA.
- `npm run typecheck` verifica TypeScript en modo estricto.
- `npm run smoke:feeds` consulta las 23 URL reales de los 14 medios. Muestra los descartes por reglas y URL duplicada, sin aplicar el límite temporal ni llamar a IA. Devuelve un código distinto de cero si falla una consulta.

## Recorrido de una noticia

Cron cada 15 minutos → medios habilitados cuyo intervalo venció → RSS/Atom → filtro de ruido → deduplicación por SHA-256 de la URL normalizada en D1 → clasificación → agrupación por similitud → síntesis → API.

Se leen hasta 5 MiB por feed. Si falta la fecha o no se puede interpretar, se usa la hora de la ejecución. Las fechas futuras se ajustan a esa hora. Solo se ingieren notas de las últimas 36 horas. Para Página/12 se usa únicamente título y bajada. No se descargan páginas de artículos. Cada ejecución procesa hasta 80 notas pendientes y 10 síntesis. Las pendientes siguen en D1 mientras estén dentro de la ventana. El umbral de similitud coseno es 0,82.

Con tres medios distintos se solicita una síntesis. Cada hecho compartido requiere enlaces de al menos dos medios. Cada afirmación individual requiere fuente, texto y URL del artículo. Se rechazan titulares de más de 180 caracteres, hechos o afirmaciones de más de 320 y coincidencias de 12 palabras consecutivas con un extracto. Si falla la generación o la validación se reintenta una vez. El control verifica la estructura y procedencia de los enlaces. La veracidad del contenido requiere revisión editorial.

## Cloudflare

En `wrangler.toml`, reemplazá el identificador local de **DB** por el de la base D1 correspondiente y aplicá `migrations/0001_init.sql` en ese entorno. Ejecutá `npm run build` antes de desplegar. Para activar IA y búsqueda semántica, descomentá los bloques **AI** y **VECTORIZE**. Usá un índice Vectorize de 1024 dimensiones con distancia coseno y un índice de metadatos numérico sobre `time` (milisegundos Unix). Los servicios remotos pueden generar cargos.

Sin ambos bindings se comparan palabras de los titulares localmente. Si falla la indexación en Vectorize, se reintenta en ejecuciones posteriores dentro de las 36 horas. Si cambia la composición del grupo durante la síntesis, se descarta ese resultado. Sin AI las historias conservan un titular original y quedan pendientes de síntesis. Las métricas en `pipeline_runs` registran cero neuronas sin IA y `null` cuando el consumo se desconoce.

Si no generaste el archivo con el seed, copiá `.dev.vars.example` a `.dev.vars` para configurar valores locales. Guardá los secretos remotos con `wrangler secret put NOMBRE`. Nunca los subas al repositorio.

- **JEV_API_URL** y **JEV_API_KEY** activan un POST con autenticación Bearer y cuerpo `{"prompt":"…"}`. Se espera un objeto con `isHardNews` e `isLoadedHeadline` como booleanos o yes/no. Si falta Jev o falla, se intenta Workers AI y luego reglas locales.
- **VOTER_HASH_SALT** debe ser aleatorio, privado y estable. Sin este secreto o sin la IP proporcionada por Cloudflare se deshabilitan los votos y reportes. Solo se guarda el hash.
- **TURNSTILE_SECRET_KEY** exige un `turnstileToken` válido al votar y al reportar. La interfaz v1 no incluye el widget, por lo que hay que dejar esta opción sin configurar para usar los formularios. Un token inválido devuelve 403 y una falla del servicio devuelve 503.

## API

Ambos POST requieren JSON válido (400) de hasta 16 KiB (413). Por cada hash de IP se admiten hasta 30 solicitudes de voto y 5 reportes en los últimos 60 minutos (429 si se supera el límite). Los votos repetidos consumen cupo pero se cuentan una sola vez por noticia.

| Método y ruta | Resultado o cuerpo |
| --- | --- |
| GET /api/health | Estado del Worker |
| GET /api/stories?view=top&limit=25 | Tres medios o más, ordenados por cobertura y votos positivos con decaimiento temporal. Límite de 1 a 100 |
| GET /api/stories?view=few | Uno o dos medios, por actualización y votos |
| GET /api/stories/:id | Hechos, afirmaciones, medios, titulares, tonos y enlaces |
| POST /api/stories/:id/vote | Un voto por IP y noticia. Enviá `{}` o, con Turnstile, `{"turnstileToken":"…"}` |
| POST /api/stories/:id/report | JSON con `reason` igual a `duplicate`, `error` o `misleading` y `details` opcional de hasta 500 caracteres |
| GET /api/sources | Catálogo, exclusiones, versión del prompt y última ejecución |
