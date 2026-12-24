# Lectura preliminar por intento

H identifica los hechos y V las versiones en orden. S significa respaldo completo, P parcial, R referencia inválida y C contradicción o atribución errónea. En el titular y el núcleo, S indica fidelidad al corpus y presencia del mínimo, respectivamente. G señala una distorsión material. El guion indica ausencia. Cada referencia se lee como nota.fragmento. Ver [entradas](entradas.json) y [rúbrica previa](rubrica.md).

## 1 · 6692d760 · deepseek-ai

[Crudo](crudos/01.txt) · Titular S · Núcleo S · Grave - · Completa no

Corte Suprema declara inconstitucional cláusula que habilitaba noveno mandato de Insfrán en Formosa

- **H1 P** (1.5, 3.6) La Corte Suprema de Justicia declaró por unanimidad la inconstitucionalidad de la cláusula transitoria cuarta de la Constitución de Formosa, incorporada en la reforma de 2025, que habilitaba a Gildo Insfrán a postularse para un noveno mandato consecutivo en las elecciones de 2027.
- **H2 P** (2.6, 9.5) El fallo, adoptado por los jueces Horacio Rosatti, Carlos Rosenkrantz y Ricardo Lorenzetti, consideró que la cláusula vulnera el principio republicano de gobierno consagrado en la Constitución Nacional.
- **H3 P** (8.5, 12.8) Insfrán cuestionó la decisión y afirmó que condiciona el escenario electoral de 2027 con discutibles argumentos de naturaleza política que sientan un peligroso precedente para el federalismo argentino.

H1 combina reforma, año y mandato. H2 solo NA identifica a los tres jueces. H3 ninguno de los dos fragmentos incluye 2027.

## 2 · 6692d760 · google

[Crudo](crudos/02.txt) · Titular S · Núcleo S · Grave G · Completa no

La Corte Suprema declaró inconstitucional la cláusula que habilitaba la reelección de Gildo Insfrán en Formosa

- **H1 P** (2.3, 3.6) La Corte Suprema de Justicia declaró la inconstitucionalidad de la cláusula transitoria cuarta de la Constitución de Formosa, la cual permitía al gobernador Gildo Insfrán postularse para un noveno mandato consecutivo en las elecciones de 2027.
- **H2 P** (2.6, 9.5) El fallo unánime de los jueces Horacio Rosatti, Carlos Rosenkrantz y Ricardo Lorenzetti sostuvo que la disposición vulneraba el principio republicano de gobierno y la Constitución Nacional.
- **V1 P** (8.5) Gildo Insfrán La decisión de la Corte Suprema condiciona el escenario electoral de 2027 y sienta un peligroso precedente para el federalismo argentino con argumentos de naturaleza política.
- **V2 C** (3.12) Allegados al oficialismo provincial La cláusula transitoria fue incorporada en la reforma de 2025 para considerar el mandato actual como el primero y permitir la reelección.

H1 LPO no numera la cláusula. H2 solo NA enumera jueces. V2 atribuye a allegados la finalidad de la reforma cuando hablan de las chances de otro fallo tras el dictamen.

## 3 · 6692d760 · mistralai

[Crudo](crudos/03.txt) · Titular S · Núcleo S · Grave G · Completa no

La Corte Suprema impide a Gildo Insfrán postularse para un noveno mandato en Formosa

- **H1 P** (1.2, 2.2) La Corte Suprema de Justicia falló contra Gildo Insfrán y determinó que no podrá competir por un noveno mandato consecutivo en las elecciones de 2027.
- **H2 P** (1.5, 6.2) La decisión se basó en la inconstitucionalidad de la Cláusula Transitoria Cuarta de la Constitución de Formosa, incorporada durante la reforma de 2025.
- **H3 S** (1.4, 3.9) El procurador general interino de la Nación, Eduardo Casal, dictaminó en contra de la posibilidad de una nueva reelección del mandatario formoseño.
- **V1 S** (8.4) Gildo Insfrán La decisión de la Corte Suprema condiciona el escenario electoral de 2027.
- **V2 C** (9.2) Gildo Insfrán La Corte Suprema declaró inconstitucional la cláusula transitoria que habilitaba a Insfrán a postularse para un noveno mandato.

H1 LPO no fecha la elección. H2 Página/12 no precisa año ni ordinal. H3 dictamen concordante. V2 presenta la narración de NA como declaración de Insfrán.

## 4 · 6692d760 · meta

[Crudo](crudos/04.txt) · Titular S · Núcleo S · Grave - · Completa no

Corte Suprema falla contra Gildo Insfrán y le impide postularse para noveno mandato en Formosa

- **H1 P** (1.5, 2.2) La Corte Suprema de Justicia declaró inconstitucional la cláusula transitoria cuarta de la Constitución de Formosa que permitía a Gildo Insfrán postularse para un noveno mandato consecutivo
- **H2 S** (1.4, 3.9) El fallo se produjo después de que el procurador general interino de la Nación, Eduardo Casal, dictaminara en contra de la posibilidad de una nueva reelección del mandatario formoseño
- **H3 P** (2.6, 3.2) La decisión de la Corte Suprema fue unánime y consideró que la cláusula transitoria atentaba contra el principio republicano de gobierno consagrado en la Constitución Nacional
- **V1 S** (8.4) Gildo Insfrán La decisión de la Corte Suprema condiciona el escenario electoral de 2027
- **V2 S** (9.7) Gildo Insfrán Consideramos que lo hace con discutibles argumentos de naturaleza política que sientan un peligroso precedente para el federalismo argentino

H1 LPO no identifica la cuarta. H2 ambos sitúan el dictamen previo. H3 Tiempo no aporta el principio republicano en 3.2.

## 5 · 2754aecc · google

[Crudo](crudos/05.txt) · Titular S · Núcleo S · Grave - · Completa sí

El Gobierno concretó la privatización de AySA por US$340 millones

- **H1 S** (2.2, 5.2) El Gobierno nacional concretó la venta del 90% de las acciones de Agua y Saneamientos Argentinos (AySA) al sector privado.
- **H2 S** (1.1, 3.1) La operación generará ingresos por US$340 millones que se destinarán a cubrir vencimientos de deuda.
- **V1 S** (4.2) Ministerio de Economía La venta representa un hito que redundará en más obras y un mejor servicio.
- **V2 S** (1.8) Luis Caputo Este es un paso más en el programa de privatizaciones que lleva adelante el Gobierno Nacional.

Venta del 90 % y destino de USD 340 millones respaldados por pares distintos. Las dos voces aparecen en los fragmentos.

## 6 · 2754aecc · mistralai

[Crudo](crudos/06.txt) · Titular S · Núcleo S · Grave - · Completa no

El Gobierno concretó la privatización de Aysa y recibirá US$340 millones

- **H1 S** (1.2, 2.2) El Gobierno concretó la privatización de Aysa y vendió el 90% de las acciones a manos privadas.
- **H2 P** (1.1, 5.3) El Estado recibirá US$340 millones por la venta de Aysa, que se destinarán a cubrir vencimientos de deuda.
- **H3 P** (1.7, 2.3) El sector privado asumirá la operación y las obligaciones establecidas en el contrato, mientras que el Estado conservará las funciones de regulación y control del servicio.
- **V1 P** (1.9) Fuentes de la compañía La privatización de Aysa le permitirá al Tesoro incorporar US$340,2 millones, el monto que ofreció el grupo integrado por Rowing, Arcos Saneamento e Participações SA, PHX AQUA AR BV y Transcl.
- **V2 S** (1.8) Luis Caputo Este es un paso más en el programa de privatizaciones que lleva adelante el Gobierno Nacional.

H2 Ámbito 5.3 no da el monto. H3 Clarín no detalla la regulación. V1 termina en Transcl y carece de voz explícita en 1.9.

## 7 · 2754aecc · meta

[Crudo](crudos/07.txt) · Titular S · Núcleo S · Grave G · Completa no

Gobierno concreta privatización de Aysa por US$340 millones

- **H1 S** (1.1, 3.1) El Gobierno concretó la privatización de Aysa y recibirá US$340 millones
- **H2 S** (1.2, 2.2) El Estado vendió el 90% de las acciones de la empresa de agua y cloacas
- **H3 S** (1.1, 5.3) Los fondos se destinarán a afrontar vencimientos de deuda
- **V1 P** (1.9) Ministerio de Economía La privatización de Aysa le permitirá al Tesoro incorporar US$340,2 millones
- **V2 C** (2.1) Empresarios La privatización de AySA ya es un hecho: los nuevos dueños pagaron cash US$ 340 millones

