# Prueba con pedido simple, 23/12/2026

64 llamadas, los mismos 16 hechos y los cuatro modelos del piloto. Pedido sin citas de fragmentos: titular, relato común y diferencias atribuidas. Las 64 respuestas volvieron con HTTP 200 y JSON válido. Costo estimado: USD 0,06881. No se tocó producción.

## Qué salió

En los 16 hechos hay al menos una salida que arma sola la estructura pedida: relato común arriba y diferencias atribuidas abajo.

Candidatas por hecho: Insfrán Gemma 2; AySA venta Gemma 5; AySA CAPSA DeepSeek 11; Cuba DeepSeek 14; bono Gemma 18; dólar 22 Gemma 21; RIGI DeepSeek 27; cabotaje DeepSeek 30; dólar 23 Gemma 34; presupuesto DeepSeek 40; Senado DeepSeek 43; El Niño Gemma 47; deuda Gemma 50; Bocacci DeepSeek 56; Maradona DeepSeek 59; Eastwood Gemma 63.

## Errores que siguen

- Bono, DeepSeek 17: pone arriba "junto con los haberes de ese mes". Eso solo lo dice TN.
- Dólar 22, Mistral 22: el titular dice que el oficial y el blue subieron. El oficial estaba estable. El relato común usa el blue de El Cronista (1690/1710), y La Nación da 1685/1705.
- Dólar 22, DeepSeek 24: pone arriba el blue a $1705, que es de La Nación; El Cronista da $1710.
- Dólar 23, DeepSeek 33: pone arriba comparaciones que solo trae El Cronista.
- El Niño: Llama 45 y Mistral 48 titulan que el fenómeno alcanza su pico. DeepSeek 46 titula que lo alcanzará. El cuerpo de Tiempo Argentino dice que se aproxima, y Perfil y Bonomo no coinciden en el mes.
- Deuda, Mistral 51: pone arriba el "más del 80%", que solo dice TN.
- Senado, Llama 42: el titular dice que celebran. Las notas no dicen eso.
- Maradona, Gemma 60: atribuye a Tiempo Argentino que Cosachov recibió diez años de inhabilitación. Tiempo Argentino dice nueve.
- Insfrán, Gemma 2: abajo dice "El fallo adelantó que se firmaría esta semana". LPO dice que LPO adelantó que se firmaría esa semana.

La deuda, que antes no servía en 3 de 4 salidas, ahora separa bien US$4400 (TN) y US$4500 (El Cronista) en DeepSeek 49 y Gemma 50.

Abajo se acumulan muchos detalles menores de un solo medio. DeepSeek 33 tiene 30 diferencias.
