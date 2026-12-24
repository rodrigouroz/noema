# Mediciones de síntesis

El informe y el diseño están [en la raíz](../PROPUESTA-sintesis.md). El registro canónico es [llamadas.jsonl](llamadas.jsonl). Los campos de uso conservan los nombres que envía el proveedor. Los 16 tiempos agotados del cliente no produjeron cuerpo. Los dos 408 tienen cuerpo de error sin uso. Los archivos crudos contienen datos de la exportación y salidas sin aprobar, para revisión interna.

## Análisis local sin inferencias

Desde esta carpeta ejecutar, en orden, con las dependencias ya disponibles y con las aserciones de Python activas.

```bash
../node_modules/.bin/tsx evaluar.mts
python3 resumen.py
python3 coincidencias.py
python3 ver.py 70b-aafb829e
python3 notas.py 500 aafb829e
```

El primer comando evalúa únicamente la familia v1. El segundo también evalúa los pilotos. El tercero recompone el anexo con los dictámenes manuales. Los dos últimos muestran la síntesis y los primeros 500 caracteres de cada extracto. Para revisar la evidencia completa, consultar casos.json por identificador. Las notas están numeradas desde 1 en el orden del arreglo.

## Familias

- 70b, mistral, scout y 8b usan el contrato original. En el resumen, extra identifica los doce casos adicionales del 70B y 70bbis los seis reintentos. El sufijo de archivo 0 indica salida inicial, 1 corrección por copia y 2 corrección genérica.
- En los pilotos pareados el prefijo m indica Mistral y su ausencia 70B. breve es 70B sin esquema. corto usa números de nota y esquema. base pide un único enunciado con estado. prueba pide citas internas. control evalúa los hechos de mcorto. ficha es la primera prueba de ficha con Mistral. detalle es el segundo prompt por nota.
- preparar.mts captura pedidos del producto mediante un sustituto local. corto.py define los pilotos. medir.py es el emisor de red utilizado, innecesario para reproducir el análisis. No hay que ejecutar nuevas llamadas.
