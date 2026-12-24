# Noema · Ronda 5 · Astra

## 1. Fichas

Mantengo **una tarea por versión de nota, en paralelo con la síntesis**. La primera edición, las altas y las correcciones usan el mismo mecanismo. Si se trunca la respuesta del redactor, las fichas ya validadas se conservan. El costo de esta elección es hacer más llamadas y esperar la última ficha antes de publicar.

[Gemini](RONDA4-gemini.md) obtuvo seis respuestas conjuntas con JSON y enlaces correctos en tres hechos. [Mi piloto](PROPUESTA-astra.md#L83) obtuvo 14 de 16 fichas con validación básica. Son unidades y controles distintos. La ronda 4 no aporta una comparación nueva de fidelidad, demora o costo por edición completa que justifique cambiar el valor por defecto.

## 2. Protocolo

Mantengo el [piloto de 16 hechos y 103 notas](RONDA4-astra.md#L11), con **hasta 189 llamadas y USD 1 bruto de IA**, sin reintentos. Detenerse antes de superar cualquiera de los topes.

- **64** para comparar síntesis solas de DeepSeek, Gemma, Mistral y Llama 70B sobre los diez casos difíciles y seis controles.
- **119** para comparar, con el mejor candidato sin errores graves, 103 fichas individuales y 16 generaciones conjuntas, reutilizando las síntesis anteriores.
- **6** para medir actualizaciones en AySA, ANSES e Insfrán con ambos formatos.

El piloto de Gemini cubre más temas. Prefiero aislar primero la calidad del redactor y comparar ambos formatos en los 16 hechos, frente a 12 en su A/B. La muestra está sesgada hacia casos difíciles. La validación en 100 hechos nuevos requiere presupuesto aparte.

## 3. DESACUERDO

Difiero de Gemini en el valor por defecto y el piloto. Cambiaría a generación conjunta si, en revisión ciega, logra al menos tantas ediciones publicables, sin errores graves ni peor cobertura o atribución, y reduce un 20 % o más el costo por edición incluyendo actualizaciones. Medir también p95 hasta publicación.

Ampliaría a los 54 hechos si cambia el ganador al separar casos difíciles de controles o si la ventaja depende de contar dos veces el traspaso de AySA. Astra y Gemini puntúan de forma independiente y Kai desempata.
