# Control experimental de síntesis de Noema

**El control final detectó los agregados conocidos, pero frenó demasiados datos compartidos.** De 91 unidades auditadas en las 16 candidatas fijas, marcó 41. Al cotejar esas 41 con las notas, encontré 31 falsas alarmas, 5 alertas justificadas y 5 dudosas. Lo usaría para señalar fragmentos que requieren revisión. Descartar automáticamente la oración entera perdería información válida.

## Cómo repetirlo

Desde la raíz de este espacio de trabajo, con Python 3.10 o posterior y sin dependencias externas, ejecutar

```sh
python3 experimento/control.py
```

El [script](experimento/control.py) lee `resultados_auditados.json` y `crudos/NN.txt` de `../atomico-gemini/evidencia/piloto-atomico/`. Vincula cada número con su `caso` en `/workspace/Projects/noema/piloto-simple/entradas.json`. Separa las notas por encabezado `Medio:` y valida la secuencia contra `medios`. Un medio cuenta una vez por prueba aunque tenga varias notas. Se excluyen las instrucciones del prompt y los dictámenes de los auditores. El respaldo se limita al texto guardado, a veces truncado.

El comando regenera [cambios.tsv](experimento/cambios.tsv), con el texto y el veredicto después de cada paso, y [detalle.json](experimento/detalle.json), con los medios encontrados en cada prueba inicial y final. La clasificación editorial de las alertas es manual.

En el TSV, 1 significa que pasa. C indica crudo, A auditado, T titular y los números indican posiciones en `comun` desde 1. P identifica 13 pruebas de fragmentos elegidos a mano, fuera de los totales. Se agrupan textos idénticos sin perder sus referencias.

| Muestra | Titulares y oraciones | Pasan al inicio | Pasan al final | Marcadas al final |
|---|---:|---:|---:|---:|
| 16 fijas, crudos | 100 | 21 | 50 | 50 |
| 16 fijas, auditadas | 91 | 21 | 50 | 41 |
| 17, crudo | 14 | 1 | 7 | 7 |
| 17, auditada | 13 | 1 | 7 | 6 |

En las 16 auditadas pasan 11 de 16 titulares y 39 de 75 elementos de `comun`. En la 17 pasan el titular y 6 de 12 elementos. La auditoría quitó diez oraciones en total y dejó los demás textos iguales. El control marcó las diez. Las etapas comparten textos y no son muestras independientes.

## Controles conocidos

| Caso | Resultado y cotejo |
|---|---|
| 18 C5/A5 y 17 C8/A8 | **“No remunerativo”** queda solo en NA. Se frena la oración mixta. **“No estará sujeto a descuentos”** pasa por separado. TN dice “no será susceptible de descuentos” y NA usa la formulación de la síntesis. Se puede conservar que el bono no tendrá descuentos. |
| 27 C9/A9 | **“Tercera solicitud”** queda solo en La Nación, que dice que YPF completó las tres solicitudes. Cronista habla de un tercer proyecto y de una nueva solicitud. La regla inicial mezclaba ambas menciones al probar el fragmento, aunque frenaba la oración por “completa”. |
| 27 C10/A10 | **Pasa la oración entera**, incluidos los aproximadamente US$44.000 millones y los 26 años. Cronista y La Nación respaldan ambos datos. |
| 17 C12/A11 | **“Junto con los haberes”** queda solo en TN. Cronista dice que se pagará junto con un aumento. El pago en enero de 2027 pasa por separado en C2/A2. |
| 2, prueba aparte | **Eber Solís** aparece como Eber Walter Solis en NA y Eber Solis en Perfil. Ambos dan cuenta del efecto del fallo sobre el vice. Solo NA incluye “Walter” y especifica el tercer mandato. El nombre figura en `diferencias` del crudo, atribuido allí a LPO, fuera de los campos evaluados. |
| 30 C7, eliminada en la auditoría | **Gremios marítimos** pasa con Cronista y Perfil. Cronista describe críticas y advertencias. Solo Perfil vincula el rechazo con el **empleo nacional**. Se frena la oración por “empleo”. Se pueden conservar las críticas de los gremios. |