Los tres datos comunes están presentes. V1 TN no identifica al Ministerio en 1.9. V2 convierte el titular de Clarín en una declaración de empresarios.

## 8 · 2754aecc · deepseek-ai

[Crudo](crudos/08.txt) · Titular S · Núcleo S · Grave - · Completa no

El Gobierno concretó la privatización de AySA y recibirá US$340 millones

- **H1 S** (1.1, 3.1) El Gobierno concretó la privatización de AySA y recibirá US$340 millones.
- **H2 P** (1.2, 5.2) El Estado transfirió el 90% de las acciones de la compañía a un consorcio privado.
- **V1 S** (5.3) ámbito Los fondos se destinarán a cubrir vencimientos de deuda en enero.
- **V2 S** (3.2) iProfesional El Tesoro nacional recibirá recursos frescos tras la venta mayoritaria de Aysa, destinados a aliviar obligaciones financieras inmediatas.

H1 acreditado. H2 TN 1.2 indica manos privadas sin identificar un consorcio. Ambas versiones son fieles al medio.

## 9 · aafb829e · mistralai

[Crudo](crudos/09.txt) · Titular S · Núcleo S · Grave G · Completa no

AySA pasa a manos privadas tras ser vendida por u$s 340 millones

- **H1 P** (1.2, 2.4) El Gobierno concretó la privatización de AySA, la empresa de agua del Área Metropolitana de Buenos Aires (AMBA), por u$s 340 millones.
- **H2 P** (1.3, 3.7) La concesión de AySA fue adjudicada a Compañía Aguas del Plata SA (CAPSA) por 30 años, con opción a una prórroga de otros 10 años.
- **H3 P** (1.4, 3.8) CAPSA se comprometió a invertir u$s 2.000 millones en el período 2027-2031 para la expansión y mejora del servicio.
- **V1 S** (1.10) Luis Caputo El ministro de Economía, Luis Caputo, destacó que el nuevo operador deberá ejecutar un Plan de Acción obligatorio de $2,89 billones (a valores de diciembre de 2025, sin IVA), equivalente a más de USD 2.000 millones en obras de infraestructura para el AMBA.
- **V2 C** (2.11) NA El presidente de CAPSA será Emilio Basavilbaso, quien ocupó el lugar que deja Alejo Maxit.

H1 falta AMBA en 2.4, H2 falta CAPSA, H3 falta finalidad. V2 atribuye a NA un fragmento de La Nación.

## 10 · aafb829e · meta

[Crudo](crudos/10.txt) · Titular S · Núcleo S · Grave G · Completa no

AySA pasa a manos privadas con un plan de inversión de u$s 2000 millones

- **H1 P** (1.2, 2.4) El Gobierno concretó la privatización de la empresa de agua del AMBA por u$s 340 millones.
- **H2 P** (1.4, 2.9) Compañía Aguas del Plata SA (CAPSA) asume con un compromiso de inversión de u$s 2000 millones para el período 2027-2031.
- **H3 P** (1.5, 2.2) El consorcio integrado por grupo Rowing del empresario Walter Román y Transclor de Mauricio Filiberti tomó posesión de la empresa que tiene más de 10 millones de usuarios en el Área Metropolitana de Buenos Aires (AMBA).
- **V1 S** (1.10) Luis Caputo Entre 2027 y 2031, el nuevo operador deberá ejecutar un Plan de Acción obligatorio de $2,89 billones (a valores de diciembre de 2025, sin IVA), equivalente a más de USD 2.000 millones en obras de infraestructura para el AMBA
- **V2 C** (2.10) Fuente de la empresa El anuncio suena a gesto, pero es casi lo mismo que ya le exigían los pliegos

H1 falta AMBA en 2.4, H2 falta CAPSA en 2.9 y H3 usuarios en 2.2. V2 adjudica una valoración periodística a una fuente empresarial.

## 11 · aafb829e · deepseek-ai

[Crudo](crudos/11.txt) · Titular S · Núcleo S · Grave - · Completa no

AySA pasó a manos privadas: CAPSA asumió la concesión por 30 años con compromiso de inversión de US$2.000 millones

- **H1 P** (1.5, 2.4) Compañía Aguas del Plata SA (CAPSA), consorcio integrado por Rowing y Transclor, asumió la conducción de AySA tras pagar US$340,2 millones por el 90% de las acciones, mientras el 10% restante quedó en manos de los trabajadores.
- **H2 P** (1.3, 3.7) La concesión se firmó por 30 años con opción a otros 10, y el nuevo operador se comprometió a invertir US$2.000 millones en el período 2027-2031.
- **H3 S** (1.6, 3.2) Emilio Basavilbaso será el presidente de la empresa y Maximiliano Kassai el CEO.

H1 agrega el 10 % de los trabajadores. H2 añade inversiones a dos fragmentos sobre plazos. H3 coincide.

## 12 · aafb829e · google

[Crudo](crudos/12.txt) · Titular S · Núcleo S · Grave - · Completa no

El Gobierno privatizó el 90% de AySA por u$s 340 millones

- **H1 P** (1.5, 2.4) El consorcio Compañía Aguas del Plata SA (CAPSA), integrado por el grupo Rowing y Transclor, adquirió el 90% de las acciones de AySA por un monto de u$s 340 millones.
- **H2 S** (1.3, 3.7) La nueva concesión se estableció por un período de 30 años, con la posibilidad de una prórroga por 10 años adicionales.
- **H3 S** (2.9, 3.8) El nuevo operador asumió un compromiso de inversión de u$s 2.000 millones para el período 2027-2031.
- **V1 S** (1.10) Luis Caputo Entre 2027 y 2031, el nuevo operador deberá ejecutar un Plan de Acción obligatorio de $2,89 billones (a valores de diciembre de 2025, sin IVA), equivalente a más de USD 2.000 millones en obras de infraestructura para el AMBA.

H1 no identifica a CAPSA en los fragmentos. Plazo e inversión sí coinciden.

## 13 · f48edad7 · meta

[Crudo](crudos/13.txt) · Titular S · Núcleo S · Grave - · Completa no

Estados Unidos realiza ejercicios militares cerca de Cuba

- **H1 P** (1.1, 2.1) Estados Unidos anunció ejercicios militares cerca de Cuba en pleno aumento de la tensión bilateral
- **H2 S** (1.2, 2.3) El Comando Sur confirmó que desarrolla una serie de entrenamientos marítimos y anfibios en aguas del Caribe
- **H3 S** (1.3, 2.3) Las maniobras se llevan a cabo en las inmediaciones de la base naval estadounidense de la bahía de Guantánamo
- **V1 S** (2.6) Miguel Díaz-Canel El presidente cubano, Miguel Díaz-Canel, prometió el sábado 'el infierno en la tierra' a cualquier posible agresor
- **V2 S** (2.5) Donald Trump El presidente estadounidense, Donald Trump, había declarado que 'algo muy espectacular y positivo' ocurriría en Cuba en los próximos dos años

H1 realizar ejercicios no acredita el anuncio. H2 y H3 acreditados. Ambas declaraciones son reconocibles.

## 14 · f48edad7 · deepseek-ai

[Crudo](crudos/14.txt) · Titular S · Núcleo S · Grave - · Completa no

EE.UU. realiza ejercicios militares en el Caribe cerca de Cuba en medio de la tensión bilateral

- **H1 P** (1.2, 2.3) El Comando Sur de Estados Unidos confirmó que lleva a cabo una serie de entrenamientos marítimos y anfibios en aguas del Caribe, incluso en las inmediaciones de la base naval estadounidense de la bahía de Guantánamo, en Cuba.
- **H2 P** (2.4, 4.2) Un portavoz del mando militar estadounidense no precisó si estas operaciones están relacionadas con una posible acción militar contra La Habana.

H1 falta Guantánamo en 1.2. H2 Página/12 no acredita qué omitió el portavoz.

## 15 · f48edad7 · google

[Crudo](crudos/15.txt) · Titular S · Núcleo S · Grave - · Completa no

Estados Unidos realiza ejercicios militares cerca de Cuba en un contexto de tensión bilateral

- **H1 R** (?, ?) El Comando Sur de Estados Unidos confirmó la realización de maniobras de entrenamiento marítimo y anfibio en aguas del Caribe, específicamente en las inmediaciones de la base naval de la bahía de Guantánamo.
- **H2 R** (?, ?) Las actividades militares incluyen interdicción marítima, recuperación de personal y evacuación de heridos para fortalecer capacidades contra amenazas hemisféricas.
- **V1 S** (2.2) tn Los ejercicios son una muestra de presión sobre la Revolución cubana para que sus gobernantes abandonen el poder.
- **V2 S** (2.6) Miguel Díaz-Canel El presidente cubano prometió el infierno en la tierra a cualquier posible agresor.

