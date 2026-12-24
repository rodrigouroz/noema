# Revisión a ciegas · Fase 1 del piloto de síntesis

En revision-ciega/ciego/ están las notas de los 16 hechos y cuatro salidas por hecho, con letras A–D sorteadas de nuevo en cada hecho. No sabés qué modelo escribió cada una. No abras RESULTADO-fase1.md, piloto-fase1/, clave-ciego.json ni ningún registro de llamadas, ni en este worktree ni en el de Astra.

Leé LEEME.md y rubrica.md. Para cada hecho y cada letra, evaluá titular, núcleo, cada oración contra sus dos referencias (respaldo doble completo: todos los detalles de la oración en cada uno de los dos fragmentos, de medios distintos), versiones atribuidas y errores graves. Una síntesis es completa si pasa todos los controles.

Escribí REVISION-CIEGA-gemini.md en la raíz con:
1. Una tabla por letra... no: como las letras cambian por hecho, una tabla por hecho con A–D, y el detalle de cada falla con la referencia.
2. Totales por hecho y letra: completa sí/no, error grave sí/no, afirmaciones con respaldo doble sobre el total.
3. Si en tu lectura algún candidato podría pasar a la fase 2 (al menos una síntesis completa y cero errores graves), sin intentar adivinar el modelo.
Sin llamadas nuevas a modelos, sin código del producto, sin commits.