El control frena la oración cuando falla una parte. Las pruebas aisladas muestran qué fragmentos conservaría. El script no reescribe la síntesis ni identifica automáticamente todos los límites de una afirmación.

## Regla inicial y cambios

La base pasa a minúsculas, quita diacríticos y palabras funcionales, normaliza puntos de millares y compara las primeras cinco letras de cada palabra. Conserva los números completos. Exige dos medios comunes a todas las palabras y todos los pares consecutivos de la síntesis. Para cada par admite hasta 24 posiciones de distancia en una misma nota, en cualquier orden.

**Ajusté la regla después de ver los resultados**, incluidos los controles conocidos. Los pasos son acumulativos y se aplican a todos los casos. No hay validación en una muestra nueva. Indico referencias crudas para evitar contar dos veces el mismo texto. El TSV da la correspondencia auditada.

| Paso | Cambio y efecto respecto del anterior |
|---|---|
| Moneda | Unifiqué US$, u$s, USD y “dólares”. Pasan 5 T y C3, 27 C2 y la prueba de US$44.000 millones. |
| Cardinales | Convertí de dos a diez en cifras. Pasan 59 C2 y C3. También pasa indebidamente la prueba aislada del 4% de 40. |
| Susceptible | Equiparé “no será susceptible de” y “no estará sujeto/a a”. Cambia solo el veredicto de la prueba de descuentos de 18. Esa parte deja de fallar en 17 y 18, pero las oraciones siguen frenadas. |
| Flexible | Sustituí la intersección y las ventanas por dos requisitos. Cada término debe aparecer en dos medios y al menos dos medios deben tener cada uno una nota con el 70% o más de los términos. Los medios pueden variar por término. Pasan 30 textos adicionales, detallados debajo. |
| Vínculos | Exigí que “junto”, “no”, “sin” y los ordinales listados en el script aparezcan seguidos del siguiente término conservado, en orden, en dos medios. Vuelve a frenarse 17 C12 y se frena la prueba “tercera solicitud” de 27. |
| Plazo | Ante N años omití “en un horizonte de” y “durante los próximos”. Solo cambia 27 C10, que pasa. |
| Ordinal | Para ciertos ordinales admití también el prefijo “compl” seguido del cardinal y del sustantivo, como en “completó las tres solicitudes”. Solo cambia la evidencia de 27 C9 y su prueba aislada, de cero coincidencias del par a La Nación. Ningún veredicto cambia. |

Los 30 textos que pasaron en el paso flexible fueron 2 (T, 1, 3, 4), 11 (6), 14 (1, 2), 17 (T, 1, 3, 4, 5, 12, 13), 27 (3, 4, 7), 30 (T, 1, 3, 5), 40 (2, 5, 7), 43 (T, 2), 56 (T, 4) y 59 (1, 4).

## Cotejo de las 57 alertas finales del crudo, incluida la 17

Clasifiqué como compartido el mismo dato expresado de otra manera. Si la oración añade una precisión exclusiva, cuento la alerta como justificada aunque también falle por palabras inocuas.

### 33 alertas de más

| Caso y posición cruda | Datos que se perderían |
|---|---|
| 2 C5 | Unanimidad del fallo en LPO y Tiempo Argentino. Falla “tomada”. |
| 5 C2 | Privatización concretada en TN, iProfesional y C5N. Falla “operación”. |
| 11 T, C1–C5 | Privatización tras 20 años, consorcio y 90%, US$340,2 millones por ese porcentaje, 10% de los trabajadores y concesión por 30 años prorrogable por 10. Cronista y NA dan la licitación y los plazos, La Nación y Página 12 el precio exacto y el traspaso, NA y La Nación el 10%. Fallan verbos como “pasó”, “adquirió” y “quedó”. |
| 14 T, C3 | Aumento de la tensión entre EE. UU. y Cuba en Clarín, TN y Página 12. “Bilateral” y “contexto” no se repiten. |
| 17 C6, C9 y 18 C3, C4 | Decreto 1524/2026 en NA y Cronista, exclusión del cómputo para otros conceptos en NA y TN, monto completo hasta la mínima en NA y C5N. Fallan “mediante”, “otros” e “iguales o inferiores”. |
| 40 C3, C4, C6 | Abstención peronista y vuelta a Diputados tras cambios del Senado en TN y LPO. Los $9,3 billones universitarios aparecen también en Tiempo Argentino. |
| 43 C1, C3, C4 | Falta de quórum para el acuerdo y ausencia de Bullrich en LPO y Página 12. Almuerzo con guitarra en LPO y El Destape. El control separa “EEUU” de “Estados Unidos” y “no estuvo” de “no se sumó”. |
| 47 T, C1, C2 | Calentamiento del Pacífico en Tiempo Argentino y Perfil. Cambios oceánicos y atmosféricos en Tiempo Argentino y La Nación. |
| 50 T, C1–C3 | TN y Cronista describen el vencimiento de enero y la combinación de swap, crédito y privatización. Cambia la redacción sobre las fuentes y los pagos. |
| 59 T, C8 | Seis condenados y diez años para Luque en Tiempo Argentino y Página 12. Integración del tribunal en Tiempo Argentino y La Nación. |
| 63 C2–C5 | Nacionalidad, muerte en California, trayectoria y cuatro Oscar. TN y C5N describen al actor y director estadounidense, C5N y Cronista coinciden en California y los premios. Fallan incluso “era” y “artista”. |

