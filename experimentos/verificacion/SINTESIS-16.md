# Noema: las 16 síntesis con relato común arriba y diferencias atribuidas abajo

Armado el 23/12/2026 a partir de `lectura-simple.txt` y de `REVISION-CONTENIDO.md`. No hice llamadas a modelos, no toqué el repo y no publiqué nada.

## Criterio

- **Arriba, el relato común:** titular y oraciones sostenidas por al menos dos medios distintos. Dos notas del mismo medio cuentan como uno solo.
- **Abajo, las diferencias y versiones:** datos que trae un solo medio, datos en los que los medios no coinciden y declaraciones de personas o fuentes. Cada una va atribuida al medio o a la persona que la dice, y solo si las notas confirman esa atribución.
- Una versión con atribución falsa se descarta. No la reasigné a otro salvo que las notas muestren claramente quién lo dijo, y en ese caso lo aclaro.
- Saqué lo que presenta un pronóstico o un dato disputado como hecho cierto.
- Referencias: "medio nN.fF" es la nota N, fragmento F. "Salida #N" es el intento N.
- Cuando una oración de abajo no está en ninguna salida y la armé con palabras de las notas, lo marco con **[redactada con palabras de las notas]**.

---

## 1. Insfrán (6692d760). Base: salida 1 (DeepSeek), con las versiones de Insfrán de la salida 4 (Llama)

**Corte Suprema declara inconstitucional cláusula que habilitaba noveno mandato de Insfrán en Formosa**

Relato común:
- La Corte Suprema de Justicia declaró por unanimidad la inconstitucionalidad de la cláusula transitoria cuarta de la Constitución de Formosa, incorporada en la reforma de 2025, que habilitaba a Gildo Insfrán a postularse para un noveno mandato consecutivo en las elecciones de 2027. (lpo n2.f6 y tiempoar n3.f3 para la unanimidad; tn n1.f5 y tiempoar n3.f6-7 para la cláusula y la reforma de 2025; tn n1.f2 y lanacion n12.f2 para 2027)
- El fallo, adoptado por los jueces Horacio Rosatti, Carlos Rosenkrantz y Ricardo Lorenzetti, consideró que la cláusula vulnera el principio republicano de gobierno consagrado en la Constitución Nacional. (tiempoar n3.f2, na n9.f5; lpo n2.f6, na n9.f5)

Diferencias y versiones:
- **Gildo Insfrán:** "La decisión de la Corte Suprema condiciona el escenario electoral de 2027". (tn n8.f4, na n9.f6, lanacion n12.f7, eldestape n10.f2, perfil n11.f3). Sale de la salida 4.
- **Gildo Insfrán:** "Consideramos que lo hace con discutibles argumentos de naturaleza política que sientan un peligroso precedente para el federalismo argentino". (tn n8.f5, na n9.f7, lanacion n12.f8). Sale de la salida 4.
- **NA:** la decisión también alcanza al vicegobernador Eber Walter Solís, habilitado por esa cláusula para competir por un tercer mandato consecutivo. (na n9.f5). **[redactada con palabras de las notas]**

Descartadas:
- Salida 2, "Allegados al oficialismo provincial": es narración de Tiempo Argentino (tiempoar n3.f7 y n3.f12).
- Salida 3, segunda versión atribuida a Insfrán: es la noticia misma.
- El procurador Casal (salidas 3 y 4) está sostenido por tn n1.f4 y tiempoar n3.f9, pero no suma al núcleo. Se podría agregar arriba.

---

## 2. Privatización de AySA (2754aecc). Base: salida 5 (Gemma)

**El Gobierno concretó la privatización de AySA por US$340 millones**

Relato común:
- El Gobierno nacional concretó la venta del 90% de las acciones de Agua y Saneamientos Argentinos (AySA) al sector privado. (tn n1.f2, clarin n2.f2, ambito n5.f2)
- La operación generará ingresos por US$340 millones que se destinarán a cubrir vencimientos de deuda. (tn n1.f1, ambito n5.f3; iprofesional n3.f1 dice "para pagar deuda")

Diferencias y versiones:
- **Ministerio de Economía (según C5N):** "Representa un hito que redundará en más obras y un mejor servicio". (c5n n4.f2). Sale de la salida 5.
- **Luis Caputo, ministro de Economía:** "Este es un paso más en el programa de privatizaciones que lleva adelante el Gobierno Nacional". (tn n1.f8). Sale de las salidas 5 y 6.
- **Luis Caputo:** "El sector privado asumirá la operación y las obligaciones establecidas en el contrato, mientras que el Estado conservará las funciones de regulación y control del servicio". (tn n1.f7). En la salida 6 figuraba como hecho; la bajé como declaración de Caputo, que es quien lo dice en TN.
- **Ámbito:** los fondos se destinarán a afrontar vencimientos de deuda en enero. (ambito n5.f3). Sale de la salida 8, atribuida a Ámbito.
- **TN, según fuentes de la compañía:** a partir de ahora la firma se llamará Compañía Aguas del Plata S.A. (CAPSA). (tn n1.f3). **[redactada con palabras de las notas]**

