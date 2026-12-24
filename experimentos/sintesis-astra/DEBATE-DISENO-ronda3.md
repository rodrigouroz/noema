# Noema · Cierre de la ronda 3 · Astra

## 1. Cotejo de las dos posiciones

Leídas [Ronda 2 de Astra](RONDA2-astra.md) y [Ronda 2 de Gemini](RONDA2-gemini.md), confirmo los cuatro puntos.

- **Transporte.** Coincidimos en seis Cloudflare Queues desde el inicio, D1 y un cron corto. Tomamos Workers Paid como supuesto por lo informado por Rodrigo. Queda verificar la habilitación del plan antes de implementar.
- **Hechos partidos.** Retiro el desacuerdo que anoté en la ronda 2. Ambos proponemos detectar pares y exigir confirmación humana para fusionar.
- **Fichas.** La diferencia era cuándo generarlas. Acepto la propuesta de Gemini para la primera edición.
- **Uno o dos medios.** Acepto conservar por ahora la vista actual, aislada de los pendientes de tres o más medios. Rodrigo decide su continuidad en el nuevo lanzamiento.

## 2. Decisión sobre las fichas

**Generación conjunta inicial, validación y reparación independientes por versión de nota.** [Gemini midió](PROPUESTA-gemini.md#L157) seis respuestas conjuntas con JSON y cobertura exacta de enlaces en tres hechos de 4, 7 y 13 notas. Eso justifica probar primero una sola llamada. Aún falta demostrar fidelidad y ahorro. [Mi piloto separado](PROPUESTA-astra.md#L83) obtuvo 14/16 fichas Mistral con validación básica, a 15,8 neuronas por nota. Es una vía concreta para reparar faltantes.

Si llega la octava nota, se vuelve a redactar sobre las ocho y se genera solo la ficha nueva. Las siete válidas se reutilizan. Si falla únicamente una ficha, se conserva la síntesis.

## 3. ACUERDO

1. **Arquitectura.** Un Worker hexagonal. Dominio editorial independiente de RSS, D1, Queues y Workers AI mediante puertos y adaptadores. Seis colas con consumidores y colas de fallos propias. Sin Durable Objects.
2. **Recuperación.** Cron cada 15 minutos para feeds vencidos y pendientes huérfanos. D1 guarda resultado y sucesores atómicamente. Procesar por etapa, entidad y versión, con vencimiento, reintentos acotados, alertas y protección contra duplicados o escrituras tardías.
3. **Ingesta.** Normalizar URL, limpiar, deduplicar y versionar cambios. Tras tres 403 consecutivos, espaciar seis horas solo ese origen y hacer una sonda.
4. **Clasificación.** Separar interés público de tono. Registrar motivo y recuperar fallas técnicas sin descartar notas al cumplir 36 horas.
5. **Agrupado.** BGE-M3, hasta cinco hechos distintos y juez 70B. Conservar todos los enlaces y contar medios distintos. Un error técnico se reintenta. Los pares sospechosos van a revisión humana.
6. **Síntesis.** Al tercer medio, congelar todas las notas permitidas de la edición. Con capacidad reservada, pedir síntesis objetiva AP/Reuters y fichas iniciales. Usar referencias numéricas y reconstruir enlaces en servidor.
7. **Evidencia.** Exigir titular sustentado y al menos un hecho común. Cada afirmación común debe estar respaldada íntegramente por dos medios distintos. Atribuir versiones y discrepancias. Doce palabras coincidentes son una señal de revisión, sin veto automático.
8. **Fichas.** Cola independiente para notas nuevas, modificadas o fallidas. Tono del narrador, encuadre y subjetividades con fragmento y voz. Sin inferir omisiones ni puntuar medios.
9. **Publicación.** Cambiar atómicamente el puntero a una edición completa con una ficha válida por nota. Sin edición válida, los hechos de tres o más medios quedan fuera de listas y devuelven 404. Conservar solo la edición anterior compatible durante actualizaciones.
10. **Página.** Arriba, síntesis con referencias y versiones atribuidas. Debajo, cada nota con medio, enlace, hora, ficha y alcance del texto analizado.
11. **Prueba posterior.** Adopto el [protocolo de Gemini](RONDA2-gemini.md#L70). Mismos 54 hechos y 297 notas para DeepSeek V4.1 Flash, Gemma 4 26B y Mistral Small 3.1. Son 162 llamadas iniciales con idéntico prompt compacto, temperatura cero, 4096 tokens, 90 s, sin esquema forzado, razonamiento desactivado cuando corresponda y orden rotativo.
12. **Decisión.** Astra y Gemini revisan a ciegas cada afirmación y ficha. Kai desempata. Con el mejor candidato, comparar generación conjunta y separada en 12 hechos, cuatro por tamaño, incluida reparación de una ficha y alta de una nota. Medir p50, p95 y costo por edición publicable, incluidos fallos.
13. **Validación.** Confirmar en 100 hechos nuevos. Exigir cero errores graves, al menos 98 % de afirmaciones con respaldo doble, 95 % de voces correctas y 95 % de ediciones completas en menos de 15 minutos. Entre opciones que cumplan, elegir la de menor costo. Si ninguna cumple, revisar el contrato.
14. **Entrega.** Verificar con TLA+/everystate duplicados, vencimientos, recuperación y publicación coherente. Migración aditiva en rama y prueba en preview, sin detener la síntesis. Producción solo con OK explícito de Rodrigo.

Esta ronda cierra la posición de Astra. Las pruebas quedan para después del acuerdo y con presupuesto nuevo.