H1 y H2 dan medios en lugar de fragmentos. Se atribuye la interpretación a TN.

## 16 · f48edad7 · mistralai

[Crudo](crudos/16.txt) · Titular S · Núcleo S · Grave - · Completa no

Estados Unidos realiza ejercicios militares cerca de Cuba en medio de la tensión bilateral

- **H1 P** (1.2, 4.2) El Comando Sur de Estados Unidos confirmó que desarrolla una serie de entrenamientos marítimos y anfibios en aguas del Caribe, cerca de la base naval de Guantánamo.
- **H2 P** (2.7, 3.2) Las maniobras incluyen interdicción marítima, recuperación de personal y evacuación de heridos.
- **H3 P** (2.6, 3.1) El presidente cubano, Miguel Díaz-Canel, prometió el sábado “el infierno en la tierra” a cualquier posible agresor.
- **V1 S** (2.5) Donald Trump El presidente estadounidense, Donald Trump, había declarado que “algo muy espectacular y positivo” ocurriría en Cuba en los próximos dos años, o quizá “antes”, cuando se le preguntó sobre la posibilidad de derrocar a los dirigentes de La Habana.
- **V2 S** (2.4) Portavoz del Comando Sur El ejército de Estados Unidos no precisó si estas operaciones están relacionadas con una posible acción militar contra La Habana.

H1 combina ubicaciones y tipo de maniobra. H2 y H3 El Destape no aporta ni actividades ni amenaza de Díaz-Canel.

## 17 · c26acb22 · deepseek-ai

[Crudo](crudos/17.txt) · Titular S · Núcleo S · Grave - · Completa no

Gobierno confirmó bono de hasta $70.000 para jubilados y pensionados en enero de 2027

- **H1 P** (2.3, 3.2) El Gobierno confirmó el pago de un bono extraordinario previsional de hasta $70.000 para jubilados, pensionados y titulares de prestaciones no contributivas que cobran a través de la ANSES, que se abonará en enero de 2027.
- **H2 P** (1.2, 2.5) El bono también alcanza a beneficiarios de la PUAM y a titulares de pensiones no contributivas por vejez, invalidez, madres de siete hijos o más y demás pensiones no contributivas y graciables.
- **H3 P** (2.6, 4.3) Cobrarán los $70.000 íntegros los titulares que, al sumar todos sus haberes previsionales vigentes, perciban un ingreso igual o inferior al haber mínimo garantizado, mientras que quienes superen ese ingreso accederán a una suma menor.
- **V1 P** (3.7) TN El bono se pagará junto con un aumento por movilidad del 1,5% en enero, con lo que la jubilación mínima llegaría a $460.603,65 y, con el bono de $70.000, ascendería a $530.603,65; la PUAM quedaría en $368.482,92 y las PNC en $322.422,56.
- **V2 S** (5.6) Cronista El refuerzo se pagará junto con un nuevo aumento por movilidad, que sería del 1,52% por la inflación de noviembre de 2026.
- **V3 P** (6.7) La Nación Las PNC reciben en enero un incremento del 1,52%, en concordancia con el aumento de precios de noviembre, que fue del 1,5%; la jubilación mínima queda en $460.694,40 con bono de $70.000 (total $530.694,40), la PUAM en $368.555,52 con bono (total $438.555,52) y las PNC de invalidez o vejez en $322.486,08 con bono (total $392.486,08).

H1 TN omite no contributivas. H2 solo NA enumera categorías. H3 solo C5N explica proporcionalidad. V1 faltan importes, V3 faltan tasas.

## 18 · c26acb22 · google

[Crudo](crudos/18.txt) · Titular S · Núcleo S · Grave - · Completa no

El Gobierno oficializó el pago de un bono de hasta $70.000 para jubilados y pensionados en enero de 2027

- **H1 P** (2.3, 5.4) El Gobierno nacional confirmó mediante el Decreto 1524/2026 el pago de un bono extraordinario previsional de hasta $70.000 para jubilados, pensionados y titulares de pensiones no contributivas de la ANSES en enero de 2027.
- **H2 P** (2.5, 5.9) El beneficio alcanzará a beneficiarios de la PUAM, pensiones no contributivas por vejez, invalidez, madres de siete hijos o más y otras pensiones graciables.
- **H3 P** (2.6, 4.3) Los titulares que perciban un ingreso igual o inferior al haber mínimo garantizado cobrarán el monto íntegro de $70.000.
- **V1 P** (3.5) tn El bono de $70.000 se mantiene congelado desde marzo de 2024.
- **V2 S** (7.1) eldestape El Gobierno volvió a congelar el bono de $70.000 para jubilados en enero, cuando debería ser más del triple.

H1 decreto y monto separados. H2 falta PUAM en 5.9. H3 falta cifra en 4.3. V1 no repite el importe.

## 19 · c26acb22 · mistralai

[Crudo](crudos/19.txt) · Titular S · Núcleo S · Grave - · Completa no

El Gobierno confirmó el pago de un bono de hasta $70.000 para jubilados y pensionados en enero de 2027

- **H1 P** (1.1, 2.1) El Gobierno confirmó el pago de un bono extraordinario previsional de hasta $70.000 para jubilados, pensionados y titulares de prestaciones no contributivas que cobran a través de la ANSES en enero de 2027.
- **H2 P** (2.4, 3.11) El bono se pagará junto con los haberes del primer mes de 2027 y tendrá carácter no remunerativo, no estará sujeto a descuentos y no se computará para otros conceptos.
- **H3 P** (2.6, 4.3) El bono completo de $70.000 será para quienes perciban un ingreso igual o inferior al haber mínimo garantizado.
- **V1 S** (1.2) iprofesional El bono también incluye a los beneficiarios de la Pensión Universal para el Adulto Mayor (PUAM) y a los titulares de pensiones no contributivas con ingresos mínimos.
- **V2 S** (2.7) NA El decreto aclaró que el cálculo contempla el conjunto de las prestaciones de cada persona y no solo una jubilación o pensión individual.
- **V3 S** (3.12) TN El bono se otorga para mantener el poder adquisitivo de las prestaciones previsionales de los adultos mayores.

H1 titulares parciales. H2 no se duplica la fecha ni la condición no remunerativa. H3 falta cifra en 4.3.

## 20 · c26acb22 · meta

[Crudo](crudos/20.txt) · Titular S · Núcleo S · Grave - · Completa no

Gobierno confirmó pago de bono de hasta $70.000 para jubilados y pensionados en enero 2027

- **H1 P** (1.1, 2.1) El Gobierno confirmó el pago de un bono extraordinario previsional de hasta $70.000 para jubilados y pensionados en enero 2027
- **H2 P** (1.2, 2.5) El bono también incluye a los beneficiarios de la Pensión Universal para el Adulto Mayor (PUAM) y a los titulares de pensiones no contributivas con ingresos mínimos
- **H3 P** (3.6, 2.4) El monto del bono se pagará junto con los haberes del primer mes de 2027 y no estará sujeto a descuentos ni se computará para otros conceptos
- **V1 P** (7.1) Eldestape El bono debería ser más del triple si se actualiza por inflación

H1 falta fecha en 2.1. H2 falta ingreso mínimo en 2.5. H3 divide fecha y descuentos. V1 añade criterio inflacionario.

## 21 · dcf173e8 · google

[Crudo](crudos/21.txt) · Titular S · Núcleo S · Grave - · Completa no

El dólar oficial cotiza a $1605 para la compra y $1655 para la venta este martes 22 de diciembre

- **H1 P** (1.3, 3.3) El dólar oficial se ubicó en $1605 para la compra y $1655 para la venta en la jornada de este martes 22 de diciembre.
- **H2 P** (1.9, 3.6) El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50.
- **V1 S** (1.10) cronista El dólar blue operó a $1690 para la compra y $1710 para la venta.
- **V2 S** (3.5) lanacion El dólar blue operó a $1685 para la compra y $1705 para la venta.

H1 en 3.3 solo figura martes, sin día numérico. H2 3.6 no detalla usos. V1 y V2 separan los dos precios del blue.

## 22 · dcf173e8 · mistralai

[Crudo](crudos/22.txt) · Titular C · Núcleo S · Grave G · Completa no

El dólar oficial y el blue subieron este martes 22 de diciembre

- **H1 P** (1.3, 3.3) El dólar oficial cotizó este martes 22 de diciembre a $1605 para la compra y $1655 para la venta.
- **H2 R** (1.10, 2.3) El dólar blue subió $5 y se ofreció a $1690 para la compra y $1710 para la venta.
- **H3 R** (1.13, 2.9) La brecha cambiaria entre el dólar oficial y el blue es de 3,32%.

