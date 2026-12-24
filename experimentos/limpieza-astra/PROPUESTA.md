# Noema | Una síntesis por hecho con control editorial

**Usaría el pedido simple como borrador y una mesa de edición que decide por dato.** Probé el procedimiento a mano en los 16 grupos. Abajo quedan las 16 versiones completas. Las cinco informaciones señaladas como pérdidas vuelven al relato común, con límites en el alcance de algunas. No encontré en estas versiones ninguno de los errores de control de los dos pilotos. Es una prueba sobre casos conocidos, con una sola lectura editorial de control. No mide la precisión de un filtro automático ni verifica la realidad de las noticias fuera del material entregado.

**Costo incremental de inferencia USD 0.** Reutilicé las salidas guardadas, sin llamadas nuevas. Los informes registran USD 0,06881 y USD 0,095786, en total USD 0,164596 por esas dos etapas. Tomo los aproximadamente USD 0,22 informados para el piloto completo como gasto acumulado. Quedan unos USD 0,78 del dólar. La edición requiere trabajo humano cuyo tiempo y precio no medí. No hay cambios de producto, publicación ni despliegue.

## Qué probé y cómo repetirlo

1. Fijé antes de editar las 16 candidatas del [primer informe](evidencia/piloto-simple/RESULTADO.md). El número de origen remite a [lectura simple](evidencia/piloto-simple/lectura.txt) y al mismo ORIGEN en [lectura de limpieza](evidencia/piloto-limpieza/lectura.txt). Comparé cada oración de COMUN por igualdad de texto, sin el guion ni espacios exteriores, con ambos COMUN revisados. Usé las ausencias como alertas. Revisé también los fallos del [segundo informe](evidencia/piloto-limpieza/RESULTADO.md), incluso los de otras candidatas.
2. Cotejé titular, relato y detalles a conservar con [las notas disponibles](evidencia/piloto-simple/fuentes.txt), dentro de cada grupo. Para cada afirmación separé quién hizo o dijo qué, fecha, medida, valor y grado de certeza. Registré números de nota, sin copiar fragmentos. Conté una vez cada medio. Una nota sobre el cierre de ayer no confirma una cotización de hoy. Dos medios pueden repetir el mismo comunicado.
3. Conservé arriba cada parte que pude respaldar con dos medios. Si sólo coincide el núcleo, separé el complemento y lo atribuí abajo. Ante cifras incompatibles mantuve las versiones enfrentadas abajo, sin promediar. Para una opinión o previsión conservé al emisor y el carácter condicional. Revisé también datos relegados a diferencias por el primer borrador.
4. Redacté el titular al final, limitado al relato validado. Volví a cotejar los verbos del titular y el sujeto de cada atribución con la nota correspondiente. Si falta una segunda fuente para el hecho central, dejaría el caso pendiente de edición. Ninguno de estos 16 lo requirió.

## Prueba de pérdidas y errores

De 67 oraciones originales, estas dejaron de aparecer literalmente arriba. El número después del punto indica la posición en COMUN, desde 1.

| Revisión | Oraciones ausentes o cambiadas |
|---|---|
| Ambas | 11.6, 30.4, 56.3 |
| Sólo DeepSeek | 2.4, 27.9, 40.5, 59.6 |
| Sólo Gemma | 30.6 |

La comparación literal detectó ocho oraciones distintas. En 56.3 ambos conservaron el tango. En 30.4 acertaron al bajar la media sanción. En 11.6 ambos quitaron la escala del servicio. En las otras cinco faltó arriba información compartida. El acuerdo de los dos revisores tampoco detectó el sujeto equivocado en 2 ni los titulares de 42, 45 y 48. Por eso leer sólo los desacuerdos habría fallado.

**Balance de la edición.** Al repasar las 67 por contenido no identifiqué una oración con respaldo completo de dos medios que se hubiera perdido entera. Hay fusiones y recortes. Esta es la lista de salvedades para auditar ese juicio. La comparación de pérdidas cubre el relato de esas 16 candidatas, no todas las diferencias ni la unión de las 64 salidas.

