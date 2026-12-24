# Noema · Revisión del panel de administración

**Aprobaría una bandeja acotada para agrupado.** La [propuesta de Gemini](ADMIN-MVP-gemini.md) completa la confirmación humana de fusiones que ya exigía el [acuerdo](RONDA4-astra.md#3-acuerdo). Extenderla de entrada a seis tipos de decisiones aumenta el trabajo de implementación y deja la carga editorial sin medir.

## Qué simplifica y qué agrega

Conservaría la detección de pares y el juez de pertenencia. Rodrigo podría confirmar o rechazar una fusión y resolver una nota dudosa entre candidatos concretos. Así se posterga un segundo juez y el reagrupado automático. La fusión automática ya estaba descartada. Todavía hay que implementar la operación segura sobre ambos hechos, sus enlaces y sus ediciones.

Haría una sola vista con evidencia, motivo, antigüedad y acciones, protegida por Access en página y API, con token e identidad autorizada verificados en el Worker. Agrega permisos, auditoría, tratamiento de conflictos y recuperación. Los reportes existentes apuntan al hecho, sin identificar necesariamente una nota ([esquema](migrations/0001_init.sql#L37)). Los usaría como evidencia agrupada. Postergaría su gestión individual, la clasificación manual y la edición de oraciones. Mostraría fallos agotados con diagnóstico y reintento acotado sobre la versión vigente. Un error técnico sigue el circuito de recuperación automática.

## Carga de Rodrigo

**Medido.** El [corte local](prod-clusters-3plus.json) contiene 54 hechos de tres o más medios y 297 notas. Sus fechas de publicación abarcan 40 h 50 min, sin indicar cuándo habría entrado una revisión. Hay 20 listos, 28 pendientes y 6 fallidos. De los 11 identificadores del [registro de rechazos](rechazos-por-cluster.json), 10 están en el corte, incluidos los 6 fallidos, 3 pendientes y 1 listo. Hay un par AySA confirmado. Los 18 hechos con algún medio repetido pueden contener notas legítimas. El [piloto](RESULTADO-fase1.md) obtuvo 2 síntesis completas en 64 intentos sobre casos seleccionados, sin reintentos ni prueba de fichas.

**Supuesto.** Los cuatro rangos suman 5–15, pero omiten reportes y pueden solaparse. Faltan los casos descartados antes del agrupado, fallos finales por ficha y tiempo de resolución. Tampoco se sostienen los 5–10 minutos ni el ahorro en semanas. Durante siete días en sombra contaría altas únicas por tipo y versión, resoluciones, pendientes al cierre, edad máxima y hechos bloqueados. Cronometraría una muestra real por tipo antes de comprometer tiempo diario. Un volumen alto justifica revisar la causa, no automatizar por sí solo.

## Publicación y concurrencia

El encaje hexagonal funciona si la bandeja vive en D1 y usa los mismos casos de uso y seis colas. **Resolver una revisión nunca habilita publicar por sí solo.** Para tres o más medios, activar atómicamente por ámbito una edición inmutable con síntesis aprobada sobre todas sus notas y una ficha válida por cada versión exacta. «Texto insuficiente» requiere cumplir el contrato de ficha. Quitar una oración obliga a revalidar titular, núcleo y respaldo. Ante una adición puede seguir la edición anterior íntegra sin mostrar la nota nueva. Al mover, retirar o fusionar, invalidar las ediciones incompatibles de ambos lados en la misma operación. Sin edición compatible, ocultar y devolver 404 por ID.

**Corregiría el paso 2 de Gemini.** D1 y el envío a Queues no comparten transacción. Guardar juntos decisión, actor, efectos y trabajos sucesores durables en D1. Condicionar todas las escrituras a ganar la resolución y verificar ambas revisiones, pertenencia y versión de nota. Un cambio de cero filas no aborta por sí solo el lote. Usar par ordenado con sus revisiones para deduplicar fusiones. Repetir la misma solicitud devuelve el resultado guardado. Una decisión incompatible recibe 409. El cron de 15 minutos recupera avisos perdidos y cada consumidor comprueba vigencia e idempotencia.

**TLA+/everystate.** Modelar revisión abierta → resuelta, descartada o superada por cambios, y trabajo pendiente → tomado → completado o agotado, con retorno a pendiente al vencer el lease. Intercalar doble clic, fusiones A+B y B+C, llegada de una nota, caída tras confirmar en D1 y respuesta tardía. Verificar una sola decisión efectiva, pertenencia única, ausencia de efectos obsoletos y publicación completa. Con recuperación y consumidores disponibles, todo trabajo debe avanzar o quedar en fallo visible. La intervención de Rodrigo no se presume inmediata.
