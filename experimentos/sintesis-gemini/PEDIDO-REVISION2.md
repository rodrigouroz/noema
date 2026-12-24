# Pedido de Kai · Segunda vuelta de la simulación (23/12/2026, 15:50 ART)

Leé CRUCE-astra.md y CRUCE-gemini.md (copiados en tu carpeta). Los resultados no coinciden: Gemini da 48/64 publicables y Astra 11/64.

Lo que revisé yo:
- El verificador de Gemini acepta una oración si comparte el 35 % de las palabras con la nota completa. Es demasiado laxo.
- Para decidir si un grave sobrevivió, usa KNOWN_GRAVES y supone que si se descartó alguna versión, el grave se fue. Eso no vale como prueba.
- Dejó pasar versiones contradictorias: en 7c48c59d C y D quedan "brecha de 3,32 %" y "brecha de 3,02 %", ambas atribuidas a El Cronista.
- El de Astra exige que un solo fragmento sostenga toda la oración. Así descarta oraciones verdaderas. En Bocacci, el titular de Clarín (1.1) dice "Murió Jorge Bocacci" y 1.2 dice "Tenía 81 años"; Perfil 4.1 dice muerte y 81 años. Con varios fragmentos de la misma nota, dos medios respaldan "murió a los 81". En Presupuesto, TN 2.2 dice la aprobación y TN 2.3 los votos; Tiempoar 3.3 la aprobación y 3.2 los votos.

Regla que fijo: una nota respalda una oración si el conjunto de sus fragmentos, incluido el titular, la sostiene. Se pueden combinar fragmentos de la misma nota. Hacen falta dos medios distintos. No se combinan fragmentos de notas distintas del mismo medio para sumar un medio, salvo que sean la misma nota. Cada dato de la oración tiene que estar en ese conjunto. La modalidad (condicional, pronóstico, opinión) se respeta.

## Qué hacer
1. Ajustá tu verificador a esa regla. No uses la lista de graves ni reglas escritas para un caso puntual (meses de El Niño, brecha 3,32, etc.). Si una regla no sirve para un hecho nuevo, no cuenta.
2. Volvé a simular "descartar solo lo que falla" sobre las 64. Después revisá a mano, contra las notas, cada síntesis que el código deje pasar: ¿es fiel?, ¿tiene el núcleo?, ¿el titular está respaldado?, ¿queda algún error grave o alguna contradicción entre versiones?
3. Escribí REVISION2-<tu nombre>.md con: publicables y fieles por modelo, hechos distintos (de 16) con al menos una síntesis fiel, graves o contradicciones que sobrevivieron, y la lista de intentos aceptados. Incluí el comando para correr tu verificador.
4. Al final, el diseño común que proponés con esta evidencia.

Sin llamadas a modelos ni cambios en código de producto.