| Origen | Qué se acotó, movió o recuperó |
|---|---|
| 2.4 | NA y Perfil vinculan a Solís con el fallo. Sólo NA precisa el tercer período. El anticipo de la firma era de LPO. |
| 5.1–3 y 11.6 | Fusioné venta, privatización y precio. En 11 conservé más de diez millones de personas atendidas. Sólo El Cronista usa la categoría usuarios. |
| 18.3–4 | Distinguí monto íntegro de tope. Sólo NA explicita el carácter no remunerativo. TN también respalda la ausencia de descuentos. |
| 21.2 | Conservé el precio del tarjeta. El detalle de turismo y servicios digitales queda en El Cronista. |
| 27.9 | El Cronista y La Nación sostienen tercera iniciativa, monto conjunto y plazo. La Nación precisa que se completaron las solicitudes anunciadas. |
| 30.4 y 30.6 | El Cronista y Perfil respaldan la oposición gremial. Sólo Perfil da el empleo como motivo en el material disponible. Sólo El Cronista precisa la media sanción. |
| 40.5 y 50.1 | Conservé el 18% como proyección y el financiamiento como estrategia, sin dar por realizado el pago. |
| 47.2 | Conservé la proximidad como pronóstico. Los meses difieren y el cuerpo de Tiempo es más prudente que su título. |
| 56.3 | El tango sigue arriba. C5N amplía a la música nacional. |
| 59.6 | Tiempo y Página 12 vinculan al trío con el dolo eventual. Para la calificación completa de Luque, Tiempo informa la condena y La Nación describe la acusación. Página 12 no precisa la modalidad simple para el trío. |

**Otros controles.** En la 17, pagar en enero y pagar junto con los haberes son afirmaciones distintas. El Cronista relaciona el bono con el aumento por movilidad. Sólo TN menciona expresamente la liquidación con los haberes. En la 22 y la 24 descarté un único blue para el martes, incluso cuando dos notas de El Cronista repiten precio. Para el miércoles, a diferencia de la baja diaria de $5 y la comparación con el inicio de diciembre de El Cronista, la variación anual de $175 figura también en TN (grupo 9, notas 2 y 11). No usé el cierre anterior de La Nación (7). En la 42 hay música, sin evidencia de festejo. En 45, 46 y 48 el título afirmaba el pico presente o futuro. En la 51 el 80% queda en TN y en la 60 separé la inhabilitación de Cosachov de la de Luque.

**Límites pendientes.** Hay notas truncadas, incluso la tercera de Maradona, y otras de apenas una bajada. No resolví qué precio del blue del 22 o del mayorista corresponde a cada hora, el total exacto de deuda, la mínima con bono ni el mes del pico. Se leen como versiones atribuidas. Quedaron fuera detalles válidos de una sola fuente, entre ellos los antecedentes laborales de los directivos de AySA, el calendario por DNI y varias penas accesorias. No evalué exhaustividad de esos detalles. Tampoco probé cómo elegir automáticamente el mejor borrador en un hecho nuevo.

## Las 16 síntesis

Los números entre paréntesis angulares identifican notas locales de cada grupo en fuentes.txt. Son marcas de control editorial, prescindibles en la vista del lector. Cada titular tiene su propio control. Debajo del relato van los aportes de cada medio.

| Síntesis | Grupo | Origen | Oraciones originales |
|---|---|---:|---:|
| 1. Insfrán | 6692d760 | 2 | 4 |
| 2. AySA venta | 2754aecc | 5 | 3 |
| 3. AySA conducción | aafb829e | 11 | 6 |
| 4. Cuba | f48edad7 | 14 | 3 |
| 5. Bono | c26acb22 | 18 | 4 |
| 6. Dólar 22 | dcf173e8 | 21 | 2 |
| 7. RIGI | 911d6b30 | 27 | 9 |
| 8. Cabotaje | 27817b2c | 30 | 6 |
| 9. Dólar 23 | 7c48c59d | 34 | 2 |
| 10. Presupuesto | fd9c5ee4 | 40 | 6 |
| 11. Senado | 00f4950a | 43 | 4 |
| 12. El Niño | e1449a2f | 47 | 2 |
| 13. Deuda | ecabf4c2 | 50 | 2 |
| 14. Bocacci | f12db42d | 56 | 4 |
| 15. Maradona | 797abecf | 59 | 6 |
| 16. Eastwood | 14c31d5b | 63 | 4 |

