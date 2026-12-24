# Noema · Ronda 1 · Astra

**Publicaría primero un comparador de coberturas que pueda terminar cada ciclo sin generar una síntesis.** Mantendría el cron, el lease, D1 y el agrupado en dos etapas. Pausaría la generación, los tonos y las actualizaciones automáticas de síntesis. Conservaría los enlaces, las decisiones y las síntesis válidas ya publicadas, identificadas como una foto de la cobertura de ese momento. Aceptaría algunas historias partidas antes que mezclar hechos o perder la ingesta. Sin otra cola, otro cron, más llamadas pagas ni borrado de datos.

Revisión estática de `04c2a51`. Las mediciones y los ejemplos son los de `DOSSIER-debate.md:24-55`, no observaciones independientes. La configuración activa es la informada allí. Cito los archivos de pipeline relativos a `src/pipeline/`. Las pruebas que siguen son propuestas para otra etapa. No ejecuté pruebas, modelos, consultas ni llamadas externas.

## P0 · Recuperar el control de la corrida

### 1. El lease corta escrituras tardías, no detiene al Worker

**Verificado.** Hay 17 fallidas de 60 terminadas, todas de 240–326 s y con el error de propietario según el dossier (27–32). El reloj de SQLite fija 240 s sin renovación. Si falta la fila, cambió el dueño o venció, la guarda intenta insertar NULL para revertir **ese lote** (`lease.ts:1-3,11-38`, `migrations/0002_pipeline_sync.sql:1-5`). La duración respalda fuertemente el vencimiento. El mensaje solo no distingue las tres causas ni identifica la llamada lenta. Los lotes anteriores sobreviven. La excepción que llega al catch exterior marca `failed`, el cierre actualiza el registro propio sin guarda y libera por dueño (`run.ts:346-392`). No toda pérdida produce ese error, por ejemplo la lectura de síntesis puede devolver cero filas y seguir de largo (`run.ts:248-257`).

**Decisión.** Conservar TTL, guarda transaccional y liberación condicional. Detener la corrida ante pérdida confirmada, distinguirla de un error genérico de D1 y registrar la última operación iniciada. Ninguna continuación tardía puede iniciar escrituras. Un lote enviado cuyo resultado se desconoce se reconcilia leyendo el estado al retomar, sin repetir a ciegas. Cerrar solo el registro propio aún en `running`. Ante caída sin cierre, el siguiente dueño puede marcar como interrumpidas corridas anteriores todavía abiertas, sin que un cierre tardío revierta ese estado.

**Límite de la garantía.** Si D1 no responde, el proceso muere o el runtime se suspende, ningún temporizador local garantiza terminar ni guardar el cierre antes de 240 s. Sí podemos acotar la espera bajo un reloj que avanza y operaciones de cierre acotadas, y garantizar que un dueño vencido no pueda aplicar otro lote. Probar dos dueños, expiración exacta, respuesta tardía, caída entre lotes y cierre ambiguo. Exigir cero escrituras aceptadas por la guarda vencida, cero liberaciones ajenas y un solo estado terminal por corrida recuperada. Extender `tests/sync.test.ts:159-186` y `tests/integration.test.ts:366`.

### 2. Los 60, 75 y 90 segundos se cuentan desde el mismo inicio

**Verificado.** No se suman. En `on` no se ejecutan ni el backlog de Vectorize ni la reparación de 75 s (`run.ts:16-18,31-43,63-67,89-98,211-229`). Sí puede correr la limpieza de shadow al final (`run.ts:338-345`). Hay tres vías de exceso.

- Los feeds van primero, con cuatro trabajadores. Cada uno puede empezar cerca de 90 s, esperar hasta 15 s de red, procesar XML, calcular hashes y escribir lotes de 50 sin revalidar el tiempo. Se espera a todos. Si ya pasaron 90 s se sale antes de clasificar (`feeds.ts:8,49-70,104-166`, `rss.ts:117-141`, `run.ts:63-64`).
- Antes de 60 s se admite una nota por vez. El proveedor opcional de triage tiene 5 s, pero Workers AI y el embedding carecen de límite local. La ventana se carga por páginas y cada vector se compara con todos los miembros. Solo el juez tiene carrera contra 4 s y aborto (`run.ts:113-159`, `triage.ts:8-15,21-44`, `two-stage.ts:69-116,119-136,151-194,212-242`).
- Si se llegó a síntesis, `attempted === 0 || admit()` permite iniciar la primera incluso después de 90 s. Las siguientes pueden cruzar el límite. Cada trabajo permite **dos** generaciones de hasta 4096 tokens sin timeout local (`run.ts:230-247,258-284`, `src/prompts/neutral-synthesis.ts:30-39,130-140`). El indicador final incluye hasta la liberación y no atribuye tiempo (`run.ts:371-391`).