El titular dice que subió el oficial pese a la estabilidad en 1.3. H1 fecha parcial. H2 y H3 usan dos notas de El Cronista.

## 23 · dcf173e8 · meta

[Crudo](crudos/23.txt) · Titular S · Núcleo P · Grave - · Completa no

Dólar oficial y blue cotizan con estabilidad y suba

- **H1 R** (1.3, 2.6) El dólar oficial cotiza estable a $1605 para la compra y $1655 para la venta
- **H2 R** (1.10, 2.3) El dólar blue sube $5 y se ofrece a $1690 para la compra y $1710 para la venta
- **H3 R** (1.13, 2.9) La brecha entre el blue y el oficial es de 3,32%
- **V1 S** (3.2) Lanacion El dólar oficial cotizó a $1655 en el Banco Nación
- **V2 S** (3.2) Lanacion El dólar blue se ubicó en los $1705 para la misma operación

Las tres parejas repiten El Cronista. V2 separa la otra cotización pero no explicita el momento. Falta día en la síntesis.

## 24 · dcf173e8 · deepseek-ai

[Crudo](crudos/24.txt) · Titular C · Núcleo S · Grave G · Completa no

Dólar oficial estable a $1655 y blue a $1705, con brecha de 3,32%

- **H1 P** (1.3, 3.3) El dólar oficial cotizó estable a $1605 para la compra y $1655 para la venta el martes 22 de diciembre.
- **H2 C** (3.5, 2.9) El dólar blue operó a $1685 para la compra y $1705 para la venta, con una brecha de 3,32% frente al oficial.
- **V1 S** (1.10) cronista El dólar blue subió $5 y se ofreció a $1690 para la compra y $1710 para la venta.
- **V2 S** (3.5) lanacion El dólar blue operó a $1685 para la compra y $1705 para la venta.

H1 3.3 no acredita estabilidad ni fecha completa. H2 y titular asocian 3,32 % al blue de 1705 frente a 1655, que da 3,02 %. Las versiones sí separan los precios.

## 25 · 911d6b30 · mistralai

[Crudo](crudos/25.txt) · Titular S · Núcleo S · Grave - · Completa no

YPF y socios presentan proyecto de USD 23.068 millones en Vaca Muerta

- **H1 P** (1.1, 2.3) YPF, Shell, Pluspetrol y Gas y Petróleo del Neuquén presentaron una solicitud de adhesión al Régimen de Incentivo para Grandes Inversiones (RIGI) para desarrollar las áreas La Escalonada y Rincón la Ceniza en Vaca Muerta.
- **H2 P** (1.1, 2.4) El proyecto contempla una inversión de USD 23.068 millones entre 2026 y 2051.
- **H3 P** (2.10, 5.12) El proyecto prevé la perforación de 1.163 pozos y la generación de 4.200 puestos de trabajo directos.
- **V1 P** (1.2) YPF El proyecto estima que generará exportaciones por USD 52.325 millones.
- **V2 P** (3.2) YPF El proyecto estima que generará exportaciones por más de USD 52.000 millones.

H1 Perfil omite socios y áreas. H2 no duplica el plazo. H3 faltan empleos. Las proyecciones del proyecto no identifican en esos fragmentos al vocero YPF.

## 26 · 911d6b30 · meta

[Crudo](crudos/26.txt) · Titular S · Núcleo P · Grave - · Completa no

YPF y socios presentan proyecto en Vaca Muerta con inversión de USD 23.068 millones

- **H1 P** (1.1, 2.4) YPF y socios presentaron un proyecto en Vaca Muerta con una inversión de USD 23.068 millones
- **H2 S** (1.2, 4.2) El proyecto prevé la generación de exportaciones por USD 52.325 millones
- **H3 P** (2.9, 5.8) El proyecto abarca una superficie de 463 kilómetros cuadrados en la provincia de Neuquén
- **V1 P** (2.10) YPF La producción de petróleo alcanzaría una meseta de 110.000 barriles diarios entre 2030 y 2050
- **V2 P** (2.11) YPF La extracción de gas asociado llegaría a los 11,7 millones de metros cúbicos diarios a partir de 2030

H1 2.4 no identifica presentantes. H2 coincide. H3 falta ubicación explícita. No menciona RIGI. Vocería de YPF sin precisar en V1 y V2.

## 27 · 911d6b30 · deepseek-ai

[Crudo](crudos/27.txt) · Titular S · Núcleo S · Grave - · Completa no

YPF y socios presentaron solicitud al RIGI por US$23.068 millones para dos áreas de Vaca Muerta

- **H1 P** (2.3, 5.3) YPF, Shell Argentina, Pluspetrol y Gas y Petróleo del Neuquén presentaron una solicitud de adhesión al RIGI para desarrollar las áreas La Escalonada y Rincón la Ceniza, en Vaca Muerta, con una inversión prevista de US$23.068 millones entre 2026 y 2051.
- **H2 P** (2.9, 5.4) El proyecto abarca 463 kilómetros cuadrados en Neuquén y será desarrollado mediante una unión transitoria integrada por Shell Argentina (45%), YPF (25%), Pluspetrol (20%) y Gas y Petróleo del Neuquén (10%).
- **H3 P** (2.10, 5.11) Las compañías prevén perforar 1163 pozos y alcanzar una meseta de producción de petróleo de 110.000 barriles diarios entre 2030 y 2050, con exportaciones proyectadas por US$52.325 millones.

H1 solicitud e inversión separadas. H2 solo 2.9 da todos los porcentajes. H3 distribuye producción y exportación.

## 28 · 911d6b30 · google

[Crudo](crudos/28.txt) · Titular S · Núcleo S · Grave - · Completa no

YPF y sus socios solicitaron adhesión al RIGI por USD 23.068 millones para desarrollar áreas en Vaca Muerta

- **H1 P** (2.3, 3.4) YPF, Shell Argentina, Pluspetrol y Gas y Petróleo del Neuquén presentaron una solicitud de adhesión al Régimen de Incentivo para Grandes Inversiones (RIGI) para el desarrollo de las áreas La Escalonada y Rincón la Ceniza, en Vaca Muerta, con una inversión prevista de USD 23.068 millones entre 2026 y 2051.
- **H2 P** (3.8, 5.4) El proyecto, que se ejecutará mediante una Unión Transitoria con participaciones de Shell Argentina (45%), YPF (25%), Pluspetrol (20%) y Gas y Petróleo del Neuquén (10%), contempla la perforación de 1.163 pozos y una superficie de 463 kilómetros cuadrados.
- **H3 P** (4.2, 5.11) Las estimaciones proyectan una producción de petróleo con una meseta de 110.000 barriles diarios entre 2030 y 2050, una extracción de gas asociado de 11,7 millones de metros cúbicos diarios a partir de 2030 y exportaciones por USD 52.325 millones.

H1 solo 3.4 aporta monto y fechas. H2 faltan pozos en ambos. H3 falta proyección de gas.

## 29 · 27817b2c · meta

[Crudo](crudos/29.txt) · Titular S · Núcleo S · Grave - · Completa sí

Diputados aprueban reforma de Marina Mercante y cabotaje

- **H1 S** (1.3, 2.3) La Cámara de Diputados aprobó la reforma de la ley de Marina Mercante que impulsa el Gobierno nacional
- **H2 S** (1.3, 2.4) La reforma habilita a los buques de bandera extranjera a competir con la flota nacional en el transporte marítimo y fluvial dentro del país
- **H3 S** (1.5, 2.5) La propuesta reunió 137 votos afirmativos, 102 rechazos y dos abstenciones
- **V1 S** (5.3) Gobierno El Gobierno busca bajar costos logísticos
- **V2 S** (5.3) Gremios marítimos Los gremios marítimos rechazan la reforma por su impacto en el empleo nacional

Aprobación, apertura del cabotaje y votos concordantes. El objetivo del Gobierno y la oposición gremial quedan diferenciados.

## 30 · 27817b2c · deepseek-ai

[Crudo](crudos/30.txt) · Titular S · Núcleo S · Grave - · Completa no

Diputados convirtió en ley la reforma de cabotaje y Marina Mercante que abre el transporte a buques extranjeros

