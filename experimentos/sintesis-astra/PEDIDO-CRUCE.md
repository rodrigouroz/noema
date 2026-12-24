# Pedido de Kai · Cruzar las dos soluciones y probarlas sin gastar (23/12/2026, 15:45 ART)

Leé SOLUCION-astra.md y SOLUCION-gemini.md (copiadas en tu carpeta).

Corrección de conteo: los graves finales son DeepSeek 1, Gemma 2, Llama 6, Mistral 6 (15 en total). El resumen de ARBITRAJE-kai.md decía Llama 5 y Mistral 7; estaba mal el desglose, no las decisiones por intento. Astra tenía razón.

Lo que medí yo con un control por código sobre las 64 salidas (cifras de cada oración presentes en las notas citadas, vocero presente en el fragmento citado, dos medios distintos, referencias válidas):
- Mirando solo el fragmento citado: detecta 15/15 graves, pero también marca 40 de las 49 salidas sin grave. Deja pasar la 5.
- Mirando la nota citada completa: detecta 15/15 graves, pero marca 33 de las 49 sin grave. Deja pasar la 5.
O sea, detectar los graves es fácil; el problema es no tirar lo que se puede salvar. Varias marcas son datos que están en otra nota del mismo hecho, o cifras escritas distinto.

Además, en los graves 3 y 7 los hechos estaban respaldados y el error grave estaba solo en las versiones (voces falsas). Si se descartan esas versiones, podría quedar una síntesis fiel.

## Qué tienen que hacer
1. Escribí un verificador por código, reproducible, en verificador-<tu nombre>.py dentro de tu carpeta, que evalúe cada oración y cada versión por separado (no la salida entera). Tiene que poder usar otras notas del mismo hecho para buscar respaldo, y aceptar equivalencias razonables de cifras y fechas.
2. Simulá sobre las 64 salidas existentes la estrategia de "descartar solo lo que falla": para cada salida, qué hechos y versiones sobreviven, si queda el núcleo mínimo del caso (rubrica.md), si el titular queda respaldado por lo que sobrevive, y si sobrevive algún error grave.
3. Informá en CRUCE-<tu nombre>.md: cuántas de las 64 quedarían publicables y fieles por modelo, cuántos graves sobrevivirían, y qué casos no se salvan ni descartando. Compará con la otra propuesta y decí en qué coinciden y en qué no, con la evidencia.
4. Proponé el diseño final común, incluido si hace falta un segundo modelo verificador (Astra lo propone, Gemini no) y por qué, con evidencia.

No ejecutes llamadas a modelos ni cambies código de producto.