**Hipótesis principal.** Síntesis puede explicar la cola larga, especialmente con muchos artículos. No hay trazas por etapa para imputarle las 17 fallas ni explicar el cambio nocturno. Un embedding colgado alcanza por sí solo.

**Cambio mínimo.** Un vencimiento absoluto al inicio +90 s. Como valores iniciales a validar, feeds hasta +30 s, trabajo útil hasta +80 s y 10 s para drenar y cerrar. Si hay pendientes al inicio, darles el primer turno acotado dentro de esos 30 s. Reutilizar tiempo libre. Ordenar feeds debidos por intento más antiguo, con desempate estable. Antes de cada espera, página, lote y alternativa de proveedor, calcular el tiempo restante. Limitar cada espera al menor entre su tope y el remanente, propagar aborto donde exista, descartar respuestas tardías y detener nuevas llamadas al proveedor si una queda sin cancelar. Una carrera de promesas no cancela trabajo remoto ni deshace D1. Limitar también trabajo síncrono por tanda. Un corte local deja el feed incompleto, sin éxito ni penalización HTTP. La deduplicación permite retomarlo. Eliminar la excepción de primera síntesis. No aumentar topes de llamadas ni gastar el ahorro en más IA.

**Cómo decidir.** Registrar por corrida inicio y fin de fase, tiempo de pared de feeds, esperas por proveedor y D1, páginas, tamaños, trabajo diferido, último paso y margen al cierre. No sumar las cuatro esperas paralelas como tiempo de pared. Con reloj falso inyectar esperas de 1, 95, 250 s e infinitas en cada fase, incluso tras el primer rechazo. Comparar la misma carga grabada con y sin síntesis, sin invocar modelos. Si persisten excesos sin generación, investigar el tramo medido. En una futura preview aislada con dobles gratuitos, exigir durante 96 ciclos cero pérdidas de lease, máximo inferior a 240 s, p99 ≤90 s y cola activa sin crecimiento sostenido a igual carga. Reportar máximos, cobertura y cortes aunque el estado sea `ok`. Reemplazar expectativas de admisión obsoletas en `tests/sync.test.ts:187-220,1128,1347`.

### 3. La síntesis compite con la base y su contador no mide trabajo histórico

**Verificado.** De 51 grupos, 20 están listos, 25 pendientes con contador cero y 6 agotados. Se seleccionan hasta diez dentro de 36 h de creación, con tres medios, plazo cumplido y menos de tres fallos. Pendientes primero, luego más medios y actualización más reciente. Un listo requiere dos medios adicionales y una hora (`run.ts:19-21,233-246`). Se envían todos los artículos. Se exige JSON estricto, URL exacta, dos medios distintos por hecho, ningún tramo normalizado de 12 palabras copiado de extractos y un tono por URL. Una sola infracción invalida todo. “Generation failed” agrupa errores no reconocidos (`src/prompts/neutral-synthesis.ts:5-25,42-105,117-139`).

El primer rechazo se registra antes del reintento interno. Solo el fallo final confirmado con revisión vigente suma un intento y un error que puede volver `partial` la corrida. Hay esperas de 15 y 30 minutos. Al tercero un pendiente pasa a `failed`, un listo conserva su síntesis. Un medio distinto reinicia intentos y espera, incluso antes del agotamiento. El éxito también reinicia. Una pérdida de lease puede impedir registrar el fallo final (`run.ts:175-182,267-335,350-355`). Los 107 rechazos del dossier no son 107 trabajos fallidos.