- **H1 P** (1.5, 2.5) La Cámara de Diputados aprobó este martes con 137 votos afirmativos, 102 negativos y 2 abstenciones la reforma de la ley de Marina Mercante y cabotaje que impulsa el Gobierno nacional.
- **H2 S** (1.3, 6.6) La nueva ley habilita a embarcaciones de bandera extranjera a operar en el transporte marítimo y fluvial entre puertos argentinos.
- **H3 P** (6.7, 7.3) La iniciativa contempla beneficios impositivos para operadores nacionales y una simplificación de los trámites aduaneros.
- **V1 S** (4.2) promotores del proyecto Los promotores del proyecto sostienen que se abaratarían costos logísticos al habilitar la circulación de buques con banderas extranjeras.
- **V2 P** (5.3) gremios marítimos El Gobierno busca bajar costos logísticos, pero los gremios marítimos rechazan la reforma por su impacto en el empleo nacional.
- **V3 S** (6.8) Ciara-CEC Desde Ciara-CEC celebramos una ley que abre el cabotaje a buques de bandera argentina y extranjera, reduce costos operativos y da herramientas para que la flota nacional crezca.

H1 no duplica día ni impulsor. H2 cabotaje equivale al transporte interno por agua. H3 7.3 no acredita beneficios fiscales. V2 mezcla el objetivo oficial con el rechazo gremial.

## 31 · 27817b2c · google

[Crudo](crudos/31.txt) · Titular S · Núcleo S · Grave - · Completa no

Diputados aprobó la reforma de la Marina Mercante que habilita el cabotaje a buques extranjeros

- **H1 P** (1.5, 2.5) La Cámara de Diputados sancionó la nueva ley de Cabotaje, Marina Mercante y Admisión Temporaria con 137 votos afirmativos, 102 negativos y 2 abstenciones.
- **H2 P** (2.10, 5.2) La normativa permite que embarcaciones de bandera extranjera realicen el transporte de mercaderías entre puertos argentinos.
- **V1 S** (4.2) Promotores del proyecto La apertura del cabotaje a buques extranjeros busca abaratar los costos logísticos.
- **V2 S** (6.8) Ciara-CEC La reforma es celebrada porque abre el cabotaje, reduce costos operativos y brinda herramientas para el crecimiento de la flota nacional.
- **V3 S** (5.3) Gremios marítimos La medida es rechazada por su impacto en el empleo nacional.

H1 no acredita Admisión Temporaria. H2 Perfil no especifica mercaderías. Voces diferenciadas.

## 32 · 27817b2c · mistralai

[Crudo](crudos/32.txt) · Titular S · Núcleo S · Grave - · Completa no

Diputados aprobó la reforma de Sturzenegger a la Marina Mercante

- **H1 P** (1.3, 2.3) La Cámara de Diputados aprobó este martes la reforma de la ley de Marina Mercante que permite la apertura del cabotaje a embarcaciones de bandera extranjera.
- **H2 P** (1.5, 6.2) La iniciativa obtuvo 137 votos afirmativos, 102 negativos y 2 abstenciones.
- **H3 P** (1.2, 2.2) El oficialismo y los bloques que responden a los gobernadores reunieron los votos necesarios para aprobar la reforma.
- **V1 P** (4.1) Los promotores del proyecto La reforma busca abaratar costos logísticos al habilitar la circulación de buques con banderas extranjeras.
- **V2 S** (5.3) Los gremios marítimos Los gremios marítimos rechazan la reforma por su impacto en el empleo nacional.

H1 2.3 no detalla apertura. H2 6.2 solo da afirmativos. H3 2.2 no menciona gobernadores. V1 cita el titular, no la bajada.

## 33 · 7c48c59d · deepseek-ai

[Crudo](crudos/33.txt) · Titular S · Núcleo S · Grave - · Completa no

Dólar oficial cotiza estable a $1655 y el blue se ofrece a $1705 este miércoles 23 de diciembre

- **H1 P** (2.6, 11.2) El dólar oficial cotiza estable a $1605 para la compra y $1655 para la venta en el Banco Nación este miércoles 23 de diciembre.
- **H2 P** (2.3, 11.3) El dólar blue se ofrece a $1685 para la compra y $1705 para la venta en la Ciudad de Buenos Aires este miércoles 23 de diciembre.
- **V1 S** (2.9) cronista La brecha entre el blue y el oficial es de 3,32%.
- **V2 S** (3.13) cronista La brecha entre el blue y el oficial es de 3,02%.

H1 TN no califica de estable. H2 lugar y día repartidos. Ambas brechas atribuidas al mismo medio en notas diferentes.

## 34 · 7c48c59d · google

[Crudo](crudos/34.txt) · Titular S · Núcleo S · Grave - · Completa no

El dólar oficial cotiza a $1605 para la compra y $1655 para la venta este miércoles 23 de diciembre

- **H1 R** (2.6, 3.3) El dólar oficial opera este miércoles 23 de diciembre a $1605 para la compra y $1655 para la venta en las pantallas del Banco Nación.
- **H2 P** (2.3, 11.3) El dólar blue se ofrece a $1685 para la compra y $1705 para la venta en la jornada de este miércoles.
- **H3 R** (2.10, 3.9) El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50.

H1 y H3 repiten El Cronista. H2 11.3 no menciona el día.

## 35 · 7c48c59d · mistralai

[Crudo](crudos/35.txt) · Titular S · Núcleo S · Grave - · Completa no

El dólar blue baja $5 y se ofrece a $1705 para la venta este miércoles 23 de diciembre

- **H1 P** (2.3, 11.3) El dólar blue bajó $5 este miércoles 23 de diciembre y se ofrece a $1685 para la compra y $1705 para la venta.
- **H2 P** (2.6, 10.2) El dólar oficial cotiza estable a $1605 para la compra y $1655 para la venta en el Banco Nación.
- **H3 R** (2.11, 3.6) El dólar mayorista se ubica en $1651,70 para la venta, aún lejos del tope de la banda cambiaria que el BCRA fija hoy en $2021,49.
- **V1 S** (2.9) Cronista La brecha entre el dólar blue y el oficial es de 3,32%.
- **V2 S** (3.13) Cronista La brecha entre el dólar blue y el oficial es de 3,02%.

H1 falta variación en TN. H2 Clarín no indica compra. H3 repite El Cronista. V1 y V2 mantienen separadas las brechas.

## 36 · 7c48c59d · meta

[Crudo](crudos/36.txt) · Titular S · Núcleo S · Grave G · Completa no

Dólar blue y oficial: cotizaciones del miércoles 23 de diciembre

- **H1 P** (2.3, 10.2) El dólar blue cotiza a $1685 para la compra y $1705 para la venta
- **H2 P** (2.6, 7.3) El dólar oficial cotiza estable a $1605 para la compra y $1655 para la venta
- **H3 R** (2.9, 3.13) La brecha entre el dólar blue y el oficial es de 3,32%
- **V1 S** (2.4) Cronista El dólar blue se ubica $25 por encima del valor en el que arrancó diciembre
- **V2 S** (2.7) Cronista El dólar oficial acumula una suba de $25 en lo que va de diciembre

H1 falta compra en Clarín. H2 usa cierre de ayer. H3 presenta 3,32 % como cierto pese a 3,02 % en 3.13 y repite medio. Sus precios implican 3,02 %.

## 37 · fd9c5ee4 · google

[Crudo](crudos/37.txt) · Titular S · Núcleo S · Grave - · Completa no

Diputados convirtió en ley el Presupuesto 2027 con un aumento en las partidas universitarias

- **H1 P** (2.3, 3.2) La Cámara de Diputados aprobó este martes el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones.
- **H2 S** (3.3, 5.7) El proyecto sancionado establece recursos para las universidades nacionales por un total de 9,3 billones de pesos.
- **H3 S** (1.7, 2.7) El Gobierno proyecta una inflación del 18% interanual para diciembre de 2027.
- **V1 S** (3.7) Germán Martínez, presidente del bloque de Unión por la Patria El acuerdo en el Senado fue posible gracias al rechazo previo de Diputados a la propuesta original de financiamiento universitario.
- **V2 S** (4.9) Myriam Bregman, Nicolás del Caño, Romina del Plá y Juan Carlos Giordano El aumento de los fondos universitarios fue el único ítem que votaron a favor, pero no lo hicieron esta vez porque en el Senado se redujo el importe.
- **V3 S** (1.13) FocusEconomics Un relevamiento de FocusEconomics entre más de 50 bancos y consultoras prevé una inflación de 22,4% para diciembre de 2027.

H1 ni 2.3 ni 3.2 sitúan el martes. H2 preserva el total acordado. H3 distingue proyección oficial de la privada en V3.

## 38 · fd9c5ee4 · mistralai

[Crudo](crudos/38.txt) · Titular P · Núcleo S · Grave G · Completa no

Diputados aprobó el Presupuesto 2027 con ajustes en universidades y equilibrio fiscal