Descartadas:
- Salida 6, "Fuentes de la compañía": la frase es narración de TN (tn n1.f9).
- Salida 7, "Ministerio de Economía": la frase es narración de TN (tn n1.f9).
- Salida 7, "Empresarios": es el titular de Clarín (clarin n2.f1).
- Salida 8, "iProfesional": repite lo que ya está arriba.

---

## 3. AySA pasa a CAPSA (aafb829e). Base: salida 11 (DeepSeek), con la versión de Caputo de la salida 12 (Gemma)

**AySA pasó a manos privadas: CAPSA asumió la concesión por 30 años con compromiso de inversión de US$2.000 millones**

Relato común:
- Compañía Aguas del Plata SA (CAPSA), consorcio integrado por Rowing y Transclor, asumió la conducción de AySA tras pagar US$340,2 millones por el 90% de las acciones, mientras el 10% restante quedó en manos de los trabajadores. (lanacion n2.f4 y f8, pagina12 n4.f3, cronista n1.f5; el 10%: lanacion n2.f5, na n3.f6)
- La concesión se firmó por 30 años con opción a otros 10, y el nuevo operador se comprometió a invertir US$2.000 millones en el período 2027-2031. (cronista n1.f3-4, lanacion n2.f9, na n3.f7-8)
- Emilio Basavilbaso será el presidente de la empresa y Maximiliano Kassai el CEO. (cronista n1.f6, lanacion n2.f11 y f15, na n3.f2)

Diferencias y versiones:
- **Luis Caputo, ministro de Economía:** "Entre 2027 y 2031, el nuevo operador deberá ejecutar un Plan de Acción obligatorio de $2,89 billones (a valores de diciembre de 2025, sin IVA), equivalente a más de USD 2.000 millones en obras de infraestructura para el AMBA". (cronista n1.f10). Sale de la salida 12.
- **La Nación:** el anuncio de inversión "suena a gesto, pero es casi lo mismo que ya le exigían los pliegos". (lanacion n2.f10). **[redactada con palabras de las notas]**
- **La Nación:** Basavilbaso "ocupa el lugar que deja Alejo Maxit". (lanacion n2.f11). **[redactada con palabras de las notas]**
- **La Nación:** "Según se confirmó, el nombre sobrevive y la marca AySA se mantendrá". (lanacion n2.f7). **[redactada con palabras de las notas]**

Descartadas:
- Salida 9, "NA": la frase es de La Nación (lanacion n2.f11).
- Salida 10, "Fuente de la empresa": es una opinión de La Nación (lanacion n2.f10). La pasé abajo atribuida a La Nación.

---

## 4. EE.UU. y Cuba (f48edad7). Base: salida 13 (Llama)

**Estados Unidos realiza ejercicios militares cerca de Cuba**

Relato común:
- Estados Unidos anunció ejercicios militares cerca de Cuba en pleno aumento de la tensión bilateral. (clarin n1.f1, pagina12 n4.f1)
- El Comando Sur confirmó que desarrolla una serie de entrenamientos marítimos y anfibios en aguas del Caribe. (clarin n1.f2, tn n2.f3)
- Las maniobras se llevan a cabo en las inmediaciones de la base naval estadounidense de la bahía de Guantánamo. (clarin n1.f3, tn n2.f3, pagina12 n4.f2)

Diferencias y versiones:
- **Donald Trump, presidente de EE.UU. (según TN):** declaró que "algo muy espectacular y positivo" ocurriría en Cuba en los próximos dos años, o quizá "antes", cuando se le preguntó sobre la posibilidad de derrocar a los dirigentes de La Habana. (tn n2.f5). Sale de la salida 16.
- **Miguel Díaz-Canel, presidente de Cuba (según TN):** prometió el sábado "el infierno en la tierra" a cualquier posible agresor. (tn n2.f6). Sale de la salida 13.
- **TN:** un portavoz del mando militar estadounidense no precisó si estas operaciones están relacionadas con una posible acción militar contra La Habana. (tn n2.f4). Sale de la salida 14. La atribuí a TN porque es lo que narra TN, no una declaración del portavoz.
- **TN:** los ejercicios incluyen "interdicción marítima, recuperación de personal y evacuación de heridos". (tn n2.f7). Sale de las salidas 15 y 16.
- **TN:** los ejercicios son "una nueva muestra de presión sobre la Revolución cubana para que sus gobernantes abandonen el poder". (tn n2.f2). Sale de la salida 15, atribuida a TN.