**Refutación parcial.** Cero no significa “nunca llegó”. El dólar con 13 rechazos y contador cero es el contraejemplo del dossier (44). El orden permite postergación indefinida bajo demanda continua, pero la foto no demuestra cuántos quedaron sin turno. Para saberlo, cruzar por grupo y corrida elegibilidad, posición, inicio de cada generación, revisión, medio nuevo y resultado confirmado. Medir tiempo desde el tercer medio hasta el primer inicio y cuántos vencen sin inicio. Probar con más de diez elegibles y altas continuas en los grandes.

**Decisión.** Pausar antes de consultar la cola. La lista no exige `ready` y el detalle ya admite ausencia de comparación (`src/index.ts:83-105,137-148`, `client/Detail.tsx:270-280`). Ocultar la columna de tono cuando falten datos. Mostrar “Cobertura sin síntesis”, sin prometer procesamiento ni atribuir consenso a medios agregados después. Separar salud de ingesta, disponibilidad de fuentes y cobertura de síntesis. No maquillar errores. Verificar cero generaciones, ausencia de mutaciones por trabajos pausados y conservación de listos, enlaces y atribuciones al adjuntar notas.

**Solo si se decide recuperarla** probar primero con respuestas guardadas una generación por turno, sin tonos, sin regeneración automática, con referencias por identificador resueltas localmente y los controles de fuentes y copia intactos. Una primera oportunidad por orden de elegibilidad antes de repetir. Tope persistente por grupo que no se reinicie con cada alta, reservando el turno antes de llamar si se exige un límite incluso ante caídas. Esto cambia la semántica actual y requiere modelado previo. No reactivar sin medir validez editorial, cobertura, espera, llamadas y duración frente a la base estable.

## P1 · Que cada nota tenga un destino explícito

### 5. La cola deja de ver notas que siguen figurando como pendientes

La ingesta filtra a 36 h y la selección vuelve a filtrar por publicación, ordena por puesto dentro del medio, primero las más nuevas, y toma 80. Puede procesar solo un prefijo o ninguna. No hay transición de vencimiento en ese circuito (`cluster.ts:2`, `feeds.ts:107-121`, `run.ts:113-140`). Las dos notas del dossier (25) quedan fuera. Por sus fechas ya tenían unas 34 h al reinicio. No sabemos cuándo entraron ni si falló su procesamiento.

**Propuesta.** Mantener la ventana actual. Distinguir por consulta pendiente activa de vencida sin clasificar, sin inventar un rechazo editorial ni borrar filas. Reservar el primer turno para la elegible más próxima a vencer, luego alternar rescate y orden balanceado actual, sin repetir IDs. Evitar que una falla persistente monopolice el turno mediante aplazamiento acotado. Probar el borde exacto de 36 h, ráfagas de un medio, una sola plaza por corrida y una nota que siempre falla. Medir vencidas por cohorte, p95 de espera desde captura y cobertura por medio. Aceptar si bajan vencimientos sin concentrar cobertura. Con sobrecarga sostenida no prometer que todas se clasificarán.

### 6. Una abstención técnica se publica como decisión definitiva

Con candidatos, `budget` incluye tanto cupo agotado como reloj vencido. Con 80 notas y 80 llamadas posibles, una por nota, el reloj es la explicación esperable si rigió esa configuración. Timeout, error del juez y falta de presupuesto usan el ID propio. Se confirman clasificación, membresía, decisión y vector juntos. Un fallo de embedding en cambio deja la nota pendiente (`two-stage.ts:183-191,208-245,260-297`, `run.ts:142-188,205-209`). No se reconsidera esa asignación, aunque otra nota sí puede unirse después. Los 11 timeout y un budget entre 895 decisiones no explican por sí solos todas las particiones.

**Propuesta.** Separar en métricas falta de tiempo, cupo, error y rechazo editorial. Si no cabe el juez, diferir antes de publicar. Para timeout o error permitir a lo sumo un segundo turno en otra corrida dentro del cupo existente, solo si se puede reutilizar el trabajo y no aumentar el gasto. Guardar la reserva antes de invocar, con ID de corrida y reanudación tras caída. Sin membresía ni decisión final durante la espera. Al agotar, publicar separado con motivo técnico si sigue vigente. Si falta capacidad, conservar la salida separada actual y posponer el reintento. No reabrir decisiones históricas. Probar timeout seguido de acierto, doble error, caída tras reserva, vencimiento y respuesta tardía. Exigir una sola membresía, cero llamadas extra sobre el presupuesto de referencia y medir uniones correctas recuperadas frente a latencia y notas desplazadas.

