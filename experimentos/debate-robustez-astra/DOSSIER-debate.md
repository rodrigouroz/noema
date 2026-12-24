# Noema: problemas de la base en producción (dossier para el debate, 23/12/2026 09:40 ART)

## Pedido de Rodrigo
"Pásale todos esos problemas a Astra y Gemini y que debatan sobre cómo solucionarlos.
Prefiero tener pocas funcionalidades pero robustas. Siento que la base que tenemos es muy frágil todavía."

Objetivo del debate: una propuesta para que la base sea robusta, con pocas piezas, aunque eso implique sacar funciones.
No implementar nada. No tocar producción, preview, bases ni deploys. Solo leer código y datos locales.

## Contexto
- Noema: agregador neutral de noticias argentinas, multi-medio. Worker de Cloudflare + D1 + Vectorize + Workers AI. Cron cada 15 min.
- Código en producción: rama `feat/cluster-two-stage`, commit `04c2a51` (PR #6, sin mergear). `CLUSTER_MODE=on`, `CLUSTER_JUDGE_BUDGET=80`.
- 22/12 20:23 ART: se desplegó y se vació la base (clean slate). Rodrigo quería probar unas horas.
- Agrupado en dos etapas (`src/pipeline/two-stage.ts`): candidatas por similitud de título + bajada >= 0,65; un juez (Llama 3.3 70B) decide si es el mismo hecho leyendo título + bajada; timeout del juez 4000 ms.
  Las notas con timeout o sin presupuesto del juez quedan solas y no se reintentan.
  En modo on no se reagrupan grupos ya formados ni se fusionan grupos existentes.
- Pendientes = `articles.is_hard_news IS NULL`. `src/pipeline/run.ts`:
  - `RUN_BUDGET_MS = 90_000`, `PENDING_BUDGET_MS = 60_000`, `REPAIR_BUDGET_MS = 75_000`.
  - Las pendientes solo se toman si pasaron menos de 60 s desde el inicio, dentro de la ventana `WINDOW = 36 h` (`cluster.ts`), ordenadas por más nuevas de cada medio (`ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY published_at DESC)`), `LIMIT 80`.
  - Lease (`lease.ts`): TTL 240 s. Si la corrida pierde el lease, `write()` provoca `NOT NULL constraint failed: pipeline_leases.owner_id` y la corrida queda `failed` con error `pipeline`.
  - Síntesis: hasta 10 clusters por corrida, `source_count >= 3`, orden pendientes primero y más medios primero. `MAX_SYNTHESIS_ATTEMPTS = 3` con backoff 15/30 min; al tercer fallo pasa a `failed` hasta que entre un medio nuevo distinto.
- Specs formales existentes en `formal/` (TwoStage, PipelineSync, VectorRepair, ScopeFilter), se corren con `npx everystate`.

## Estado medido hoy 23/12 ~09:35 ART (base de producción y logs del Worker)
Notas: 897 en total, 895 clasificadas, 2 pendientes (las mismas dos de anoche, ya fuera de la ventana de 36 h: LPO "Vance fue abucheado..." publicada 21/12 09:46, Cronista "Murió el mito de los 2 litros de agua..." publicada 21/12 10:09).

Corridas desde el clean slate (22/12 20:30 hasta 23/12 09:30): 9 ok, 34 partial, 17 failed, 1 en curso.
- Las 17 failed son todas desde las 23:45 del 22/12. Duran entre 240 y 326 s (promedio 262 s).
- Los logs del Worker muestran en esas corridas: `D1_ERROR: NOT NULL constraint failed: pipeline_leases.owner_id`. O sea, la corrida superó el lease de 240 s.
- Las últimas tres (08:45, 09:00, 09:15) fallaron seguidas.
- Casi todas las corridas registran `budget_reached: true` (superan el presupuesto de 90 s). Las ok duran en promedio 83 s; las partial 157 s.
- Anoche a las 22:35 no había ninguna corrida fallida por lease. El problema apareció de noche y sigue esta mañana.

Síntesis (clusters con 3+ medios): 51 en total; 20 ready, 25 pending (los 25 con 0 intentos), 6 failed (agotaron 3 intentos).
Motivos de rechazo de síntesis en los logs desde el clean slate (incluye reintentos internos):
- "Verbatim excerpt": 48
- "Generation failed": 25
- "Insufficient sources": 11
- "Invalid JSON": 8
- "Missing tones": 7
- "Unknown URL": 4
- "Schema: sharedFacts.0.urls.0 (invalid_format)": 3
- "Unexpected tone URL": 1
El cluster más rechazado es Insfrán (6692d760, 10 medios, 23 rechazos, hoy failed). Le siguen el dólar de hoy (7c48c59d, 13 rechazos, pending con 0 intentos), cabotaje, Presupuesto 2027, dólar del martes, YPF RIGI, AySA.
Que haya 25 clusters pending con 0 intentos mientras unos pocos grandes se reintentan muchas veces sugiere que la síntesis no llega a los demás; hay que verificarlo en el código antes de afirmarlo.

Decisiones del agrupado acumuladas: join 275, no_candidate 502, reject 106, timeout 11, budget 1.

Calidad de agrupado observada:
- Hechos partidos en dos grupos: cadena nacional (8 medios) vs "shocks" (3); veredicto Maradona (5) vs "Fotogaleria NA del veredicto..." (3) y además "Se terminó la pesadilla..." (3); AySA en dos grupos (5 y 4 hoy); Bolsonaro allanamiento (3) vs investigación (3); dólar/clima con grupos de servicio repetidos por día.
- El modo on no fusiona grupos existentes, así que una partición queda para siempre.
- Títulos mal armados: ", el neurocirujano Leopoldo Luque fue condenado a 10 años de prisión." (empieza con coma); "Fotogaleria NA del veredicto..."; títulos con emoji "🔴 Dólar oficial hoy...".
- Uniones dudosas: columnas de opinión de Perfil agrupadas entre sí aunque tratan temas distintos; una nota de La Nación sobre el paquete económico en Diputados unida a cabotaje.
- 46 clusters tienen notas repetidas del mismo medio (por ejemplo 3 de TN en Presupuesto 2027).
- Feeds de Infobae AR: los 3 tienen fallas consecutivas (HTTP 403 en varios momentos).

## Problemas a resolver (lista para el debate)
1. Corridas que superan el lease de 240 s y terminan failed (17 desde las 23:45). Qué las hace lentas y cómo garantizar que una corrida siempre termine dentro del lease.
2. Presupuestos de tiempo encadenados (90 s corrida, 60 s pendientes, 75 s reparación) que casi siempre se exceden; entender qué etapa consume el tiempo.
3. Síntesis frágil: muchos motivos de rechazo, 6 clusters grandes failed, 25 pending sin intentos, corridas marcadas partial por síntesis.
4. Hechos partidos que nunca se fusionan.
5. Notas que vencen en la cola de pendientes (orden por más nuevas de cada medio + ventana de 36 h + admisión solo en los primeros 60 s).
6. Notas que quedan solas para siempre tras timeout o falta de presupuesto del juez.
7. Títulos canónicos mal armados.
8. Uniones dudosas (columnas de opinión, notas parecidas de otro hecho).
9. Repeticiones del mismo medio dentro de un grupo.
10. Feeds de Infobae con 403.

## Criterios de Rodrigo
- Pocas funcionalidades pero robustas. La base se siente frágil.
- Decisiones basadas en evidencia: cada propuesta tiene que decir cómo se probaría y qué medición la confirmaría o descartaría.
- No agregar cortes por antigüedad ni por mismo medio para la versión de hoy salvo que la evidencia lo justifique; si lo proponen, justificarlo.
- Nada que cueste plata extra.
- Si un cambio toca estados (corridas, lease, colas, reintentos, síntesis), decir qué invariantes habría que verificar con TLA+/everystate.

## Entrega
Escribí tu propuesta en el archivo indicado en tu consigna, en castellano, con:
- diagnóstico de causa raíz por problema (separando lo verificado en código/datos de lo hipotético);
- qué sacar o simplificar, si corresponde;
- propuesta mínima y robusta, en orden de prioridad;
- cómo probar cada punto (preview, datos, tests, everystate);
- desacuerdos esperables con la otra propuesta.