---

## 5. Bono ANSES (c26acb22). Base: salida 17 (DeepSeek), con la oración del pago junto con los haberes de la salida 20 (Llama)

**Gobierno confirmó bono de hasta $70.000 para jubilados y pensionados en enero de 2027**

Relato común:
- El Gobierno confirmó el pago de un bono extraordinario previsional de hasta $70.000 para jubilados, pensionados y titulares de prestaciones no contributivas que cobran a través de la ANSES, que se abonará en enero de 2027. (na n2.f3, tn n3.f2)
- El bono también alcanza a beneficiarios de la PUAM y a titulares de pensiones no contributivas por vejez, invalidez, madres de siete hijos o más y demás pensiones no contributivas y graciables. (na n2.f5, cronista n5.f8-9, tn n3.f4)
- Cobrarán los $70.000 íntegros los titulares que, al sumar todos sus haberes previsionales vigentes, perciban un ingreso igual o inferior al haber mínimo garantizado, mientras que quienes superen ese ingreso accederán a una suma menor. (na n2.f6, c5n n4.f3)
- El bono no estará sujeto a descuentos ni se computará para otros conceptos. (na n2.f4, tn n3.f11). Corregido por Kai: "junto con los haberes del primer mes de 2027" solo lo dice TN (tn n3.f6), así que baja a diferencias.

Diferencias y versiones:
- **TN:** el bono se pagará junto con un aumento por movilidad del 1,5% en enero, con lo que la jubilación mínima llegaría a $460.603,65 y, con el bono de $70.000, ascendería a $530.603,65; la PUAM quedaría en $368.482,92 y las PNC en $322.422,56. (tn n3.f7-10). Sale de la salida 17.
- **El Cronista:** el refuerzo se pagará junto con un nuevo aumento por movilidad, que sería del 1,52% por la inflación de noviembre de 2026. (cronista n5.f6). Sale de la salida 17.
- **La Nación:** las PNC reciben en enero un incremento del 1,52%; la jubilación mínima queda en $460.694,40 con bono de $70.000 (total $530.694,40), la PUAM en $368.555,52 con bono (total $438.555,52) y las PNC de invalidez o vejez en $322.486,08 con bono (total $392.486,08). (lanacion n6.f3 y f7). Sale de la salida 17.
- **TN:** el valor del bono está congelado desde marzo de 2024. (tn n3.f5). Sale de la salida 18.
- **El Destape:** el Gobierno volvió a congelar el bono de $70.000, que debería ser más del triple si se actualiza por inflación. (eldestape n7.f1 y f3). Sale de las salidas 18 y 20.
- **TN:** la ANSES pagará el extra junto con los haberes del primer mes de 2027. (tn n3.f6)
- **NA:** el decreto aclaró que el cálculo contempla el conjunto de las prestaciones de cada persona y no solo una jubilación o pensión individual. (na n2.f7). Sale de la salida 19.

Nota: TN da 1,5% y La Nación y El Cronista dan 1,52%. La Nación explica que para estas prestaciones se toma el porcentaje con dos decimales (lanacion n6.f5). Las cifras finales de la mínima también difieren en unos $90. Por eso van abajo, atribuidas.

---

## 6. Dólar del martes 22/12 (dcf173e8). Base: salida 21 (Gemma)

**El dólar oficial cotiza a $1605 para la compra y $1655 para la venta este martes 22 de diciembre**

Relato común:
- El dólar oficial se ubicó en $1605 para la compra y $1655 para la venta en la jornada de este martes 22 de diciembre. (cronista n1.f3, lanacion n3.f3)
- El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50. (cronista n1.f9, lanacion n3.f6)

Diferencias y versiones:
- **El Cronista:** el dólar blue operó a $1690 para la compra y $1710 para la venta, y subió $5. (cronista n1.f10, cronista n2.f3). Sale de la salida 21.
- **La Nación:** el dólar blue operó a $1685 para la compra y $1705 para la venta. (lanacion n3.f5). Sale de la salida 21.
- **El Cronista:** la brecha entre el blue y el oficial es de 3,32%. (cronista n1.f13). Sale de las salidas 22 y 23.
- **El Cronista:** el dólar mayorista se ubica en $1651,70 para la venta. (cronista n1.f6). **[redactada con palabras de las notas]**
- **La Nación:** el mayorista cotizó a $1628,00. (lanacion n3.f6). **[redactada con palabras de las notas]**

Descartado: el titular de la salida 22, que dice que el oficial "subió". También la salida 24, que junta el blue de La Nación con la brecha de El Cronista.

---

## 7. RIGI de YPF (911d6b30). Base: salida 27 (DeepSeek), con las versiones de YPF de la salida 26 (Llama)