## P2 · Mejorar la lectura y medir el agrupado antes de tocarlo

### 4. Los grupos partidos persisten

En `on` se elige un único destino para la entrante. No se unen grupos establecidos. Tampoco arreglaría esto volver al reparador anterior, que protege grupos con vectores v4 (`run.ts:160-188,212-215`, `reembed.ts:33-41`). El dossier simplifica la entrada del modelo. El embedding usa título y extracto limpio si aporta contenido, con bajada como alternativa. El juez sí ve título y bajada. Se corta en 15 miembros antes de deduplicar a cinco grupos con similitud ≥0,65. El representante preferido es el fundador, que puede diferir del vecino más cercano (`two-stage.ts:30-43,119-150,217-241`, `cluster.ts:23-53`).

**Propuesta.** No fusionar automáticamente. Etiquetar pares de Maradona, AySA, cadena nacional, Bolsonaro y servicios por fecha, lugar y evento. Separar ausencia de candidato, desplazamiento del top, rechazo y fallo técnico. Los 502 sin candidato no son necesariamente errores. Con vectores locales o sintéticos comparar el orden actual contra máximo por grupo antes del corte y mostrar al juez el miembro que produjo ese máximo. Medir recuperación del grupo correcto entre cinco y precisión de las uniones con evaluación humana ciega. No adoptar si suben las mezclas o el costo. Sin respuestas comparables, solo se puede validar recuperación. Las particiones existentes seguirán visibles.

### 8. Las uniones dudosas requieren negativos difíciles

El filtro de ruido no excluye opinión, la regla local de triage solo reconoce ciertos prefijos y se usa como último recurso. El juez pide hecho puntual pero no recibe sección ni fecha explícita de publicación (`noise-filter.ts:23-46`, `triage.ts:17-48`, `two-stage.ts:17-27,139-150`). No se puede reconstruir qué camino tomaron Perfil o cabotaje con los ejemplos solos.

**Propuesta.** Probar abstención ante hechos incompatibles y aportar fecha local y sección cuando existan, sin veto global por género o edad. Incluir columnas distintas, paquete económico frente a cabotaje, mismo tema en distintos días y positivos con títulos dispares. Medir falsos positivos y negativos por separado en muestra reservada, incluyendo pares aleatorios. Solo adoptar si mejora precisión sin empeorar particiones ni gasto. No bajar el umbral para compensar.

### 7. El título puede venir de tres lugares

RSS limpia HTML y espacios, el alta copia el primer título y una síntesis válida lo reemplaza. El esquema solo controla longitud y texto no vacío. En grupos mixtos se usa la nota visible más reciente (`rss.ts:40-49,67-68`, `run.ts:162-168,321-329`, `src/prompts/neutral-synthesis.ts:5-9`, `src/index.ts:75-87,136-146`). No atribuir la coma al modelo sin comparar originales, estado y versión.

**Propuesta.** Para lista y detalle usar la misma selección determinista entre títulos visibles. Preferir uno completo y descriptivo frente a fragmentos, rótulos de galería o adornos iniciales. Atribuir el título elegido al medio, conservar originales y, si ninguno mejora, mostrar el original atribuido sin inventar texto. Probar los tres ejemplos y controles con cifras, signos y citas. Exigir coincidencia lista/detalle, cero filtraciones de alcance y menos títulos defectuosos en revisión ciega.

### 9. Varias notas de un medio no son varias fuentes

El hash deduplica URL normalizada, la unicidad es por artículo y la cuenta es de medios distintos. El detalle trae todas las notas (`rss.ts:11-19`, `feeds.ts:117-123`, `migrations/0001_init.sql:9,26-28`, `run.ts:175-182`, `src/index.ts:130-148`, `client/Detail.tsx:137-166`). Los 46 casos no prueban duplicación editorial. Sí pueden ocupar puestos entre los 15 vecinos y agrandar la síntesis.

**Propuesta.** Una nota principal por medio en la comparación y las demás desplegables. Sin prohibir membresías. Probar tres de TN y dos de otros medios, además de URLs con tracking. Esperar tres fuentes, cinco enlaces únicos recuperables y ningún reinicio de intentos por una nueva nota de TN. Medir cuántos candidatos diferentes se perdían por el corte previo.