Comprobé por programa que cada referencia existe en su grupo y que cada marca del titular y el relato reúne al menos dos medios distintos. El cotejo de sentido fue manual. Las marcas contiguas a una cláusula cubren esa cláusula. Las de cierre cubren el texto desde la marca anterior.

### 1. La Corte impidió que Insfrán compita por un noveno mandato en Formosa 〈1,9〉

La Corte Suprema declaró inconstitucional la cláusula transitoria cuarta de la Constitución provincial que permitía a Gildo Insfrán volver a postularse en 2027. 〈3,9,2〉 Horacio Rosatti, Carlos Rosenkrantz y Ricardo Lorenzetti tomaron la decisión 〈3,9〉 por unanimidad. 〈2,3〉 El fallo también afecta al vicegobernador Eber Solís. 〈9,13〉 Insfrán cuestionó la decisión y sostuvo que condiciona las elecciones de 2027. 〈9,12〉

- **NA** explica que la cláusula habilitaba a Solís a buscar un tercer mandato consecutivo. 〈9〉
- **Perfil** señala que hasta 2031 Insfrán y Solís no podrán intercambiar cargos. 〈13〉
- **LPO** recuerda que el propio medio había anticipado la firma del fallo para esa semana. 〈2〉

### 2. El Estado vendió el 90% de AySA por unos US$340 millones 〈1,2,5〉

El Gobierno concretó la privatización de AySA con el traspaso del 90% de las acciones a manos privadas. 〈1,5〉 El Tesoro destinará los cerca de US$340 millones de la operación a pagar deuda. 〈1,3,5〉

- **TN** precisa que el monto es de US$340,2 millones. 〈1〉
- **Ámbito** identifica los vencimientos de enero como destino de los fondos. 〈5〉

### 3. CAPSA asumió la conducción de AySA por 30 años 〈1,3〉

La asamblea formalizó el traspaso del 90% de AySA a Compañía Aguas del Plata, consorcio encabezado por Rowing y Transclor. 〈2,4〉 El precio fue de US$340,2 millones. 〈2,4〉 Los trabajadores conservaron el 10% restante. 〈2,3〉 La concesión dura 30 años y puede extenderse otros diez. 〈1,3〉 El operador se comprometió a invertir US$2.000 millones entre 2027 y 2031. 〈1,2,3〉 Emilio Basavilbaso será presidente y Maximiliano Kassai, CEO. 〈1,3〉 El servicio llega a más de diez millones de personas. 〈1,4〉

- **El Cronista** informa el precio redondeado en US$340 millones y sitúa el servicio en el AMBA. 〈1〉
- **La Nación** indica que se conservará la marca AySA. 〈2〉
- **Página 12** estima en 10,7 millones la población atendida. 〈4〉

### 4. Estados Unidos realiza ejercicios militares cerca de Guantánamo 〈1,2〉

El Comando Sur estadounidense confirmó entrenamientos marítimos y anfibios en el Caribe, en las inmediaciones de la base naval de la bahía de Guantánamo, en Cuba. 〈1,2〉 Las maniobras coinciden con un aumento de la tensión entre ambos países. 〈1,2〉

- **TN** informa que el portavoz militar mencionó ejercicios de evacuación de heridos y no precisó si existe relación con una posible acción contra La Habana. 〈2〉
- **Página 12** señala que Cuba descarta la salida de la isla de sus principales dirigentes. 〈4〉

### 5. El Gobierno confirmó un bono de hasta $70.000 para jubilados y pensionados en enero de 2027 〈2,3〉

El Gobierno oficializó el bono mediante el decreto 1524/2026 publicado en el Boletín Oficial. 〈2,5〉 También alcanza a quienes cobran la Pensión Universal para el Adulto Mayor y pensiones no contributivas. 〈2,3〉 Quienes perciban hasta el haber mínimo cobrarán los $70.000 completos. 〈2,4〉 El adicional no tendrá descuentos ni se computará para otros conceptos. 〈2,3〉

- **TN** indica que ANSES lo pagará junto con los haberes de enero y calcula una mínima con bono de $530.603,65. 〈3〉
- **La Nación** publica un total de $530.694,40 para la mínima con bono. 〈6〉
- **NA** aclara que se suman las prestaciones de cada titular y que el bono no es remunerativo. 〈2〉