**YPF y socios presentaron solicitud al RIGI por US$23.068 millones para dos áreas de Vaca Muerta**

Relato común:
- YPF, Shell Argentina, Pluspetrol y Gas y Petróleo del Neuquén presentaron una solicitud de adhesión al RIGI para desarrollar las áreas La Escalonada y Rincón la Ceniza, en Vaca Muerta, con una inversión prevista de US$23.068 millones entre 2026 y 2051. (cronista n2.f3-4, lanacion n3.f3-4, tn n5.f2-3)
- El proyecto abarca 463 kilómetros cuadrados en Neuquén y será desarrollado mediante una unión transitoria integrada por Shell Argentina (45%), YPF (25%), Pluspetrol (20%) y Gas y Petróleo del Neuquén (10%). (cronista n2.f9, lanacion n3.f8-9, tn n5.f4-7)
- Las compañías prevén perforar 1163 pozos y alcanzar una meseta de producción de petróleo de 110.000 barriles diarios entre 2030 y 2050, con exportaciones proyectadas por US$52.325 millones. (cronista n2.f10, lanacion n3.f10-11, tn n5.f9 y f11-12, iprofesional n4.f2)

Diferencias y versiones:
- **YPF:** la extracción de gas asociado llegaría a los 11,7 millones de metros cúbicos diarios a partir de 2030. (lanacion n3.f11, tn n5.f10, cronista n2.f11). Sale de la salida 26. Está en varios medios, pero es una proyección de la empresa, así que la dejé abajo como versión de YPF. También podría ir arriba.
- **El Cronista y TN:** se estima la generación de aproximadamente 4200 puestos de trabajo directos. (cronista n2.f2, tn n5.f13). Sale de la salida 25. Tiene dos medios, así que podría subir al relato común.
- **El Cronista y La Nación:** es la tercera iniciativa de YPF bajo el RIGI, y en conjunto las tres suman unos US$44.000 millones. (cronista n2.f5-6, lanacion n3.f2 y f6). **[redactada con palabras de las notas]**

---

## 8. Cabotaje (27817b2c). Base: salida 29 (Llama), con versiones de las salidas 30 y 32

**Diputados aprueban reforma de Marina Mercante y cabotaje**

Relato común:
- La Cámara de Diputados aprobó la reforma de la ley de Marina Mercante que impulsa el Gobierno nacional. (cronista n1.f3, lanacion n2.f3)
- La reforma habilita a los buques de bandera extranjera a competir con la flota nacional en el transporte marítimo y fluvial dentro del país. (lanacion n2.f4, perfil n5.f2, iprofesional n3.f1)
- La propuesta reunió 137 votos afirmativos, 102 rechazos y dos abstenciones. (cronista n1.f5, lanacion n2.f5, lanacion n6.f3)

Diferencias y versiones:
- **Los promotores del proyecto (según Ámbito):** sostienen que se abaratarían costos logísticos al habilitar la circulación de buques con banderas extranjeras. (ambito n4.f2). Sale de la salida 30.
- **Perfil:** "El Gobierno busca bajar costos logísticos". (perfil n5.f3). En la salida 29 figuraba como versión del Gobierno; la atribuí a Perfil porque es lo que narra Perfil.
- **Los gremios marítimos (según Perfil):** rechazan la reforma por su impacto en el empleo nacional. (perfil n5.f3). Sale de las salidas 29 y 32.
- **Ciara-CEC (según La Nación):** "Desde Ciara-CEC celebramos una ley que abre el cabotaje a buques de bandera argentina y extranjera, reduce costos operativos y da herramientas para que la flota nacional crezca". (lanacion n6.f8). Sale de la salida 30.
- **La Nación:** la iniciativa contempla beneficios impositivos para los operadores nacionales y una simplificación de los trámites aduaneros. (lanacion n6.f7). Sale de la salida 30.
- **El Cronista:** el proyecto es uno de los que idearon el ministro de Desregulación, Federico Sturzenegger, y Alejandro Cacace. (cronista n1.f7). **[redactada con palabras de las notas]**

Descartadas:
- Salida 30, versión atribuida a los gremios que incluía "El Gobierno busca bajar costos logísticos".
- Salida 32, oración sobre "los bloques que responden a los gobernadores", que solo trae El Cronista (cronista n1.f2). Se podría bajar atribuida a El Cronista.

---

## 9. Dólar del miércoles 23/12 (7c48c59d). Base: salida 34 (Gemma), con el titular de la salida 33 (DeepSeek)

**Dólar oficial cotiza estable a $1655 y el blue se ofrece a $1705 este miércoles 23 de diciembre**

