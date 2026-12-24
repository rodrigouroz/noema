# Pedido de Kai · Resolver la síntesis de Noema (23/12/2026, 15:40 ART)

Rodrigo retomó el trabajo y pidió que lo resolvamos nosotros: "Yo les digo lo que quiero, ustedes tienen que hacerlo realidad". No le vamos a pedir que elija configuraciones ni criterios.

Lo que quiere (REQUERIMIENTOS.md): arriba de cada hecho, la síntesis objetiva basada en todas las notas linkeadas; debajo, cada nota con su medio, tono, encuadre y subjetividades. Un hecho con 3 o más medios solo aparece cuando la síntesis está lista. La síntesis no se pausa ni se reemplaza por una lista de links. Costo bajo.

Dónde estamos: fase 1, 64 síntesis. Después del arbitraje de Kai (ARBITRAJE-kai.md, leelo) queda 1 completa de 64. Errores graves: DeepSeek 1, Gemma 2, Llama 5, Mistral 7. Rodrigo siente que los modelos alucinan demasiado para esto.

## Qué tienen que hacer, cada uno por separado
Escribí SOLUCION-<tu nombre>.md en tu carpeta de trabajo. Tiene que incluir:
1. Diagnóstico con evidencia de las 64 salidas: qué proporción de fallas es de citas (el dato está en la nota pero el fragmento citado no lo trae), qué proporción es alucinación o distorsión real, y qué proporción es estructura o formato. Contá, no estimes.
2. Una solución concreta de punta a punta para que la síntesis publicada sea objetiva y fiel: cómo se genera, cómo se verifica cada oración contra las notas (por código, por un segundo modelo, o ambos), qué pasa si no pasa la verificación (reparar, reescribir más corto, reintentar), y cómo se garantiza que un hecho con síntesis lista sea publicable. Podés cambiar el enfoque de generación si hace falta (por ejemplo, primero extraer afirmaciones respaldadas y después redactar), siempre que el resultado siga siendo una síntesis redactada y objetiva.
3. Cómo lo probarías con los datos que ya existen antes de gastar llamadas nuevas, y qué prueba nueva mínima haría falta, con costo estimado. Quedan unos USD 0,94 del tope de USD 1 del piloto.
4. Criterio de éxito medible, usando el criterio fijado en ARBITRAJE-kai.md.

No ejecutes llamadas a modelos ni cambies código de producto. No publiques nada.
Cuando termines, dejá el archivo y terminá tu turno.