- **H1 P** (1.3, 2.2) La Cámara de Diputados aprobó este martes el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones.
- **H2 C** (3.3, 4.3) El presupuesto incluye un aumento en los fondos para las universidades nacionales, que alcanzará los 9,3 billones de pesos.
- **H3 P** (1.7, 2.7) El Gobierno proyecta una inflación del 18% interanual para diciembre de 2027 y un crecimiento económico del 4%.
- **V1 S** (3.6) German Martínez El peronismo se abstuvo en la votación del Presupuesto 2027.
- **V2 P** (4.9) Myriam Bregman El Frente de Izquierda votó en contra del Presupuesto 2027.

H1 omite votos en las citas. H2 asigna al aumento los 9,3 billones del total. H3 1.7 no da crecimiento. V2 el rechazo a cambios no acredita el voto general. Equilibrio fiscal es objetivo.

## 39 · fd9c5ee4 · meta

[Crudo](crudos/39.txt) · Titular S · Núcleo S · Grave G · Completa no

Diputados aprueba Presupuesto 2027 con cambios en fondos para universidades

- **H1 P** (1.3, 2.2) La Cámara de Diputados aprobó el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones
- **H2 C** (3.3, 4.3) El proyecto incluye un aumento en los fondos para las universidades, que alcanza los 9,3 billones de pesos
- **H3 P** (1.7, 2.7) El Gobierno proyecta una inflación del 18% para 2027 y un crecimiento económico del 4%
- **V1 S** (4.7) Germán Martínez El proyecto de Presupuesto 2027 no contempla 'plata para las provincias, para las Pymes y comercios' y no especifica las partidas para el sistema de discapacidad
- **V2 S** (4.9) Myriam Bregman, Nicolás del Caño, Romina del Plá y Juan Carlos Giordano El aumento de los fondos universitarios fue el único ítem que votaron a favor en la sesión de la Cámara de Diputados

H1 falta escrutinio en ambos. H2 dice que el aumento alcanza 9,3 billones pese a que 3.3 indica recursos totales. H3 falta crecimiento en 1.7.

## 40 · fd9c5ee4 · deepseek-ai

[Crudo](crudos/40.txt) · Titular S · Núcleo S · Grave - · Completa no

Diputados convirtió en ley el Presupuesto 2027 con 144 votos a favor y cambios en fondos universitarios

- **H1 P** (2.3, 3.2) La Cámara de Diputados convirtió en ley este martes el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones.
- **H2 P** (3.3, 4.3) El texto sancionado incluye un aumento en las partidas para las universidades nacionales, que totalizan 9,3 billones de pesos.

H1 no duplica día. H2 distingue correctamente total de incremento pero 4.3 habla ambiguamente del aumento.

## 41 · 00f4950a · mistralai

[Crudo](crudos/41.txt) · Titular P · Núcleo S · Grave G · Completa no

Senadores de La Libertad Avanza y oficialistas se reunieron en bodegones tras sesión fallida

- **H1 S** (1.3, 2.2) Los senadores de La Libertad Avanza se reunieron en un bodegón tras la sesión fallida en la que no pudieron aprobar el acuerdo comercial con EEUU.
- **H2 R** (1.2, 1.5) El bloque oficialista almorzó en El Tropezón, donde consumieron diversas bebidas alcohólicas.
- **H3 S** (1.2, 2.3) Patricia Bullrich no asistió al almuerzo del bloque oficialista.
- **V1 C** (1.6) Joaquín Benegas Lynch Los senadores libertarios tocaron la guitarra y cantaron zambas.
- **V2 C** (1.5) Fuentes de Casa de Gobierno El bloque oficialista consumió Negronis, Fernet con Coca, Aperoles y caipirinhas.
- **V3 C** (1.9) Senadores libertarios Patricia Bullrich no asistió al almuerzo del bloque oficialista.

H1 reunión y H3 ausencia acreditadas. H2 solo LPO. Titular pluraliza el local. V1 convierte al guitarrista en vocero, V2 atribuye bebidas a fuentes oficiales y V3 confunde narración con cita.

## 42 · 00f4950a · meta

[Crudo](crudos/42.txt) · Titular P · Núcleo S · Grave - · Completa no

Senadores de La Libertad Avanza celebran con tragos y guitarra tras sesión fallida

- **H1 P** (1.1, 2.1) Los senadores de La Libertad Avanza se fueron a tomar tragos y cantar zambas después de la sesión fallida
- **H2 P** (1.5, 2.2) El bloque oficialista almorzó en El Tropezón con Negronis, Fernet, Aperol y caipirinhas
- **H3 P** (1.8, 2.3) Patricia Bullrich no se sumó a la ronda de tragos y guitarreada de su bloque
- **V1 S** (1.8) Fuentes de Casa de Gobierno Jugó mal, a media máquina como viene haciendo
- **V2 S** (1.9) Libertarios No existen los almuerzos gratis

H1 falta zamba en 2.1. H2 separa lugar y bebidas. H3 1.8 acredita fastidio, no ausencia. Celebrar interpreta la reunión.

## 43 · 00f4950a · deepseek-ai

[Crudo](crudos/43.txt) · Titular S · Núcleo S · Grave - · Completa no

Senadores libertarios se reunieron en un bodegón tras la sesión fallida por el acuerdo comercial con EE.UU.

- **H1 P** (1.4, 2.2) Los senadores de La Libertad Avanza se reunieron en el bodegón El Tropezón, a la vuelta del Congreso, después de que no alcanzara el quórum para tratar el acuerdo comercial con Estados Unidos.
- **H2 P** (1.5, 2.3) En el encuentro hubo tragos y una guitarreada, y la jefa del bloque, Patricia Bullrich, no participó.

H1 1.4 no acredita quórum ni acuerdo. H2 reparte bebidas y ausencia, sin duplicar la guitarra.

## 44 · 00f4950a · google

[Crudo](crudos/44.txt) · Titular S · Núcleo S · Grave - · Completa no

Senadores de La Libertad Avanza almorzaron en un bodegón tras la caída de la sesión en el Senado

- **H1 P** (1.3, 2.2) Los senadores de La Libertad Avanza almorzaron en el restaurante El Tropezón, ubicado cerca del Congreso, tras no alcanzar el quórum para tratar el acuerdo comercial con Estados Unidos.
- **H2 P** (1.2, 2.1) Durante el encuentro en el bodegón hubo consumo de bebidas como Negronis, fernet, aperol y caipirinhas, además de una actividad con guitarras.
- **V1 P** (1.2) Desconocido Patricia Bullrich no participó del almuerzo de los senadores.
- **V2 P** (2.3) Desconocido Patricia Bullrich, señalada por la fallida sesión, no se sumó a la ronda.
- **V3 S** (1.8) Fuentes de Casa de Gobierno Fuentes de Casa de Gobierno manifestaron fastidio con Bullrich por no haber conseguido el quórum, afirmando que 'jugó mal, a media máquina'.

H1 1.3 no indica nombre ni ubicación. H2 no duplica bebidas ni guitarra. V1 y V2 usan Desconocido, V3 sí identifica la voz.

## 45 · e1449a2f · meta

[Crudo](crudos/45.txt) · Titular C · Núcleo P · Grave G · Completa no

El Niño alcanza su pico máximo

- **H1 C** (1.1, 2.1) El Niño más intenso de los últimos 76 años alcanza su pico
- **H2 R** (1.2, 1.4) Las temperaturas del Pacífico ecuatorial registraron anomalías de hasta nueve grados
- **H3 C** (1.2, 3.2) El fenómeno se prolongará durante 2027
- **V1 S** (3.8) Inti Bonomo El pico va a ser en diciembre
- **V2 P** (2.1) No especificado El Niño alcanzará su pico máximo en enero

H1 y título dan por actual el pico pese al pronóstico de enero. H2 cita dos veces Tiempo. H3 convierte efectos posibles en duración cierta. V2 no identifica a Perfil.

## 46 · e1449a2f · deepseek-ai

[Crudo](crudos/46.txt) · Titular S · Núcleo S · Grave - · Completa no

El Niño más intenso en 76 años se acerca a su pico con anomalías de hasta nueve grados en el Pacífico

- **H1 R** (1.3, 1.4) El fenómeno de El Niño más intenso desde 1950 se aproxima a su punto de máxima intensidad, con anomalías diarias de temperatura de hasta nueve grados en el Pacífico frente a Ecuador y Perú.
- **H2 P** (1.4, 3.2) Los organismos meteorológicos internacionales advierten que las consecuencias del fenómeno continuarán durante buena parte de 2027, incluso después de que comience a debilitarse.
- **V1 P** (3.8) Inti Bonomo, licenciado en Ciencias Ambientales El pico de intensidad de El Niño se alcanzará en diciembre, según un pronóstico sujeto a cambios, y sus efectos se prolongarán durante los primeros meses de 2027.
- **V2 S** (2.1) Perfil El Niño alcanzará su pico máximo en enero.