Relato común:
- El dólar oficial opera este miércoles 23 de diciembre a $1605 para la compra y $1655 para la venta en las pantallas del Banco Nación. (cronista n2.f6, c5n n9.f2, tn n11.f2, clarin n10.f2)
- El dólar blue se ofrece a $1685 para la compra y $1705 para la venta en la jornada de este miércoles. (cronista n2.f3, tn n11.f3, clarin n10.f2)
- El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50. (cronista n2.f10, tn n11.f4)

Diferencias y versiones:
- **El Cronista:** la brecha entre el blue y el oficial es de 3,32% según una de sus notas, y de 3,02% según otra. (cronista n2.f9, cronista n3.f13). Sale de las salidas 33 y 35.
- **El Cronista:** el blue baja $5. (cronista n2.f3). Sale de la salida 35.
- **El Cronista:** el dólar mayorista se ubica en $1651,70 para la venta. (cronista n2.f11). Sale de la salida 35.
- **TN:** el dólar mayorista opera a $1628. (tn n11.f4 y f19). **[redactada con palabras de las notas]**
- **El Cronista:** el blue se ubica $25 por encima del valor con el que arrancó diciembre, y el oficial acumula una suba de $25 en lo que va de diciembre. (cronista n2.f4 y f7). Sale de la salida 36.

Nota: La Nación (lanacion n7.f2-5) habla de los valores de "ayer", el martes 22, así que no la usé para el miércoles.

---

## 10. Presupuesto 2027 (fd9c5ee4). Base: salida 40 (DeepSeek), con la proyección de inflación de la salida 37 (Gemma) y versiones de las salidas 37 y 39

**Diputados convirtió en ley el Presupuesto 2027 con 144 votos a favor y cambios en fondos universitarios**

Relato común:
- La Cámara de Diputados convirtió en ley este martes el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones. (tn n2.f2-3, tiempoar n3.f1-2, perfil n9.f3)
- El texto sancionado incluye un aumento en las partidas para las universidades nacionales, que totalizan 9,3 billones de pesos. (tiempoar n3.f3, tn n4.f3, lpo n5.f7)
- El Gobierno proyecta una inflación del 18% interanual para diciembre de 2027. (cronista n1.f7, tn n2.f7). Sale de la salida 37. Conserva la modalidad de proyección.

Diferencias y versiones:
- **Germán Martínez, presidente del bloque de Unión por la Patria:** el acuerdo en el Senado fue posible gracias al rechazo previo de Diputados a la propuesta original de financiamiento universitario. (tiempoar n3.f7, tn n4.f6). Sale de la salida 37.
- **Germán Martínez (según TN):** el proyecto no contempla "plata para las provincias, para las Pymes y comercios" y "tampoco especifica las partidas para el sistema de discapacidad". (tn n4.f7). Sale de la salida 39.
- **Myriam Bregman, Nicolás del Caño, Romina del Plá y Juan Carlos Giordano (según TN):** el aumento de los fondos universitarios fue el único ítem que votaron a favor, pero no lo hicieron esta vez porque en el Senado se redujo ese importe. (tn n4.f9). Sale de la salida 37.
- **FocusEconomics (según El Cronista):** un relevamiento entre más de 50 bancos y consultoras prevé una inflación de 22,4% para diciembre de 2027. (cronista n1.f13). Sale de la salida 37.
- **TN:** el Gobierno calcula que la economía va a crecer 4% en 2027. (tn n2.f7). Sale de las salidas 38 y 39.

Descartadas: salida 38, versiones atribuidas a Martínez ("El peronismo se abstuvo") y a Bregman ("El Frente de Izquierda votó en contra"). Las dos son narración de los medios.

---

## 11. Senadores libertarios (00f4950a). Base: salida 43 (DeepSeek), con versiones de la salida 42 (Llama)

**Senadores libertarios se reunieron en un bodegón tras la sesión fallida por el acuerdo comercial con EE.UU.**

Relato común:
- Los senadores de La Libertad Avanza se reunieron en el bodegón El Tropezón, a la vuelta del Congreso, después de que no alcanzara el quórum para tratar el acuerdo comercial con Estados Unidos. (lpo n1.f3-4, pagina12 n2.f2)
- En el encuentro hubo tragos y una guitarreada, y la jefa del bloque, Patricia Bullrich, no participó. (pagina12 n2.f2-3, lpo n1.f3 y f9, eldestape n3.f2)

Diferencias y versiones:
- **LPO:** hubo Negronis, Fernet, Aperol y caipirinhas. (lpo n1.f2 y f5). Sale de la salida 42.
- **Fuentes de Casa de Gobierno (según LPO):** "Jugó mal, a media máquina como viene haciendo". (lpo n1.f8). Sale de la salida 42.
- **Libertarios (según LPO):** "No existen los almuerzos gratis". (lpo n1.f9). Sale de la salida 42.
- **LPO:** el entrerriano Joaquín Benegas Lynch tocó unas zambas con la guitarra. (lpo n1.f6). **[redactada con palabras de las notas]**

