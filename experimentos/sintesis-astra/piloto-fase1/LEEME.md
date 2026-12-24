# Fase 1 · Registro reproducible

Para revisión independiente entregar únicamente `ciego.zip`. Las letras se sortean por caso. Reservar la clave para después de ambos dictámenes.

## Revisión local sin inferencia

Desde esta carpeta con Python 3, `python3 revisar.py 1 4` muestra los cuatro textos del primer caso y los fragmentos utilizados, sin repetir pasajes. Ajustar los números para otro intervalo. `lectura.tsv` contiene los juicios editoriales manuales, separados por espacios en los primeros seis campos (número, hechos, versiones, titular, núcleo, gravedad) y comentario libre. `python3 informe.py` verifica hashes, secuencia, reservas y cantidad de dictámenes y reconstruye revision.md y resumen.json. No vuelve a juzgar el contenido.

`python3 ciego.py` reconstruye la carpeta ciega respetando la clave existente. Sin clave genera otra distribución aleatoria. `python3 verificar.py` verifica la correspondencia uno a uno, la rotación y el contenido del ZIP que genera. Estos pasos son locales.

## Procedencia y ejecución original

`preparar.py` lee el brief, el prompt de RONDA2-astra.md, las notas de medicion-sintesis/casos.json y las bajadas de la exportación local prod-clusters-3plus.json, unidas por ID y verificadas por URL y grupo. Guardó los textos enviados, el mapa de procedencia y el plan. El hash incluye la rúbrica previa. Conservar los originales.

Solo `ejecutar.py` usa red y requiere requests, Linux y la credencial de Workers AI del entorno. Con el registro completo omite todos los envíos. Para una réplica autorizada en otro directorio se necesitan ese script, entradas.json, plan.json, rubrica.md y congelado.json. Cada reserva consume un turno incluso si se interrumpe el proceso. Nunca borrar el registro para recuperar un intento. Las respuestas pueden variar aun con temperatura cero.

La línea N de reservas.jsonl y llamadas.jsonl corresponde a crudos/NN.txt. El plan da el máximo estimado por solicitud. El cargo bruto estimado usa las neuronas informadas, con usd_tokens como comparación a tarifa de lista sin descuento por caché. El tiempo en ms mide la solicitud HTTP completa hasta recibir el cuerpo.
