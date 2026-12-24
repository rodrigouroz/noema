# Noema · Ronda 4 · Posición de cierre de Astra

## 1. Fichas por nota

**Implementar por defecto una tarea por versión de nota, en paralelo con la síntesis.** Elijo este diseño porque usa el mismo mecanismo para la primera edición, las altas y las correcciones. Si el JSON de la síntesis se trunca, las fichas siguen disponibles. La generación conjunta con reparación selectiva también permite reutilizarlas, pero exige un segundo camino para producirlas.

Las [seis salidas conjuntas](RONDA3-astra.md#L7) cubrieron todas las URL de solo tres hechos. El [piloto separado](PROPUESTA-astra.md#L83) logró 14/16 fichas con validación básica, mediana de 1,23 s y 15,8 neuronas por nota. Ninguno demuestra superioridad editorial. Adopto la [regla de Gemini](RONDA3-gemini.md#L12) para cambiar a conjunta solo si produce al menos tantas ediciones publicables, sin errores graves ni peor cobertura o atribución, y ahorra **al menos 20 % por edición**, incluidas las actualizaciones.

## 2. Protocolo elegido

Elijo el [piloto de 16 hechos y 103 notas](RONDA2-astra.md#L83). Permite comparar cuatro redactores y ambos métodos de fichas sobre el mismo corpus con un presupuesto cerrado. El otro protocolo cubre más hechos, pero sus 162 llamadas iniciales dejan el A/B fuera de esa cifra.

**Presupuesto nuevo propuesto: hasta 189 llamadas, sin reintentos, con tope de USD 1 bruto de IA.** Es un límite de gasto, no una predicción. Reservar el costo máximo de cada pedido antes de enviarlo y detenerse si no alcanza. El piloto no se ejecutó. La confirmación posterior en 100 hechos nuevos requiere presupuesto aparte.

| Fase | Procedimiento | Llamadas |
|---|---|---:|
| Redacción | Los 10 casos difíciles y 6 controles de Astra × DeepSeek V4.1 Flash, Gemma 4 26B, Mistral Small 3.1 y Llama 3.3 70B. Máximo 1.024 tokens. | 64 |
| Fichas | Reutilizar las 16 síntesis del mejor candidato sin errores graves. Comparar 103 fichas individuales de hasta 384 tokens con 16 generaciones conjuntas de hasta 4.096. | 119 |
| Actualización | Repetir ambos formatos sin la última nota de AySA `aafb829e`, ANSES e Insfrán. Usar las salidas completas para medir el costo de incorporarla. | 6 |

Mismos textos limpios, fragmentos numerados y prompt por brazo. Temperatura cero, 90 s, orden rotativo, sin esquema forzado y razonamiento adicional desactivado cuando corresponda. Astra y Gemini revisan a ciegas cada afirmación y ficha. Kai desempata. Priorizar síntesis completas con doble respaldo, luego cobertura, costo y p95. Si ningún candidato califica, detenerse tras 64 llamadas. Incluir fallas en los denominadores y el gasto.

## 3. ACUERDO

1. **Arquitectura.** Un Worker hexagonal, seis Cloudflare Queues con colas de fallos, D1 como fuente de verdad y sin Durable Objects.
2. **Recuperación.** Cron cada 15 minutos para feeds vencidos y avisos perdidos. Guardar resultado y sucesores juntos. Controlar duplicados, revisión, vencimiento, reintentos y alertas por tarea.
3. **Ingesta.** Limpiar, normalizar, deduplicar y versionar notas. Aislar cada feed. Tras tres 403 consecutivos, espaciar seis horas las consultas a ese origen.
4. **Clasificación.** Separar interés público de tono. Recuperar errores técnicos sin perder pendientes al cumplir 36 horas.
5. **Agrupado.** BGE-M3 y juez 70B sobre hasta cinco hechos distintos. Conservar cada enlace y contar medios distintos. Un timeout no crea un hecho. Detectar particiones y exigir confirmación humana antes de fusionar.
6. **Síntesis.** Al tercer medio, congelar todas las notas permitidas de la edición y activar síntesis y fichas en paralelo. Reservar capacidad para redacción objetiva AP/Reuters. Resolver referencias numéricas en servidor.
7. **Evidencia.** Titular sustentado, al menos un hecho común y dos medios que respalden cada afirmación completa. Atribuir discrepancias. Doce palabras coincidentes son señal de revisión, sin veto automático.
8. **Fichas.** Aplicar la decisión del punto 1. Mostrar tono del narrador, encuadre y subjetividades con fragmento y voz. Sin inferir omisiones ni puntuar medios.
9. **Publicación.** Activar atómicamente una edición inmutable con síntesis aprobada y una ficha válida por nota. Conservar solo la última edición compatible. AR usa su propio conjunto de notas.
10. **Página.** Arriba, síntesis y referencias. Debajo, cada nota con medio, enlace, hora y ficha. Sin edición válida, ocultar hechos de tres o más medios y devolver 404 por ID. La vista de uno o dos medios queda a decisión de Rodrigo.
11. **Validación.** Aplicar el protocolo del punto 2. Confirmar en 100 hechos nuevos con cero errores graves u omisiones inventadas, al menos 98 % de respaldo doble, 95 % de voces correctas y 95 de 100 ediciones completas en menos de 15 minutos.
12. **Entrega.** Verificar con TLA+/everystate recuperación, duplicados, vigencia y publicación completa. Migración aditiva en rama, prueba en preview y reversión segura. Producción solo con OK de Rodrigo.