Descartadas: las tres versiones de la salida 41, atribuidas a Benegas Lynch, a fuentes de Casa de Gobierno y a los senadores libertarios. Las tres son narración de los medios. También el titular de la salida 42, que dice "celebran".

---

## 12. El Niño (e1449a2f). Base: salida 46 (DeepSeek)

**El Niño más intenso en 76 años se acerca a su pico con anomalías de hasta nueve grados en el Pacífico**

Relato común:
- El fenómeno de El Niño más intenso desde 1950 se aproxima a su punto de máxima intensidad, con anomalías diarias de temperatura de hasta nueve grados en el Pacífico frente a Ecuador y Perú. (tiempoar n1.f3-4; perfil n2.f3 dice "un calentamiento marcado en el Pacífico")
- Los organismos meteorológicos internacionales advierten que las consecuencias del fenómeno continuarán durante buena parte de 2027, incluso después de que comience a debilitarse. (tiempoar n1.f2 y f4)

Diferencias y versiones:
- **Inti Bonomo, licenciado en Ciencias Ambientales (en La Nación):** "Ahora va a seguir creciendo y el pico va a ser en diciembre", aunque aclaró que es un pronóstico sujeto a cambios y que sus efectos se prolongarían durante los primeros meses de 2027. (lanacion n3.f1, f2 y f8). Sale de la salida 46.
- **Perfil:** "El Niño alcanzará su pico máximo en enero". (perfil n2.f1). Sale de la salida 46.
- **Tiempo Argentino (titular):** "El Niño más intenso de los últimos 76 años alcanza su pico". (tiempoar n1.f1). **[redactada con palabras de las notas]** La puse abajo porque contradice el "se aproxima" del cuerpo de la misma nota (tiempoar n1.f3).

Descartados: los titulares de las salidas 45 y 48, y la oración de la salida 48 que dice que "alcanzó su pico máximo en diciembre".

Duda: el segundo medio para el relato común es débil. Perfil solo aporta titulares breves.

---

## 13. Deuda de enero (ecabf4c2). Base: salida 49 (DeepSeek), con el titular de la salida 50 (Gemma)

**El Gobierno busca cubrir los vencimientos de deuda de enero con el swap de China y otros fondos**

Relato común:
- El Gobierno busca cubrir los vencimientos de deuda de enero, y para eso suma el swap con China y otros recursos. (perfil n1.f1-2, tn n2.f1-4, cronista n3.f2 y f4). El titular sale de la salida 50. La oración combina la salida 50 ("utiliza la activación del swap con China y otros recursos para afrontar los pagos de deuda de enero") con el verbo del titular.

Datos atribuidos a cada medio:
- **TN:** el Gobierno se encamina a cubrir el pago de la deuda de enero y ya reunió fondos por más del 80% del vencimiento con los bonistas. (tn n2.f1). Sale de la salida 49.
- **TN:** la estrategia combina fondos depositados en el Tesoro, ingresos por la privatización de AySA, un nuevo crédito de la CAF y la activación de una parte del swap con China. (tn n2.f4). Sale de la salida 49.
- **TN:** al 17 de diciembre el Tesoro tenía depósitos en dólares por US$1663 millones, según la consultora Outlier. (tn n2.f6). Sale de la salida 52.
- **El Cronista:** el Banco Central anunció la activación de US$1788 millones del swap con China para respaldar la estabilidad financiera y los pagos de enero. (cronista n3.f5). Sale de la salida 49.
- **TN:** el vencimiento con bonistas es de US$4400 millones. (tn n2.f5). Sale de la salida 49.
- **El Cronista:** el vencimiento con bonistas es de US$4500 millones. (cronista n3.f2 y f6). Sale de la salida 49.
- **Federico Furiase, secretario de Finanzas (según El Cronista):** el swap chino puede reemplazar el refinanciamiento de deuda local en dólares para asegurar la capacidad de pago. (cronista n3.f10). Sale de las salidas 50 y 51.

**¿Sirve el intento 49 como base?** Sí, es la mejor base de las cuatro. Atribuye a TN el dato del 80% y muestra las dos cifras del vencimiento atribuidas a cada medio, que es el formato pedido. Hay que corregir dos cosas:
- El titular del 49 dice "El Gobierno cubre más del 80%" como hecho, sin atribuirlo. Lo cambié por el de la salida 50.
- Las dos primeras oraciones del 49 están atribuidas a TN, pero tratan datos de un solo medio. Por eso las bajé a la sección de abajo en vez de dejarlas en el relato común.

Descartadas:
- Salida 50, "fuentes de tn": dice que el monto "se sitúa entre US$4400 y US$4500 millones". TN no dice eso; TN dice US$4400 millones.
- Salida 52, "Gobierno": "El objetivo es saldar los US$4400 millones" es narración de TN (tn n2.f5).