### 10. Infobae rechaza solicitudes, causa externa desconocida

Son tres rutas de categoría con intervalo de 30 min. El cliente se identifica como Noema y falla antes de parsear ante HTTP 403. Ya hay espera independiente por URL desde 15 min hasta 6 h y reinicio al éxito (`src/sources/catalog.ts:18,24,38-45`, `rss.ts:117-141`, `feeds.ts:8-11,69-103,141-154`). El primer reintento puede llegar antes del intervalo normal. No hay evidencia de bloqueo permanente, motivo preciso ni relación causal con el lease.

**Propuesta.** Conservar el aislamiento y mostrar cobertura degradada por URL y última captura útil. No añadir proxies, suplantación ni reintentos inmediatos. Reproducir 403 repetidos junto a un feed sano y luego 200 con RSS válido. Comprobar secuencia 15/30/60/120/240/360 min, independencia y recuperación. Medir antigüedad del último éxito con artículos y aportes por ruta. Si persiste, revisar disponibilidad de rutas oficiales antes de reemplazarlas.

## Qué exigir a TLA+ y a las pruebas

Los modelos actuales son acotados. `formal/README.md:161,233` explicita omisiones. Un resultado sin errores no demuestra latencias, progreso ni calidad editorial.

- **PipelineSync** (`formal/PipelineSync.tla:120-149,186-221,250-281,414-447,477-533`). Conservar exclusión, propietario vigente, revisión, preservación de listos y aislamiento de feeds. Añadir fases, reloj, cierre, corte, caída y retorno tardío. Ninguna admisión fuera de plazo, ningún éxito de feed incompleto, ningún cierre ajeno o doble, ninguna generación en pausa. Modelar recuperación con otro dueño. Si se reactiva síntesis, modelar varios grupos y reservas, modificar explícitamente el reinicio de `RetrySafety` y exigir que un resultado obsoleto no cambie contenido ni contadores. Probar progreso solo con reloj, terminación de esperas y servicio justo explícitos.
- **TwoStage** (`formal/TwoStage.tla:36-68,74-91`). Hoy `failure` y `budget` son definitivos y `Durable` los congela. Agregar espera previa al commit, reserva persistente, expiración individual y reinicio. Exigir estados disjuntos, conservación, límite por corrida y por nota, ninguna publicación parcial, solo `join` reutiliza grupo vigente y decisión final inmutable. Modelar cola con plazas escasas y llegadas. Bajo capacidad suficiente y fallos acotados comprobar avance del turno de rescate. Vencida nunca equivale a clasificada.
- **VectorRepair** (`formal/VectorRepair.tla:16-18,184-196`). Mantener protección v4, una membresía, conservación y publicación previa al cambiar de modo. Una futura fusión exigiría revisar también `Durable`, votos, referencias, revisiones y síntesis de ambos extremos. El modelo legado no la autoriza.
- **ScopeFilter** (`formal/ScopeFilter.tla:77-99,232-272`). Preservar admisión geográfica, recuento visible y ocultamiento de síntesis mixta. Extender la vista para comprobar que título, medio y enlaces desplegables provengan exclusivamente de miembros visibles.

En una implementación futura correr los cuatro modelos con sus CFG y everystate local, incluyendo controles negativos al quitar una guarda o permitir una segunda publicación. Complementar con reloj falso, dobles de red e IA y pruebas de transacciones aisladas. No usar preview con servicios facturables. Frenar el avance si hay una escritura tardía, pérdida de membresía, exposición fuera de alcance o aumento del gasto.

## Desacuerdos que espero en la ronda 2

1. **Renovar el lease o extenderlo.** Mantendría 240 s. Reconsideraría solo si trazas muestran trabajo indispensable, acotado y sano que no cabe tras retirar generación.
2. **Salvar síntesis primero o moverla a otro Worker.** Prefiero pausarla. Otro consumidor introduce coordinación y no corrige el rechazo de una salida completa por un tono. Volvería a discutirlo con datos de utilidad, costo y espera por grupo.
3. **Fusionar, prohibir notas del mismo medio o acortar la ventana.** Ningún ejemplo cuantifica el daño neto de esas reglas. Primero corregir la presentación y evaluar pares etiquetados. Si dos opciones empatan en calidad, elegir la que tenga menos estados y llamadas.