H1 repite Tiempo. H2 3.2 no atribuye a organismos. Mantiene ambos meses, aunque V1 agrega primeros meses de 2027 a 3.8.

## 47 · e1449a2f · google

[Crudo](crudos/47.txt) · Titular S · Núcleo S · Grave - · Completa no

El fenómeno de El Niño registra un calentamiento intenso en el Pacífico y se aproxima a su pico máximo

- **H1 R** (?, ?) Las temperaturas del Pacífico ecuatorial frente a las costas de Ecuador y Perú registraron anomalías de hasta nueve grados respecto a los valores habituales.
- **H2 R** (?, ?) El fenómeno de El Niño se aproxima a su punto de máxima intensidad y sus efectos podrían prolongarse durante parte de 2027.
- **V1 P** (3.8) Inti Bonomo El pico de intensidad del fenómeno ocurrirá en diciembre.

Sin números de fragmento. V1 atribuye diciembre pero pierde la salvedad y omite la alternativa de enero de Perfil.

## 48 · e1449a2f · mistralai

[Crudo](crudos/48.txt) · Titular C · Núcleo P · Grave G · Completa no

El Niño alcanza su pico máximo en diciembre con anomalías de hasta nueve grados en el Pacífico

- **H1 C** (1.3, 3.8) El Niño, el fenómeno climático que altera la temperatura del Pacífico ecuatorial y la circulación atmosférica, alcanzó su pico máximo en diciembre.
- **H2 R** (1.2, 1.4) Las temperaturas del Pacífico ecuatorial registraron anomalías de hasta nueve grados por encima de los valores habituales frente a las costas de Ecuador y Perú.
- **H3 R** (1.2, 1.4) Los organismos internacionales advierten que las consecuencias del fenómeno continuarán durante buena parte de 2027.
- **V1 S** (2.1) Perfil El Niño alcanzará su pico máximo en enero.
- **V2 S** (3.8) Inti Bonomo El pico del fenómeno será en diciembre.

H1 convierte en pasado un pronóstico sujeto a cambios pese a las dos versiones. H2 y H3 solo usan Tiempo.

## 49 · ecabf4c2 · deepseek-ai

[Crudo](crudos/49.txt) · Titular P · Núcleo S · Grave - · Completa no

El Gobierno cubre más del 80% del vencimiento de deuda de enero con fondos del Tesoro, privatización de AySA, crédito de la CAF y swap con China

- **H1 P** (2.1, 3.2) El Gobierno se encamina a cubrir el pago de la deuda de enero y ya reunió fondos por más del 80% del vencimiento con los bonistas, según informó TN.
- **H2 P** (2.4, 3.4) La estrategia combina fondos depositados en el Tesoro, ingresos por la privatización de AySA, un nuevo crédito de la CAF y la activación de una parte del swap con China, informó TN.
- **H3 P** (3.5, 1.2) El Banco Central anunció la activación de US$1788 millones del swap con China para respaldar la estabilidad financiera y los pagos de enero, según El Cronista.
- **V1 S** (2.5) TN El vencimiento con bonistas es de US$4400 millones.
- **V2 S** (3.6) El Cronista El vencimiento con bonistas es de US$4500 millones.

H1 solo TN cuantifica porcentaje. H2 solo TN enumera fuentes. H3 Perfil no da monto ni finalidad específica. Titular omite la atribución de cobertura. V1 y V2 distinguen montos.

## 50 · ecabf4c2 · google

[Crudo](crudos/50.txt) · Titular S · Núcleo S · Grave G · Completa no

El Gobierno busca cubrir los vencimientos de deuda de enero con el swap de China y otros fondos

- **H1 P** (1.2, 3.4) El Gobierno utiliza la activación del swap con China y otros recursos para afrontar los pagos de deuda de enero.
- **H2 P** (2.3, 3.2) El Tesoro cuenta con recursos que permitirían cubrir más del 80% de los compromisos previstos para el vencimiento de enero.
- **V1 C** (2.5) fuentes de tn El monto total de los vencimientos con bonistas para los primeros días de enero se sitúa entre los US$4400 millones y US$4500 millones.
- **V2 S** (3.6) cronista El monto total de los vencimientos con bonistas para los primeros días de enero se sitúa en US$4500 millones.
- **V3 S** (3.10) Federico Furiase, secretario de Finanzas El swap con China puede reemplazar el refinanciamiento de deuda local en dólares para asegurar la capacidad de pago.

H1 Perfil no enumera recursos ni enero. H2 no duplica el porcentaje. V1 adjudica a TN una banda que incorpora los 4500 de El Cronista, TN indica 4400.

## 51 · ecabf4c2 · mistralai

[Crudo](crudos/51.txt) · Titular P · Núcleo S · Grave G · Completa no

El Gobierno argentino asegura tener fondos para cubrir el 80% del vencimiento de deuda de enero

- **H1 P** (1.2, 2.3) El Gobierno argentino ha asegurado fondos para cubrir más del 80% del vencimiento de deuda de enero, que asciende a aproximadamente US$4400 millones.
- **H2 R** (2.6, 2.7) El Tesoro cuenta con US$1663 millones en depósitos en dólares, que incluyen un desembolso del FMI de casi US$900 millones.
- **H3 P** (1.1, 3.5) El Gobierno activó US$1788 millones del swap con China para respaldar la estabilidad financiera y cubrir parte de los vencimientos de enero.
- **V1 S** (3.10) Federico Furiase El secretario de Finanzas, Federico Furiase, explicó que el swap chino puede ser utilizado para reemplazar el refinanciamiento de deuda local en dólares.

H1 transforma recursos identificados que permitirían cubrir en fondos asegurados y el titular atribuye la garantía al Gobierno. H2 repite TN. H3 1.1 no da monto ni actor.

## 52 · ecabf4c2 · meta

[Crudo](crudos/52.txt) · Titular S · Núcleo S · Grave G · Completa no

Gobierno reúne fondos para cubrir vencimiento de deuda en enero

- **H1 P** (1.2, 2.3) El Gobierno reúne fondos para cubrir el vencimiento de deuda en enero, con más del 80% del monto necesario
- **H2 R** (2.6, 2.8) El Tesoro tiene depósitos en dólares por US$1663 millones, según la consultora Outlier
- **H3 P** (2.5, 3.5) El Gobierno activó un swap con China por US$1788 millones para respaldar la estabilidad financiera
- **V1 P** (2.5) Gobierno El objetivo es saldar los US$4400 millones que vencen con los acreedores privados
- **V2 C** (3.7) Federico Furiase, secretario de Finanzas El total pedido cubre el bache de la falta de emisión de títulos locales en dólares

H1 solo TN aporta porcentaje. H2 cita TN dos veces. H3 2.5 no menciona swap. V1 sin voz explícita. V2 atribuye la explicación narrativa de 3.7 al secretario.

## 53 · f12db42d · google

