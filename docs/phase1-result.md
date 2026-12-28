# Fase 1 · Resultado local

El lector muestra las 100 fichas más recientes por publicación, agrupadas por día de Buenos Aires y filtrables por categoría. Cada ficha enlaza al medio original y separa hechos de declaraciones. La vista D1 `factual_cards` expone el JSON, la procedencia y los metadatos para experimentos independientes. El prompt v2 recibe la fecha de publicación en Buenos Aires con día de la semana. Para el hecho principal usa `YYYY-MM-DD` (day), `YYYY-MM` (month) o null (unknown). Ante un evento futuro anunciado usa la fecha del anuncio, salvo en agendas. Las referencias ambiguas quedan sin fecha. El validador controla estructura, longitudes y fechas. La fidelidad al texto y la atribución quedan a cargo del modelo.

El Worker reutiliza catálogo AR, filtros, extracción de título, bajada y contenido RSS, deduplicación y bloqueo de ejecución. Respeta los recortes del medio. Omite clasificación, vectores, agrupación y síntesis. Procesa hasta diez notas de las últimas 36 horas por ejecución, con una reserva por nota, DeepSeek V4.1 Flash 1214 (`@cf/deepseek-ai/deepseek-v4.1-flash-1214`, razonamiento desactivado), máximo 850 tokens de salida y 15 s por llamada. Solo publica respuestas válidas. Los estados started, invalid y failed no se reintentan automáticamente, incluso tras una interrupción.

## Prueba local

Ejecutar `npm ci`, `npm run seed:phase1` y `npm run dev`. Abrir http://localhost:8787. La semilla opcional inserta dos fichas ficticias con enlaces de ejemplo en D1 local aislada. Sin semilla, una base nueva empieza vacía. La configuración local no activa cron ni conecta IA. Para recorrer la ingesta con RSS e IA simulados, ejecutar `npm test -- tests/cards.test.ts`.

- Node 26.13.1, 383 pruebas en 13 archivos, `npm run typecheck` y `npm run build` pasaron. Vitest deja localStorage a jsdom para evitar el global sin inicializar de Node 26.
- Wrangler local en el puerto 8796 sirvió la portada y /api/cards. El cliente compilado ejecutado en jsdom mostró dos fechas y una sola ficha al seleccionar Economía. Servidor detenido.
- Sin evaluación visual en navegador por falta de acceso. Quedan sin medir calidad editorial, interpretación de fechas, cobertura, latencia y costo real.
- Sin despliegues, D1 remota ni cambios en la configuración de producción.

## Despliegue

> Las bases remotas tienen la tabla `d1_migrations` vacía. Aplicá la migración `0010` ejecutando `migrations/0010_article_cards.sql` directamente (`wrangler d1 execute DB --remote -c <config> --file migrations/0010_article_cards.sql`), nunca con `wrangler d1 migrations apply --remote`.

- **Preview (`noema-preview`):** `npm run build && npx wrangler deploy -c wrangler.preview.toml`
- **Producción (`noema`):** `npm run build && npx wrangler deploy -c wrangler.production.toml`

## Muestra RSS del 28 de diciembre de 2026

`node --import tsx scripts/phase1-rss.ts` toma hasta dos notas del primer feed por medio, con filtros AR, deduplicación y ventana de 36 horas. Guarda las entradas en `.wrangler/phase1-rss.json` (local, fuera de Git). La corrida dejó 27 URL únicas de 14 medios, todas con fecha y día local. Tiempo Argentino aportó una nota dentro de la ventana.

**Workers AI pendiente.** Sin cuenta de prueba aislada confirmada. Cero llamadas, 27 entradas pendientes, cantidad de fichas listas sin medir. Ninguna se escribió en D1.

Dos ejemplos manuales pasaron `parseCard`. Sirven para ilustrar el contrato y se guardaron aparte en `.wrangler/phase1-manual.json`. No son resultados del modelo.

### La jubilación mínima sube un 1,52 % en enero

Hechos según [La Nación](https://www.lanacion.com.ar/economia/a-cuanto-llega-la-jubilacion-minima-en-enero-de-2027-nid23122026/)

- El haber mínimo pasa a $460.694,40.
- El bono se mantiene en $70.000.
- El ajuste se aplica automáticamente.

Sin declaraciones atribuidas. Fecha canónica `2027-01` (month).

### Marcelo Colombo pidió ampliar el diálogo con el Gobierno

Hechos según [Infobae AR](https://www.infobae.com/politica/2026/12/28/la-iglesia-destaco-que-la-relacion-con-el-gobierno-se-normalizo-y-pidio-preservar-la-serenidad-durante-la-campana-electoral/)

- Colombo es arzobispo de Mendoza.
- Preside la Conferencia Episcopal Argentina.
- Habló en una entrevista con Radio Mitre.

Colombo calificó de normal la relación institucional con el Gobierno. Fecha canónica `null` (unknown).
