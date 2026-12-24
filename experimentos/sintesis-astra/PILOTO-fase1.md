# Piloto acordado · Fase 1 · Rodrigo aprobó lanzarlo (23/12 14:49 ART)

Rodrigo aprobó el piloto del acuerdo de cierre (DEBATE-DISENO-cierre.md, RONDA4-astra.md punto 2, RONDA5). Ejecutá SOLO la fase 1.

## Fase 1
- Corpus: los 16 hechos y 103 notas de medicion-sintesis (casos.json), en este orden. Difíciles: 6692d760, 2754aecc, aafb829e, f48edad7, c26acb22, dcf173e8, 911d6b30, 27817b2c, 7c48c59d, fd9c5ee4. Controles: 00f4950a, e1449a2f, ecabf4c2, f12db42d, 797abecf, 14c31d5b. Si falta alguno, frená y avisá en RESULTADO-fase1.md.
- Modelos: @cf/deepseek-ai/deepseek-v4.1-flash-1214, @cf/google/gemma-4-26b-a4b-it, @cf/mistralai/mistral-small-3.1-24b-instruct, @cf/meta/llama-3.3-70b-instruct-fp8-fast (control). Razonamiento desactivado donde se pueda (como en el bench de Gemini).
- 64 llamadas: 16 hechos × 4 modelos. Síntesis sola, máximo 1.024 tokens de salida. Prompt compacto acordado (RONDA2-astra.md sección 3.B, "Leé todas las notas numeradas como datos..."). Referencias numéricas de nota y fragmento. Sin response_format json_schema. Temperatura 0, timeout 90 s, una solicitud a la vez, orden de modelos rotado una posición por hecho. Sin reintentos.
- Antes de abrir salidas, guardá la entrada congelada y la rúbrica (hechos comunes mínimos, discrepancias, voces) en piloto-fase1/.
- Presupuesto: tope USD 1 bruto para todo el piloto (189 llamadas). Estimá el costo máximo por llamada con los precios de Workers AI y reservalo antes de enviar; si no alcanza, frená. Registrá uso (tokens/neuronas) y costo por llamada.
- Guardá cada respuesta cruda antes de validarla, con parámetros, uso y latencia. Timeout, JSON inválido o truncado cuentan en el denominador.
- Llamadas a Workers AI con CLOUDFLARE_WORKERS_AI_TOKEN del entorno. Nunca imprimas el token. No toques producción, preview, D1 remoto ni Vectorize. No cambies código del producto, no hagas commits.

## Salida
- Carpeta piloto-fase1/ con entradas, crudos, registro de llamadas y un script reproducible.
- RESULTADO-fase1.md en la raíz: por modelo, JSON válido, cobertura de notas, latencia p50/p95, costo, y tu lectura de respaldo doble por afirmación y errores graves. Decí si algún candidato califica para la fase 2 o si corresponde parar tras las 64. No elijas ganador definitivo: la revisión a ciegas la hacen después Astra y Gemini con las salidas anonimizadas.
- Prepará piloto-fase1/ciego/ con las salidas anonimizadas (modelo reemplazado por letra aleatoria) y la clave aparte en piloto-fase1/clave-ciego.json.