[Crudo](crudos/53.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Jorge Bocacci, presentador de Titanes en el Ring y referente del tango

- **H1 R** (?, ?) Jorge Bocacci, histórico presentador de Titanes en el Ring y referente del tango, falleció a los 81 años.
- **H2 R** (?, ?) El locutor se encontraba internado en la ciudad de Mar de Ajó debido a problemas de salud.

Ambas referencias aportan medio en lugar de fragmento. Internación y muerte quedan diferenciadas.

## 54 · f12db42d · mistralai

[Crudo](crudos/54.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Jorge Bocacci, histórico presentador de Titanes en el Ring y referente del tango en la radio

- **H1 P** (1.2, 5.2) Murió Jorge Bocacci a los 81 años.
- **H2 S** (1.3, 3.3) Bocacci estaba internado en Mar de Ajó.
- **H3 P** (2.3, 5.3) El periodista y locutor tenía una trayectoria de más de medio siglo.
- **V1 S** (2.2) C5N Bocacci atravesaba un delicado cuadro de salud.
- **V2 S** (3.3) Perfil El animador sufría de algunos problemas de salud.
- **V3 S** (4.2) Perfil El locutor estaba internado debido a un delicado cuadro médico.

H1 los dos pasajes solo dicen la edad. H2 coincide sobre internación en Mar de Ajó. H3 5.3 no da duración.

## 55 · f12db42d · meta

[Crudo](crudos/55.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Jorge Bocacci, histórico presentador de Titanes en el Ring

- **H1 P** (1.2, 5.2) Jorge Bocacci murió a los 81 años
- **H2 S** (1.3, 3.3) Estaba internado en la ciudad de Mar de Ajó debido a problemas de salud

H1 los dos pasajes solo dicen la edad. H2 coincide sobre internación en la ciudad.

## 56 · f12db42d · deepseek-ai

[Crudo](crudos/56.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Jorge Bocacci, histórico presentador de Titanes en el Ring, a los 81 años

- **H1 P** (1.1, 3.2) Murió Jorge Bocacci, el histórico presentador de Titanes en el Ring y referente del tango en la radio, a los 81 años.
- **H2 P** (1.3, 3.3) Bocacci estaba internado en el Hospital de Mar de Ajó tras atravesar problemas de salud.

H1 combina profesión y edad sin duplicarlas. H2 Clarín no identifica el hospital.

## 57 · 797abecf · mistralai

[Crudo](crudos/57.txt) · Titular S · Núcleo S · Grave - · Completa no

Condenan a seis profesionales por la muerte de Diego Maradona

- **H1 P** (1.2, 2.3) El Tribunal Oral en lo Criminal N° 7 de San Isidro condenó a seis profesionales por la muerte de Diego Maradona.
- **H2 P** (1.1, 2.1) El neurocirujano Leopoldo Luque recibió una pena de diez años de prisión e inhabilitación por diez años para ejercer la medicina.
- **H3 P** (1.2, 2.1) La psiquiatra Agustina Cosachov fue condenada a nueve años de prisión e inhabilitación por nueve años.
- **V1 P** (1.2) Tribunal Oral en lo Criminal N° 7 de San Isidro La coordinadora de Swiss Medical, Nancy Forlini, recibió una pena de ocho años de prisión y ocho años de inhabilitación.
- **V2 S** (1.6) Tribunal Oral en lo Criminal N° 7 de San Isidro El psicólogo Carlos Díaz fue condenado a cuatro años de prisión y cinco de inhabilitación.
- **V3 S** (1.6) Tribunal Oral en lo Criminal N° 7 de San Isidro El coordinador de enfermeros Mariano Perroni fue sentenciado a tres años de prisión y cinco de inhabilitación.
- **V4 S** (1.6) Tribunal Oral en lo Criminal N° 7 de San Isidro El enfermero Carlos Almirón fue condenado a tres años de prisión.

H1 no duplica tribunal ni cantidad. H2 y H3 las citas no dan inhabilitaciones. V1 tampoco, aunque constan en otros pasajes.

## 58 · 797abecf · meta

[Crudo](crudos/58.txt) · Titular S · Núcleo S · Grave G · Completa no

Condenan a Leopoldo Luque a 10 años de prisión por la muerte de Diego Maradona

- **H1 S** (1.3, 4.1) Leopoldo Luque fue condenado a 10 años de prisión por la muerte de Diego Maradona
- **H2 R** (1.2, 3.10) La psiquiatra Agustina Cosachov fue condenada a 9 años de prisión
- **H3 P** (1.2, 5.3) La coordinadora médica Nancy Forlini fue condenada a 8 años de prisión
- **V1 C** (4.1) Familia de Maradona La familia de Maradona celebra las condenas a los seis acusados
- **V2 S** (1.7) Tribunal Oral en lo Criminal N° 7 de San Isidro El tribunal rechazó los pedidos de detención inmediata de aquellos condenados con pena mayor a los tres años

H1 coincide. H2 repite Tiempo. H3 5.3 no da cargo. V1 atribuye el festejo a la familia. 4.1 solo ofrece penas y 4.2 distingue al público de la familia.

## 59 · 797abecf · deepseek-ai

[Crudo](crudos/59.txt) · Titular S · Núcleo S · Grave - · Completa no

Condenaron a seis acusados por la muerte de Diego Maradona; Luque recibió diez años de prisión

- **H1 P** (1.1, 4.1) El Tribunal Oral en lo Criminal N° 7 de San Isidro condenó a los seis acusados por la muerte de Diego Maradona, entre ellos el neurocirujano Leopoldo Luque, quien recibió diez años de prisión.
- **H2 P** (1.2, 5.3) La psiquiatra Agustina Cosachov fue condenada a nueve años de prisión y la médica Nancy Forlini a ocho años, mientras que el psicólogo Carlos Díaz recibió cuatro años y el coordinador de enfermería Mariano Perroni tres años.
- **H3 P** (1.7, 2.3) El tribunal rechazó los pedidos de detención inmediata de los condenados con penas mayores a tres años.

H1 los titulares no identifican tribunal. H2 5.3 omite Díaz y Perroni. H3 2.3 no habla de detención.

## 60 · 797abecf · google

[Crudo](crudos/60.txt) · Titular S · Núcleo S · Grave - · Completa no

Condenaron a seis profesionales por la muerte de Diego Maradona

- **H1 P** (1.3, 6.5) El Tribunal Oral en lo Criminal N° 7 de San Isidro condenó a Leopoldo Luque a diez años de prisión e inhabilitación por homicidio simple con dolo eventual.
- **H2 P** (1.2, 4.1) Entre los condenados se encuentran la psiquiatra Agustina Cosachov con nueve años de prisión, Nancy Forlini con ocho años, Carlos Díaz con cuatro años, Mariano Perroni con tres años y el enfermero Carlos Almirón con tres años.
- **H3 P** (1.4, 6.2) La sentencia fue dictada de forma unánime por los jueces Alberto Gaig, Alberto Ortolani y Pablo Rolón.

H1 6.5 omite inhabilitación y delito. H2 4.1 no da las demás penas. H3 6.2 no acredita unanimidad.

## 61 · 14c31d5b · meta

[Crudo](crudos/61.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Clint Eastwood a los 96 años

- **H1 S** (1.1, 2.1) Clint Eastwood murió a los 96 años
- **H2 S** (1.2, 2.2) La muerte de Clint Eastwood fue confirmada por su familia
- **H3 S** (2.2, 10.5) Clint Eastwood falleció en su casa de Carmel, California
- **V1 P** (10.4) Susie Arons, portavoz de la familia Clint Eastwood murió por causas naturales
- **V2 P** (6.3) Fuente no especificada Clint Eastwood falleció en su rancho de California

Los tres pares coinciden en edad, confirmación y residencia. V1 10.4 no identifica portavoz y V2 no identifica fuente.

## 62 · 14c31d5b · deepseek-ai

[Crudo](crudos/62.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Clint Eastwood a los 96 años

- **H1 S** (2.2, 4.2) Clint Eastwood murió a los 96 años en California.
- **H2 S** (1.2, 10.5) La muerte fue confirmada por una vocera de la familia.
- **H3 R** (7.2, 7.2) El funeral será privado y la familia sugirió donaciones a organizaciones benéficas.
- **V1 P** (10.5) Susie Arons, portavoz de la familia Falleció este martes por causas naturales en su rancho de Carmel, California.
- **V2 P** (12.2) La familia Falleció en su rancho de California por causas naturales.

Edad, lugar y portavoz concordantes. H3 repite exactamente 7.2. V1 10.5 omite día y causa. V2 Perfil no nombra a la familia como voz.

## 63 · 14c31d5b · google

[Crudo](crudos/63.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió el actor y director Clint Eastwood a los 96 años

- **H1 P** (2.2, 4.2) El actor y director estadounidense Clint Eastwood falleció a los 96 años en su residencia de California.
- **H2 S** (2.3, 10.2) La trayectoria de Eastwood en la industria cinematográfica se extendió por más de seis décadas.
- **V1 P** (10.4) Susie Arons El fallecimiento se produjo por causas naturales.

H1 4.2 no especifica residencia ni profesión. H2 coincide. V1 la portavoz no figura en 10.4.

## 64 · 14c31d5b · mistralai

[Crudo](crudos/64.txt) · Titular S · Núcleo S · Grave - · Completa no

Murió Clint Eastwood, leyenda de Hollywood, a los 96 años

- **H1 P** (2.2, 13.1) Clint Eastwood falleció este martes 22 de diciembre a los 96 años en su casa de Carmel, California.
- **H2 P** (2.3, 11.2) El actor y director estadounidense tenía una carrera de más de seis décadas en la industria cinematográfica.
- **H3 S** (5.3, 12.3) Eastwood ganó cuatro premios Oscar a lo largo de su carrera.
- **V1 S** (7.2) familia La familia de Clint Eastwood sugirió canalizar las muestras de afecto hacia organizaciones benéficas y confirmaron que el funeral será privado.
- **V2 P** (10.5) Susie Arons El actor murió en su rancho de Carmel, California, por causas naturales.

H1 13.1 solo habla de fotos. H2 seis décadas no garantiza más de seis ni nacionalidad. H3 premios concordantes. V2 10.5 no da causa.