### 19 alertas justificadas por algún detalle

- **5 C1** añade “cloacas”, explícito solo en Clarín. El traspaso del 90% sí es compartido.
- **17 C7, C8, C10, C11, C12 y 18 C5** añaden los cargos de los firmantes (TN), el carácter no remunerativo (NA), la suma de todos los haberes y el cálculo por persona (NA) o el pago junto con los haberes (TN). Las firmas en sí están en TN y Cronista.
- **21 C2 y 34 C3** agregan “servicios digitales y turismo” solo en Cronista, aun con varias notas. El precio de $2151,50 se repite en La Nación para 21 y TN para 34.
- **27 C9 y 30 C4, C7** agregan la tercera solicitud, la media sanción del Senado en noviembre (Cronista) y el motivo laboral (Perfil).
- **40 C8–C11** incluyen el crecimiento del 4%, la formulación del artículo 1, el 0,2% del PBI y los $202,1 billones, con ese detalle solo en TN.
- **59 C5–C7** dan penas individuales de Díaz, Perroni y Almirón solo en Tiempo Argentino. Sus dos notas cuentan una vez.

### Cinco alertas dudosas

- **11 C8** reúne más de diez millones de usuarios y AMBA en Cronista. Página 12 habla de 10,7 millones de personas sin precisar allí el área.
- **27 C8** tiene respaldo para US$52.325 millones en Perfil, iProfesional y TN. Solo TN dice “durante toda la vida del emprendimiento”. iProfesional da el intervalo 2026–2051.
- **30 C2 y C6** combinan bandera extranjera con transporte de cargas y atribuyen la baja de costos a los promotores. La Nación especifica mercaderías, Página 12 menciona cargas sin precisar allí la bandera. Ámbito habla de promotores y Perfil del Gobierno.
- **59 C9** dice más de seis meses de juicio oral. Tiempo Argentino usa ese plazo para el debate y Ámbito dice más de ocho para el proceso. Los límites son compatibles, pero podrían referirse a períodos diferentes.

## Qué se escapó

- **40 C8** perdió la alerta específica sobre el 4%. El script descarta el signo de porcentaje y equipara “cuatro puntos” de Cronista y “cuatro legisladores” de LPO con el 4% de crecimiento de TN. Frena la oración por “económico”. Comprobé aparte que al quitar ese adjetivo pasa.
- **30 C7** considera compartido “impacto” porque también aparece con Malvinas en Cronista y con las provincias en Ámbito. La relación con el empleo queda protegida solo por “empleo”.
- **30 C5/A4** pasa aunque solo Cronista afirma directamente que el proyecto integra el temario de extraordinarias. La Nación informa que se aprobó en la sesión y alude al temario general del período. Es un posible escape si se exige mención explícita. No encontré otra oración aprobada con un agregado exclusivo inequívoco en este cotejo.

El riesgo central es combinar palabras que pertenecen a afirmaciones distintas. La coincidencia de términos no asegura que la cifra, la causa o el plazo se refieran al mismo hecho. Una oración frenada por el motivo equivocado puede ocultar ese problema.

