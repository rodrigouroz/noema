# Fase 1 · Resultado local

El lector muestra las 100 fichas más recientes por publicación, agrupadas por día de Buenos Aires y filtrables por categoría. Cada ficha enlaza al medio original y separa hechos de declaraciones. La vista D1 `factual_cards` expone el JSON, la procedencia y los metadatos para experimentos independientes. La fecha del hecho usa día ISO, día 01 para mes o null para desconocida. Consultar siempre junto con `date_precision`.

El Worker reutiliza catálogo AR, filtros, extracción de título, bajada y contenido RSS, deduplicación y bloqueo de ejecución. Respeta los recortes del medio. Omite clasificación, vectores, agrupación y síntesis. Procesa hasta diez notas de las últimas 36 horas por ejecución, con una reserva por nota, Llama 3.2 3B, máximo 850 tokens de salida y 15 s por llamada. Solo publica respuestas válidas. Los estados started, invalid y failed no se reintentan automáticamente, incluso tras una interrupción.

## Prueba local

Ejecutar `npm ci`, `npm run seed:phase1` y `npm run dev`. Abrir http://localhost:8787. La semilla opcional inserta dos fichas ficticias con enlaces de ejemplo en D1 local aislada. Sin semilla, una base nueva empieza vacía. La configuración local no activa cron ni conecta IA. Para recorrer la ingesta con RSS e IA simulados, ejecutar `npm test -- tests/cards.test.ts`.

- Node 26.13.1, 382 pruebas en 13 archivos, `npm run typecheck` y `npm run build` pasaron. Vitest deja localStorage a jsdom para evitar el global sin inicializar de Node 26.
- Wrangler local en el puerto 8796 sirvió la portada y /api/cards. El cliente compilado ejecutado en jsdom mostró dos fechas y una sola ficha al seleccionar Economía. Servidor detenido.
- Sin evaluación visual en navegador por falta de acceso. No se consultaron feeds en vivo ni Workers AI. Quedan sin medir calidad editorial, interpretación de fechas, cobertura, latencia y costo real. Los controles de fragmentos literales, cifras y emisores no garantizan fidelidad semántica.
- Sin despliegues, D1 remota ni cambios en la configuración de producción.