### 6. El dólar oficial cotizó a $1.655 para la venta el martes 22 de diciembre 〈1,3〉

El oficial se ubicó en $1.605 para la compra y $1.655 para la venta. El dólar tarjeta cotizó a $2.151,50. 〈1,3〉

- **El Cronista** informa que el oficial se mantuvo estable. Registra el blue a $1.690 para la compra y $1.710 para la venta, y el mayorista a $1.651,70. Identifica el tarjeta con turismo y servicios digitales. 〈1〉
- **La Nación** registra el blue a $1.685 y $1.705, respectivamente, y el mayorista a $1.628. 〈3〉

### 7. YPF y sus socios pidieron ingresar al RIGI con un proyecto de US$23.068 millones en Vaca Muerta 〈2,5〉

YPF, Shell Argentina, Pluspetrol y Gas y Petróleo del Neuquén solicitaron la adhesión al RIGI para desarrollar La Escalonada y Rincón la Ceniza. Prevén invertir US$23.068 millones entre 2026 y 2051. 〈2,5〉 Es la tercera iniciativa del plan de YPF, que en conjunto prevé unos US$44.000 millones en 26 años. 〈2,3〉

Las áreas abarcan 463 km² en Neuquén, 242 en La Escalonada y 221 en la segunda área. 〈3,5〉 En la unión transitoria, Shell participa con el 45%, YPF con el 25%, Pluspetrol con el 20% y la empresa provincial con el 10%. 〈2,3〉 Se prevén unos 4.200 puestos de trabajo. 〈2,5〉 El proyecto contempla 1.163 pozos 〈2,5〉 y exportaciones por US$52.325 millones. 〈1,5〉 YPF proyecta una producción de 110.000 barriles diarios de petróleo entre 2030 y 2050 y de 11,7 millones de metros cúbicos diarios de gas asociado desde 2030. 〈3,5〉

- **La Nación** señala que YPF completó las tres solicitudes anunciadas en octubre. Usa la variante Rincón de la Ceniza para la segunda área. 〈3〉
- **El Cronista** especifica que los puestos previstos son directos. 〈2〉

### 8. Diputados convirtió en ley la apertura del cabotaje a buques extranjeros 〈5,6〉

Diputados sancionó la reforma del cabotaje y la Marina Mercante por 137 votos a favor, 102 en contra y dos abstenciones. 〈1,6〉 La ley permite que buques de bandera extranjera transporten cargas entre puertos argentinos. 〈5,6〉 Sus impulsores buscan bajar los costos logísticos. 〈4,5〉 Los gremios marítimos se opusieron a la reforma. 〈1,5〉

- **Perfil** vincula el rechazo gremial con el impacto en el empleo nacional. 〈5〉
- **El Cronista** destaca las advertencias sobre Malvinas y precisa que el Senado había dado media sanción en noviembre. 〈1〉

### 9. El miércoles 23 de diciembre el dólar oficial cotiza a $1.655 y el blue a $1.705 para la venta 〈2,11〉

En el Banco Nación el oficial se ofrece a $1.605 para la compra y $1.655 para la venta. 〈9,11〉 El blue opera a $1.685 para la compra y $1.705 para la venta. El blue acumula un aumento de $175 en el año. El dólar tarjeta se ubica en $2.151,50. 〈2,11〉

- **El Cronista** informa una baja de $5 del blue y ubica el mayorista en $1.651,70. 〈2〉
- **TN** registra el mayorista a $1.628. 〈11〉

### 10. Diputados aprobó el Presupuesto 2027 con más fondos para las universidades 〈3,4〉

La Cámara de Diputados convirtió en ley el Presupuesto 2027 con los cambios del Senado. 〈1,2〉 Hubo 144 votos a favor, seis en contra y 85 abstenciones del peronismo. 〈2,3,5〉 El acuerdo del oficialismo con los rectores elevó las partidas universitarias a $9,3 billones. 〈4,5〉 El Gobierno proyecta una inflación interanual del 18% a diciembre de 2027 y apunta a sostener el equilibrio fiscal. 〈1,2〉