---

## 14. Bocacci (f12db42d). Base: salida 53 (Gemma)

**Murió Jorge Bocacci, presentador de Titanes en el Ring y referente del tango**

Relato común:
- Jorge Bocacci, histórico presentador de Titanes en el Ring y referente del tango, falleció a los 81 años. (clarin n1.f1-2, c5n n2.f1, perfil n3.f1-2, pagina12 n5.f1-3)
- El locutor se encontraba internado en la ciudad de Mar de Ajó debido a problemas de salud. (clarin n1.f3, perfil n3.f3)

Diferencias y versiones:
- **C5N:** su trayectoria abarca más de medio siglo. (c5n n2.f3). Sale de la salida 54.
- **Perfil:** estaba internado en el Hospital de Mar de Ajó. (perfil n3.f3). Sale de la salida 56.
- **Perfil:** llegó a la popularidad junto a Martín Karadagián. (perfil n4.f3). **[redactada con palabras de las notas]**

Descartadas: las versiones de la salida 54 atribuidas a C5N y a Perfil, que son narración de esos medios.

---

## 15. Maradona (797abecf). Base: salida 58 (Llama), con la oración de los seis condenados de la salida 57 (Mistral) y la unanimidad de la salida 60 (Gemma)

**Condenaron a seis acusados por la muerte de Diego Maradona; Luque recibió diez años de prisión**

Relato común:
- El Tribunal Oral en lo Criminal N° 7 de San Isidro condenó a los seis acusados por la muerte de Diego Maradona, entre ellos el neurocirujano Leopoldo Luque, quien recibió diez años de prisión. (tiempoar n1.f1 y f3, ambito n2.f3, tn n4.f1-2, pagina12 n5.f2, lanacion n6.f5). Sale de la salida 59; el titular también.
- La psiquiatra Agustina Cosachov fue condenada a 9 años de prisión. (tiempoar n1.f5, ambito n2.f1, tn n4.f1, pagina12 n5.f3)
- La coordinadora médica Nancy Forlini fue condenada a 8 años de prisión. (tiempoar n1.f5, pagina12 n5.f3)
- La sentencia fue dictada de forma unánime por los jueces Alberto Gaig, Alberto Ortolani y Pablo Rolón. (tiempoar n1.f4, lanacion n6.f2). Sale de la salida 60.

Diferencias y versiones:
- **Tiempo Argentino:** Luque recibió además diez años de inhabilitación para ejercer la medicina, y fue condenado por homicidio simple con dolo eventual. (tiempoar n1.f3). Sale de las salidas 57 y 60. Página 12 dice "homicidio con dolo eventual" para Luque, Cosachov y Forlini (pagina12 n5.f3).
- **Tiempo Argentino:** el psicólogo Carlos Díaz fue condenado a cuatro años de prisión y cinco de inhabilitación; el coordinador de enfermería Mariano Perroni, a tres años y cinco de inhabilitación; y el enfermero Carlos Almirón, a tres años de prisión. (tiempoar n1.f2 y f6). Sale de la salida 57.
- **Tiempo Argentino:** el tribunal rechazó los pedidos de detención inmediata de los condenados con penas mayores a tres años. (tiempoar n1.f7). Sale de la salida 59.
- **TN:** el enfermero figura como "Ricardo Almirón". (tn n4.f2). **[redactada con palabras de las notas]** Tiempo Argentino lo llama "Carlos Almirón".
- **Duración del juicio:** Tiempo Argentino dice "más de seis meses de debate oral" (tiempoar n1.f8) y Ámbito dice "más de 8 meses" (ambito n2.f2). **[redactada con palabras de las notas]**

Descartada: salida 58, "Familia de Maradona: la familia celebra las condenas". El epígrafe de TN dice que "la gente celebra" (tn n4.f2).

---

## 16. Eastwood (14c31d5b). Base: salida 63 (Gemma), combinada con oraciones de las salidas 61 (Llama) y 64 (Mistral)

**Murió el actor y director Clint Eastwood a los 96 años**

Relato común:
- El actor y director estadounidense Clint Eastwood falleció a los 96 años en California. (tn n2.f2, eldestape n4.f2, c5n n5.f2, perfil n6.f3)
- La muerte de Clint Eastwood fue confirmada por su familia. (c5n n1.f2, tn n2.f2). Sale de la salida 61.
- Falleció en Carmel, California. (tn n2.f2, cronista n10.f5, c5n n13.f2). Sale de las salidas 61 y 64, sin "casa" ni "rancho".
- La trayectoria de Eastwood en la industria cinematográfica se extendió por más de seis décadas. (tn n2.f3, cronista n10.f2, pagina12 n11.f2)
- Eastwood ganó cuatro premios Oscar a lo largo de su carrera. (c5n n5.f3, cronista n10.f9, pagina12 n11.f2, perfil n12.f3). Sale de la salida 64.

