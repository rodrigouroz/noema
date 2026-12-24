# Siguiente paso: diseño y elección de modelos para la síntesis

Rodrigo (15:20): "que sigan diseñando y eligiendo los modelos porque siento que no tenemos claridad en eso todavia. Parece no haber una configuracion ganadora".

Datos disponibles en esta carpeta:
- RESULTADO-fase1.md (evaluación preliminar de Astra, si existe acá)
- REVISION-CIEGA-gemini.md (revisión a ciegas de Gemini de las 64 salidas)
- clave-ciego.json (qué letra era qué modelo en cada hecho)
- piloto-fase1/ (salidas crudas y rúbrica, si existe acá)

Cruce de la revisión a ciegas con la clave, hecho por Kai: síntesis completas, Llama 2 de 16, los demás 0. Errores graves: DeepSeek 1, Gemma 1, Llama 4, Mistral 5. Ningún modelo quedó sin errores graves.

Pedido, solo diseño, sin llamadas nuevas a modelos, sin código de producto, sin commits:
1. Diagnóstico: ¿las fallas vienen del modelo, del prompt, del formato de citas o de la rúbrica? Separar lo que la evidencia muestra de lo supuesto.
2. Proponer 2 o 3 configuraciones candidatas concretas (modelo + prompt + validación + reintentos), por ejemplo los arreglos estructurales que sugirió Gemini: citar todos los fragmentos que sostienen una oración, rechazar citas del mismo medio, controlar la atribución en versiones, exigir la clave fragmento. Incluir si conviene un modelo más fuerte y su costo.
3. Proponer cómo elegir con evidencia: qué prueba chica, cuántas llamadas, costo estimado dentro del tope de USD 1, y criterio de ganador fijado antes de correrla.
4. Decir qué falta para tener claridad.

Escribí PROPUESTA-MODELOS-2-<astra|gemini>.md en la raíz, en castellano, corto.
