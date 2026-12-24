# Noema · Auditoría de la síntesis y propuestas de modelos (solo lectura y medición)

Fecha: 23/12/2026. Código de referencia: commit `04c2a51` (PR #6), el mismo que corre en producción.

## Qué pidió Rodrigo
- La síntesis es lo principal de Noema. Es un prompt que le pide al modelo armar una síntesis objetiva, siguiendo normas de periodismo, basada en todas las noticias linkeadas del hecho. No se pausa.
- Propuesta de valor: arriba se muestra el hecho de manera objetiva; debajo, una sección con cada nota linkeada, su medio y metadata como el sesgo, la intención, las subjetividades, etc. Eso tiene que funcionar. Si lleva tiempo, se pueden subir los límites de tiempo.
- Pregunta: ¿quién revisó que rechazar una síntesis por repetir 12 palabras seguidas de un extracto esté bien? Una síntesis puede repetir palabras y aun así ser objetiva.
- Si lo que falla es el modelo, buscar alternativas: modelos mejores, más rápidos, otro proveedor. Quiere propuestas concretas, no "no anda".
- No quiere gastar mucha plata: buscar el mejor equilibrio entre calidad, velocidad y costo.

## Reglas de trabajo
- No modificar código del producto, no hacer commits, no tocar producción, preview, bases remotas ni deploys.
- Podés escribir scripts de medición y resultados dentro de este worktree, en una carpeta `medicion-sintesis/`.
- Llamadas a Workers AI: usar la variable `CLOUDFLARE_WORKERS_AI_TOKEN` (cuenta `8fc393cfb28394d5126b0c756f9af8c4`). Nunca imprimir el token. Presupuesto máximo: 300 llamadas en total para esta tarea. Registrar cada llamada (modelo, tokens, latencia) en `medicion-sintesis/llamadas.jsonl`. No usar proveedores pagos nuevos.
- Escribir todo en castellano.

## Material
- `prod-clusters-3plus.json`: exportación de producción de hoy ~10:52 ART con los 54 hechos de 3 o más medios (20 con síntesis lista, 28 pendientes, 6 fallidos tras 3 intentos) y sus 297 notas (título, bajada, extracto, medio, URL).
- `rechazos-por-cluster.json`: motivos de rechazo de síntesis registrados en los logs de producción desde el vaciado del 22/12 20:23 ART. El texto rechazado NO se guarda; solo el motivo.
- Código: `src/prompts/neutral-synthesis.ts` (prompt v1.1.1, validación, control de 12 palabras, reintento), `src/pipeline/run.ts` (cola de síntesis, `admitSynthesis`, intentos y backoff), `client/Detail.tsx` (cómo se muestra).
- Comparación previa de modelos para el JUEZ de agrupado (no para síntesis): `/workspace/noema-kai60/modelos-juez.md` y `/workspace/noema-kai60/modelos/`.

## Historia del control de copia
- 21/12 16:00, commit `433d284` "address independent verifier findings": se agregó el rechazo si la síntesis repite 12 palabras consecutivas de algún extracto.
- 21/12 17:55, commit `abd5aee`: el prompt pidió "frases de menos de 10 palabras". Los títulos salieron telegráficos.
- 21/12 18:43, commit `2d31a78`: se sacó el tope de 10 palabras del prompt; el control de 12 palabras quedó.
- Nadie revisó después si los resúmenes rechazados por ese control eran objetivos.

## Qué entregar
Escribí `PROPUESTA-sintesis.md` en este worktree con:
1. Auditoría del prompt y de los controles de la síntesis: qué exige cada control, cuáles protegen la objetividad y la trazabilidad, y cuáles rechazan síntesis aceptables. Evidencia con archivo y línea.
2. Revisión de los rechazos por "Verbatim excerpt": regenerá con el modelo actual (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) la síntesis de los hechos que más fallaron por copia (por ejemplo Insfrán 6692d760, AySA 2754aecc y aafb829e, Cuba f48edad7, bono ANSES c26acb22) guardando la respuesta cruda ANTES de validar. Para cada rechazo, mostrá la frase de 12 palabras que coincidió y juzgá si el resumen era objetivo y fiel o si era una copia real. Contá cuántos rechazos eran injustificados.
3. Comparación de modelos para la síntesis: el actual contra alternativas disponibles en Workers AI (por ejemplo Llama 3.1 8B, Llama 4 Scout, Gemma, GPT-OSS, GLM, Mistral, Qwen u otros que liste la cuenta) y, si corresponde, otros proveedores con su precio público. Mismos hechos, mismo prompt. Medí: tasa de síntesis válidas, calidad objetiva y fidelidad a las notas (revisión tuya, con ejemplos), latencia y costo en neuronas o USD. Incluí también los otros motivos de rechazo (JSON inválido, fuentes insuficientes, tonos faltantes, URL desconocida, "Generation failed") y su causa.
4. Metadata por nota para la sección de abajo (sesgo, intención, subjetividad): qué se puede obtener de forma confiable y barata, y si conviene sacarla de la misma llamada de síntesis o de otra.
5. Propuestas concretas, ordenadas, con costo estimado por día y qué habría que probar antes de decidir. Recomendá una.
6. Qué cambiarías en las verificaciones formales si se aplica tu recomendación.

Al final respondé con un resumen corto.