Diferencias y versiones:
- **Susie Arons, portavoz de la familia (según El Cronista):** falleció por causas naturales. (cronista n10.f4-5). Sale de las salidas 61 y 63. Perfil también dice "por causas naturales" (perfil n12.f2), así que podría subir al relato común.
- **C5N:** la familia sugirió canalizar las muestras de afecto hacia organizaciones benéficas y confirmó que el funeral será privado. (c5n n7.f2). Sale de la salida 64. La atribuí a C5N y no a la familia, porque C5N lo narra sin cita textual.
- **Casa o rancho:** TN y C5N dicen "su casa de Carmel" (tn n2.f2, c5n n13.f2); El Cronista y Perfil dicen "su rancho" (cronista n10.f5, perfil n6.f3). **[redactada con palabras de las notas]**
- **Duración de la carrera:** C5N y Perfil dicen "siete décadas" (c5n n5.f2, perfil n12.f3), frente a las "seis décadas" de TN, El Cronista y Página 12. **[redactada con palabras de las notas]**

Descartada: salida 62, versión atribuida a "La familia" que dice que falleció en su rancho por causas naturales. TN dice que la familia confirmó la muerte al New York Times, pero no dice que haya hablado del rancho ni de las causas.

---

## Qué queda flojo

1. **La selección de abajo la hice yo a mano.** Las salidas no traen las diferencias entre medios de forma ordenada. Muchas versiones atribuidas a medios son narración, y varias atribuciones a personas son falsas (2, 3, 6, 7, 9, 10, 38, 41, 58). Para armar las 16 tuve que revisar las notas una por una. Un sistema automático tendría que detectar la atribución falsa, y eso es justamente lo que los filtros anteriores no lograban bien.
2. **Agregué datos de las notas que ninguna salida traía**, marcados como tales: el vicegobernador Solís, la marca AySA, Maxit, la opinión de La Nación sobre la inversión, los mayoristas distintos, los 44.000 millones del plan de YPF, Sturzenegger, Benegas Lynch, Karadagián, el nombre del enfermero Almirón, la duración del juicio de Maradona, y casa contra rancho y seis contra siete décadas en Eastwood. Si el producto solo reutiliza lo que escribieron los modelos, esas diferencias no aparecerían.
3. **El Niño:** el relato común depende casi entero de Tiempo Argentino. Además, el titular de Tiempo Argentino dice "alcanza su pico" y su cuerpo dice "se aproxima". Las versiones sobre el mes quedan bien atribuidas (Bonomo en La Nación dice diciembre, Perfil dice enero), pero el hecho sigue siendo flojo.
4. **Deuda de enero:** el relato común queda en una sola oración genérica. Lo informativo (el 80%, los montos, el swap por US$1788 millones) está abajo, atribuido a un medio. Es correcto, pero arriba queda poco.
5. **Datos de un solo medio que no son diferencias reales:** muchas líneas de abajo son detalles que solo publicó un medio, no desacuerdos (las bebidas en LPO, las penas menores según Tiempo Argentino, el funeral según C5N). Si se ponen todas, la sección de abajo se llena de detalles menores. Habría que limitar cuántas se muestran o elegir las relevantes.
6. **Casos límite de atribución:** cuando un medio cuenta la postura de alguien sin citarlo (Perfil sobre el Gobierno y el cabotaje, C5N sobre la familia de Eastwood, TN sobre el portavoz del Comando Sur), atribuí al medio. Es defendible, pero otro criterio podría atribuirlo a la persona.
7. **Las notas del archivo están cortadas** en varios casos (tn, lpo y tiempoar en Insfrán; tn en AySA; cronista en deuda). Puede haber respaldo o contradicciones en la parte que falta.

## ¿Alcanza este formato para el producto?

Para mostrar, sí. Con las salidas que ya existen se puede armar, en los 16 hechos, un relato común fiel arriba y abajo las diferencias y declaraciones atribuidas a quien corresponde. Los dos casos que antes quedaban mal, la deuda de enero y El Niño, ahora quedan bien: las cifras distintas y los meses distintos aparecen como versiones atribuidas, y nada disputado queda como hecho.

Para producirlo solo, todavía no. El armado dependió de mi revisión manual contra las notas: elegir qué salida usar, sacar atribuciones falsas, bajar datos de un solo medio y sumar diferencias que los modelos no escribieron. No hay todavía un paso automático verificado que haga eso. Lo que falta probar es si un modelo, con un prompt simple de "resumen común más diferencias atribuidas" y las notas completas, produce esta estructura sin atribuciones falsas. Eso requiere llamadas nuevas, que no hice.