- **El Cronista** contrasta la previsión oficial con el 22,4% que arroja el relevamiento de FocusEconomics. 〈1〉
- **TN** informa que la proyección oficial de crecimiento es del 4%. 〈2〉

### 11. Senadores de La Libertad Avanza almorzaron en El Tropezón tras la sesión fallida 〈1,3〉

El oficialismo no reunió quórum para tratar el acuerdo comercial con Estados Unidos. 〈1,2〉 Tras la sesión fallida, senadores libertarios almorzaron en El Tropezón, cerca del Congreso, y tocaron la guitarra. Patricia Bullrich no participó del almuerzo. 〈1,2〉

- **LPO** identifica a Joaquín Benegas Lynch como quien tocó la guitarra. 〈1〉
- **El Destape** informa que Bullrich reunió a su equipo y entregó regalos. 〈3〉

### 12. El Niño viene acompañado de un marcado calentamiento del Pacífico 〈1,2〉

Se registra un calentamiento marcado del océano Pacífico. 〈1,2〉 Según las previsiones, El Niño estaría cerca de su máxima intensidad. 〈1,2,3〉 Se prevé que sus efectos continúen durante los primeros meses de 2027. 〈1,3〉

- **Tiempo Argentino** presenta el pico como actual en el título, pero en el cuerpo indica que el fenómeno se aproxima al máximo. 〈1〉
- **Perfil** pronostica el pico para enero. 〈2〉
- **La Nación** recoge el pronóstico de Inti Bonomo en LN+, que lo ubica en diciembre y advierte que puede cambiar. 〈3〉

### 13. El Gobierno recurre al swap con China para afrontar vencimientos de enero 〈2,3〉

El Gobierno busca cubrir pagos a bonistas de los primeros días de enero. La estrategia combina la activación de parte del swap con China, financiamiento de organismos de crédito e ingresos por privatizaciones. 〈2,3〉

- **TN** cifra el vencimiento del 9 de enero en US$4.400 millones y estima que los recursos identificados permitirían cubrir más del 80%. 〈2〉
- **El Cronista** calcula US$4.500 millones para los bonistas e informa que el Banco Central anunció la activación de US$1.788 millones del swap. 〈3〉

### 14. Murió a los 81 años Jorge Bocacci, presentador de Titanes en el Ring 〈1,3〉

Bocacci, reconocido por su labor como presentador de Titanes en el Ring, murió a los 81 años. Estaba internado en Mar de Ajó por problemas de salud. 〈1,3〉 También se destacó por difundir el tango en la radio. 〈1,5〉

- **Perfil** informa que llevaba semanas internado en el hospital de esa ciudad. 〈3〉
- **C5N** destaca su difusión de la música nacional y una trayectoria de más de medio siglo. 〈2〉

### 15. Por la muerte de Maradona, condenaron a Luque a diez años de prisión y a Cosachov a nueve 〈1,4〉

El Tribunal Oral en lo Criminal N.º 7 de San Isidro, integrado por Alberto Gaig, Alberto Ortolani y Pablo Rolón, 〈1,6〉 condenó a los seis acusados por la muerte de Diego Maradona. 〈1,5〉 Leopoldo Luque recibió diez años de prisión, Agustina Cosachov nueve y Nancy Forlini ocho. 〈1,5〉 Las tres condenas fueron por homicidio con dolo eventual. 〈1,3,5〉

- **Tiempo Argentino** especifica homicidio simple con dolo eventual para Luque. Informa además diez años de inhabilitación para Luque, nueve para Cosachov y ocho para Forlini. 〈1〉
- **La Nación** describe la acusación contra Luque como homicidio simple con dolo eventual. 〈6〉

### 16. Murió el actor y director Clint Eastwood a los 96 años 〈2,10〉

El actor y director estadounidense murió a los 96 años en su casa de Carmel, California. 〈2,10〉 El fallecimiento se produjo por causas naturales. 〈10,12〉 Su trayectoria cinematográfica abarcó más de seis décadas. 〈2,10〉 Ganó cuatro premios Oscar. 〈5,11〉

- **C5N** informa que la familia pidió canalizar las muestras de afecto a través de organizaciones benéficas y que el funeral será privado. 〈7〉
- **El Cronista** detalla que obtuvo premios por dirección y producción tanto por Sin perdón como por Million Dollar Baby. 〈10〉
