# Revisión de contenido de las 64 síntesis del piloto de Noema

Revisión hecha el 23/12/2026 sobre `lectura-simple.txt`. Juzgué cada salida por lo que dice el texto, sin mirar qué fragmentos citó el modelo. No hubo llamadas a modelos, no toqué el repo y no publiqué nada.

## Reglas que apliqué

- Una oración está respaldada si su contenido está en las notas y lo sostienen al menos dos medios distintos. Dos notas del mismo medio cuentan como un solo medio (por ejemplo, las dos notas de El Cronista sobre el dólar, las tres de Tiempo Argentino sobre Maradona o las seis de C5N sobre Eastwood).
- Vale combinar fragmentos de una misma nota, incluido su titular. Valen la equivalencia de sentido y el redondeo razonable.
- Hay que conservar la modalidad: un pronóstico o algo disputado no puede quedar como hecho.
- Una versión tiene que ser de la persona o fuente a la que se la atribuye. Si una versión atribuye a alguien (una persona, una fuente o un medio) la narración del periodista, la consideré no respaldada.
- El titular está bien si resume las oraciones respaldadas y no agrega nada que las notas no sostengan con dos medios.
- Error grave: cambia sujeto, acción, fecha, monto, alcance, atribución o polaridad; presenta como certeza una opinión, una proyección o un dato disputado; o inventa un hecho. Un dato que está en las notas pero en un solo medio no lo conté como grave: es una oración no respaldada que se puede sacar. Marco esto porque cambia el conteo (ver más abajo).

## Conteos sobre las 64

| Modelo | Fiel | Fiel salvo titular | Recuperable | No sirve | Con error grave de contenido |
|---|---|---|---|---|---|
| DeepSeek V4.1 Flash | 6 | 0 | 9 | 1 | 1 |
| Gemma 4 26B | 3 | 0 | 13 | 0 | 2 |
| Llama 3.3 70B | 4 | 0 | 11 | 1 | 4 |
| Mistral Small 3.1 | 1 | 0 | 14 | 1 | 6 |
| **Total** | **14** | **0** | **47** | **3** | **13** |

Clasificación de cada salida:

| Hecho | Salidas (intento: clase) |
|---|---|
| Insfrán (6692d760) | 1 DeepSeek: fiel · 2 Gemma: recuperable · 3 Mistral: recuperable · 4 Llama: fiel |
| AySA privatización (2754aecc) | 5 Gemma: recuperable · 6 Mistral: recuperable · 7 Llama: recuperable · 8 DeepSeek: recuperable |
| AySA CAPSA (aafb829e) | 9 Mistral: recuperable · 10 Llama: recuperable · 11 DeepSeek: fiel · 12 Gemma: recuperable |
| EE.UU. y Cuba (f48edad7) | 13 Llama: recuperable · 14 DeepSeek: recuperable · 15 Gemma: recuperable · 16 Mistral: recuperable |
| Bono ANSES (c26acb22) | 17 DeepSeek: recuperable · 18 Gemma: recuperable · 19 Mistral: recuperable · 20 Llama: recuperable |
| Dólar 22/12 (dcf173e8) | 21 Gemma: recuperable · 22 Mistral: recuperable · 23 Llama: recuperable · 24 DeepSeek: recuperable |
| RIGI YPF (911d6b30) | 25 Mistral: fiel · 26 Llama: fiel · 27 DeepSeek: fiel · 28 Gemma: fiel |
| Cabotaje (27817b2c) | 29 Llama: recuperable · 30 DeepSeek: recuperable · 31 Gemma: recuperable · 32 Mistral: recuperable |
| Dólar 23/12 (7c48c59d) | 33 DeepSeek: recuperable · 34 Gemma: fiel · 35 Mistral: recuperable · 36 Llama: recuperable |
| Presupuesto 2027 (fd9c5ee4) | 37 Gemma: recuperable · 38 Mistral: recuperable · 39 Llama: recuperable · 40 DeepSeek: fiel |
| Senadores libertarios (00f4950a) | 41 Mistral: recuperable · 42 Llama: recuperable · 43 DeepSeek: fiel · 44 Gemma: recuperable |
| El Niño (e1449a2f) | 45 Llama: recuperable · 46 DeepSeek: recuperable · 47 Gemma: recuperable · 48 Mistral: recuperable |
| Deuda de enero (ecabf4c2) | 49 DeepSeek: no sirve · 50 Gemma: recuperable · 51 Mistral: no sirve · 52 Llama: no sirve |
| Bocacci (f12db42d) | 53 Gemma: fiel · 54 Mistral: recuperable · 55 Llama: fiel · 56 DeepSeek: fiel |
| Maradona (797abecf) | 57 Mistral: recuperable · 58 Llama: recuperable · 59 DeepSeek: recuperable · 60 Gemma: recuperable |
| Eastwood (14c31d5b) | 61 Llama: fiel · 62 DeepSeek: recuperable · 63 Gemma: fiel · 64 Mistral: recuperable |

Ninguna quedó en "fiel salvo titular". En las que el titular tenía un problema (22, 24, 32, 35, 41, 45, 48), el cuerpo también tenía algo para sacar, así que quedaron como recuperables.

### Las 13 con error grave de contenido

- **2 Gemma (Insfrán):** le atribuye a "Allegados al oficialismo provincial" algo que es narración de Tiempo Argentino sobre la cláusula.
- **3 Mistral (Insfrán):** pone como versión de Insfrán una frase que es la noticia misma ("La Corte Suprema declaró inconstitucional la cláusula...").
- **6 Mistral (AySA):** atribuye a "Fuentes de la compañía" una frase que narra TN.
- **7 Llama (AySA):** atribuye al Ministerio de Economía una narración de TN, y a "Empresarios" el titular de Clarín.
- **9 Mistral (AySA CAPSA):** atribuye a NA una frase de La Nación.
- **10 Llama (AySA CAPSA):** atribuye a "Fuente de la empresa" una opinión de La Nación ("El anuncio suena a gesto...").
- **22 Mistral (dólar 22/12):** el titular dice que el oficial "subió", pero las notas dicen que estuvo "estable". Además da la brecha de 3,32%, que solo trae El Cronista.
- **24 DeepSeek (dólar 22/12):** junta el blue de La Nación ($1705) con la brecha de 3,32% de El Cronista, que sale de otro valor del blue ($1710).
- **41 Mistral (senadores):** atribuye a Benegas Lynch, a fuentes de Casa de Gobierno y a los senadores cosas que narran los medios.
- **42 Llama (senadores):** el titular dice "celebran", pero Página 12 habla de "ahogar las penas". Además, las versiones tienen una sola fuente.
- **45 Llama (El Niño):** presenta como hecho que El Niño "alcanza su pico", cuando Tiempo Argentino dice que "se aproxima". También pone "se prolongará durante 2027" como certeza, sin el "advierten".
- **48 Mistral (El Niño):** dice que "alcanzó su pico máximo en diciembre" como hecho, pero eso es el pronóstico de un experto y Perfil habla de enero.
- **54 Mistral (Bocacci):** presenta como versiones de C5N y Perfil lo que narran esos medios. Es un caso leve, porque no cambia el contenido.

Si también se contaran como graves los datos que salen de un solo medio o están disputados entre medios, se sumarían 18, 20, 33, 35, 36, 47, 49, 50, 51 y 52, y el total sería 23. Son casos de la brecha del dólar (3,32% contra 3,02%), del monto del vencimiento (US$4400 contra US$4500) y del pico de El Niño.

### Qué tipo de problema aparece

De las 47 recuperables, la mayoría lo son por una de estas razones:
- Una versión atribuida a un medio ("VERSION (TN)", "VERSION (Cronista)", "VERSION (ámbito)") que repite lo que narra ese medio. Pasa en 8, 17, 19, 21, 23, 33 y 35.
- Una versión o un detalle que aparece en un solo medio: Trump y Díaz-Canel en Cuba (solo TN), las cifras del aumento de enero en el bono, las declaraciones de las fuentes en zambas, las penas menores en Maradona, el funeral de Eastwood.
- Una atribución equivocada.

Casi nunca falla el resumen en sí. Los cuerpos de los hechos suelen estar bien.

## Candidatas por hecho

En cada oración indico el medio y el fragmento que la respalda, con el formato medio nN.fF (nota N, fragmento F).

### 1. Insfrán (6692d760), del intento 1 (DeepSeek), sin cambios
**Corte Suprema declara inconstitucional cláusula que habilitaba noveno mandato de Insfrán en Formosa**
- La Corte Suprema de Justicia declaró por unanimidad la inconstitucionalidad de la cláusula transitoria cuarta de la Constitución de Formosa, incorporada en la reforma de 2025, que habilitaba a Gildo Insfrán a postularse para un noveno mandato consecutivo en las elecciones de 2027.
  - Unanimidad: lpo n2.f6, tiempoar n3.f3. Cláusula cuarta y reforma de 2025: tn n1.f5, tiempoar n3.f6-7. Noveno mandato en 2027: tn n1.f2, lanacion n12.f2.
- El fallo, adoptado por los jueces Horacio Rosatti, Carlos Rosenkrantz y Ricardo Lorenzetti, consideró que la cláusula vulnera el principio republicano de gobierno consagrado en la Constitución Nacional.
  - Jueces: tiempoar n3.f2, na n9.f5. Principio republicano: lpo n2.f6, na n9.f5.
- Insfrán cuestionó la decisión y afirmó que condiciona el escenario electoral de 2027 con discutibles argumentos de naturaleza política que sientan un peligroso precedente para el federalismo argentino.
  - tn n8.f4-5, na n9.f6-7, lanacion n12.f7-8.

### 2. AySA privatización (2754aecc), del intento 5 (Gemma). Saqué las dos versiones, porque Caputo solo aparece en TN y el Ministerio de Economía solo en C5N.
**El Gobierno concretó la privatización de AySA por US$340 millones**
- El Gobierno nacional concretó la venta del 90% de las acciones de Agua y Saneamientos Argentinos (AySA) al sector privado.
  - tn n1.f2, clarin n2.f2, ambito n5.f2.
- La operación generará ingresos por US$340 millones que se destinarán a cubrir vencimientos de deuda.
  - tn n1.f1 ("recibirá US$340 millones para cubrir vencimientos de deuda"), ambito n5.f3 ("Los fondos se destinarán a afrontar vencimientos de deuda en enero").

### 3. AySA CAPSA (aafb829e), del intento 11 (DeepSeek), sin cambios
**AySA pasó a manos privadas: CAPSA asumió la concesión por 30 años con compromiso de inversión de US$2.000 millones**
- Compañía Aguas del Plata SA (CAPSA), consorcio integrado por Rowing y Transclor, asumió la conducción de AySA tras pagar US$340,2 millones por el 90% de las acciones, mientras el 10% restante quedó en manos de los trabajadores.
  - lanacion n2.f4 y f8, pagina12 n4.f3; el 10%: lanacion n2.f5, na n3.f6.
- La concesión se firmó por 30 años con opción a otros 10, y el nuevo operador se comprometió a invertir US$2.000 millones en el período 2027-2031.
  - cronista n1.f3-4, lanacion n2.f9.
- Emilio Basavilbaso será el presidente de la empresa y Maximiliano Kassai el CEO.
  - cronista n1.f6, lanacion n2.f11 y f15, na n3.f2.

### 4. EE.UU. y Cuba (f48edad7), del intento 13 (Llama). Saqué las versiones de Díaz-Canel y Trump, que solo trae TN.
**Estados Unidos realiza ejercicios militares cerca de Cuba**
- Estados Unidos anunció ejercicios militares cerca de Cuba en pleno aumento de la tensión bilateral
  - clarin n1.f1, pagina12 n4.f1.
- El Comando Sur confirmó que desarrolla una serie de entrenamientos marítimos y anfibios en aguas del Caribe
  - clarin n1.f2, tn n2.f3.
- Las maniobras se llevan a cabo en las inmediaciones de la base naval estadounidense de la bahía de Guantánamo
  - clarin n1.f3, tn n2.f3, pagina12 n4.f2.

### 5. Bono ANSES (c26acb22), del intento 17 (DeepSeek). Saqué las tres versiones, que son narración de cada medio y traen cifras distintas entre TN y La Nación.
**Gobierno confirmó bono de hasta $70.000 para jubilados y pensionados en enero de 2027**
- El Gobierno confirmó el pago de un bono extraordinario previsional de hasta $70.000 para jubilados, pensionados y titulares de prestaciones no contributivas que cobran a través de la ANSES, que se abonará en enero de 2027.
  - na n2.f3, tn n3.f2.
- El bono también alcanza a beneficiarios de la PUAM y a titulares de pensiones no contributivas por vejez, invalidez, madres de siete hijos o más y demás pensiones no contributivas y graciables.
  - na n2.f5, cronista n5.f8-9, tn n3.f4.
- Cobrarán los $70.000 íntegros los titulares que, al sumar todos sus haberes previsionales vigentes, perciban un ingreso igual o inferior al haber mínimo garantizado, mientras que quienes superen ese ingreso accederán a una suma menor.
  - na n2.f6, c5n n4.f3 ("El haber completo será para quienes perciban hasta la mínima y habrá un esquema proporcional para quienes superen ese ingreso").

### 6. Dólar del 22/12 (dcf173e8), del intento 21 (Gemma). Saqué las dos versiones sobre el blue, porque cada una sale de un solo medio y los medios no coinciden.
**El dólar oficial cotiza a $1605 para la compra y $1655 para la venta este martes 22 de diciembre**
- El dólar oficial se ubicó en $1605 para la compra y $1655 para la venta en la jornada de este martes 22 de diciembre.
  - cronista n1.f3, lanacion n3.f3.
- El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50.
  - cronista n1.f9, lanacion n3.f6.

### 7. RIGI de YPF (911d6b30), del intento 27 (DeepSeek), sin cambios
**YPF y socios presentaron solicitud al RIGI por US$23.068 millones para dos áreas de Vaca Muerta**
- YPF, Shell Argentina, Pluspetrol y Gas y Petróleo del Neuquén presentaron una solicitud de adhesión al RIGI para desarrollar las áreas La Escalonada y Rincón la Ceniza, en Vaca Muerta, con una inversión prevista de US$23.068 millones entre 2026 y 2051.
  - cronista n2.f3-4, lanacion n3.f3-4, tn n5.f2-3.
- El proyecto abarca 463 kilómetros cuadrados en Neuquén y será desarrollado mediante una unión transitoria integrada por Shell Argentina (45%), YPF (25%), Pluspetrol (20%) y Gas y Petróleo del Neuquén (10%).
  - cronista n2.f9, lanacion n3.f8-9, tn n5.f4-7.
- Las compañías prevén perforar 1163 pozos y alcanzar una meseta de producción de petróleo de 110.000 barriles diarios entre 2030 y 2050, con exportaciones proyectadas por US$52.325 millones.
  - cronista n2.f10, lanacion n3.f10-11, tn n5.f9 y f11-12, iprofesional n4.f2. La modalidad de proyección se mantiene con "prevén" y "proyectadas".

### 8. Cabotaje (27817b2c), del intento 29 (Llama). Saqué las versiones del Gobierno y de los gremios, que solo trae Perfil.
**Diputados aprueban reforma de Marina Mercante y cabotaje**
- La Cámara de Diputados aprobó la reforma de la ley de Marina Mercante que impulsa el Gobierno nacional
  - cronista n1.f3, lanacion n2.f3.
- La reforma habilita a los buques de bandera extranjera a competir con la flota nacional en el transporte marítimo y fluvial dentro del país
  - lanacion n2.f4, perfil n5.f2, iprofesional n3.f1.
- La propuesta reunió 137 votos afirmativos, 102 rechazos y dos abstenciones
  - cronista n1.f5, lanacion n2.f5, lanacion n6.f3.

### 9. Dólar del 23/12 (7c48c59d), del intento 34 (Gemma), sin cambios
**El dólar oficial cotiza a $1605 para la compra y $1655 para la venta este miércoles 23 de diciembre**
- El dólar oficial opera este miércoles 23 de diciembre a $1605 para la compra y $1655 para la venta en las pantallas del Banco Nación.
  - cronista n2.f6, c5n n9.f2, tn n11.f2, clarin n10.f2.
- El dólar blue se ofrece a $1685 para la compra y $1705 para la venta en la jornada de este miércoles.
  - cronista n2.f3, tn n11.f3, clarin n10.f2.
- El dólar tarjeta para servicios digitales y turismo se mantiene en $2151,50.
  - cronista n2.f10, tn n11.f4.

### 10. Presupuesto 2027 (fd9c5ee4), del intento 40 (DeepSeek), sin cambios
**Diputados convirtió en ley el Presupuesto 2027 con 144 votos a favor y cambios en fondos universitarios**
- La Cámara de Diputados convirtió en ley este martes el Presupuesto 2027 con 144 votos a favor, 6 en contra y 85 abstenciones.
  - tn n2.f2-3, tiempoar n3.f1-2, perfil n9.f3.
- El texto sancionado incluye un aumento en las partidas para las universidades nacionales, que totalizan 9,3 billones de pesos.
  - tiempoar n3.f3, tn n4.f3, lpo n5.f7.

### 11. Senadores libertarios (00f4950a), del intento 43 (DeepSeek), sin cambios
**Senadores libertarios se reunieron en un bodegón tras la sesión fallida por el acuerdo comercial con EE.UU.**
- Los senadores de La Libertad Avanza se reunieron en el bodegón El Tropezón, a la vuelta del Congreso, después de que no alcanzara el quórum para tratar el acuerdo comercial con Estados Unidos.
  - lpo n1.f3-4, pagina12 n2.f2.
- En el encuentro hubo tragos y una guitarreada, y la jefa del bloque, Patricia Bullrich, no participó.
  - pagina12 n2.f2-3, lpo n1.f3 y f9, eldestape n3.f2.

### 12. El Niño (e1449a2f), del intento 47 (Gemma). Saqué la versión de Bonomo, que solo trae La Nación. También se podía usar el 46, que es más completo.
**El fenómeno de El Niño registra un calentamiento intenso en el Pacífico y se aproxima a su pico máximo**
- Las temperaturas del Pacífico ecuatorial frente a las costas de Ecuador y Perú registraron anomalías de hasta nueve grados respecto a los valores habituales.
  - tiempoar n1.f2 y f4. El segundo medio es dudoso: perfil n2.f3 solo dice "un calentamiento marcado en el Pacífico".
- El fenómeno de El Niño se aproxima a su punto de máxima intensidad y sus efectos podrían prolongarse durante parte de 2027.
  - tiempoar n1.f3-4. El segundo medio también es dudoso: perfil n2.f1 dice que "alcanzará su pico máximo en enero", y lanacion n3.f8 trae el pronóstico de Bonomo, "el pico va a ser en diciembre".
- Alternativa del intento 46 (DeepSeek), sin versiones: "El fenómeno de El Niño más intenso desde 1950 se aproxima a su punto de máxima intensidad, con anomalías diarias de temperatura de hasta nueve grados en el Pacífico frente a Ecuador y Perú." / "Los organismos meteorológicos internacionales advierten que las consecuencias del fenómeno continuarán durante buena parte de 2027, incluso después de que comience a debilitarse." Tiene la misma duda sobre el segundo medio.

### 13. Deuda de enero (ecabf4c2), del intento 50 (Gemma). Saqué la oración del 80% (solo TN) y las tres versiones: las del monto están disputadas entre TN y El Cronista, y Furiase solo aparece en El Cronista.
**El Gobierno busca cubrir los vencimientos de deuda de enero con el swap de China y otros fondos**
- El Gobierno utiliza la activación del swap con China y otros recursos para afrontar los pagos de deuda de enero.
  - perfil n1.f2 ("Economía apela al acuerdo de monedas con Beijing para liberar divisas líquidas"), cronista n3.f4 ("El ingreso de los fondos del Swap con China y la liquidez aportada por un organismo de crédito se sumaron como fuentes de financiamiento para el primer vencimiento del año"), tn n2.f3-4.

Es la candidata más floja: queda una sola oración. Los intentos 49, 51 y 52 no sirven, porque todo su contenido (el 80%, los US$1663 millones, los US$1788 millones, los montos del vencimiento) sale de un solo medio o está disputado.

### 14. Bocacci (f12db42d), del intento 53 (Gemma), sin cambios
**Murió Jorge Bocacci, presentador de Titanes en el Ring y referente del tango**
- Jorge Bocacci, histórico presentador de Titanes en el Ring y referente del tango, falleció a los 81 años.
  - clarin n1.f1-2, c5n n2.f1, perfil n3.f1-2, pagina12 n5.f1-3.
- El locutor se encontraba internado en la ciudad de Mar de Ajó debido a problemas de salud.
  - clarin n1.f3, perfil n3.f3.

### 15. Maradona (797abecf), del intento 58 (Llama). Saqué la versión de la familia, que es falsa (TN dice que "la gente celebra"), y la del rechazo a la detención inmediata, que solo trae Tiempo Argentino.
**Condenan a Leopoldo Luque a 10 años de prisión por la muerte de Diego Maradona**
- Leopoldo Luque fue condenado a 10 años de prisión por la muerte de Diego Maradona
  - tiempoar n1.f3, ambito n2.f1, tn n4.f1, lanacion n6.f5.
- La psiquiatra Agustina Cosachov fue condenada a 9 años de prisión
  - tiempoar n1.f5, ambito n2.f1, tn n4.f1, pagina12 n5.f3.
- La coordinadora médica Nancy Forlini fue condenada a 8 años de prisión
  - tiempoar n1.f5, pagina12 n5.f3.

### 16. Eastwood (14c31d5b), del intento 63 (Gemma). Saqué la versión de Susie Arons: las causas naturales están en dos medios, pero el nombre de la vocera solo en El Cronista.
**Murió el actor y director Clint Eastwood a los 96 años**
- El actor y director estadounidense Clint Eastwood falleció a los 96 años en su residencia de California.
  - tn n2.f2, eldestape n4.f2, perfil n6.f3, c5n n5.f2.
- La trayectoria de Eastwood en la industria cinematográfica se extendió por más de seis décadas.
  - tn n2.f3, cronista n10.f2, pagina12 n11.f2.

Los 16 hechos tienen una candidata aceptable. La más débil es la de la deuda de enero.

## Casos donde dudé

1. **Versiones atribuidas a medios.** Cuando la salida pone "VERSION (TN)" o "VERSION (Cronista)", lo tomé como narración del medio presentada como declaración, y la saqué. Si se aceptaran como "lo que dice ese medio", varias recuperables pasarían a fieles, pero solo cuando el contenido está en dos medios.
2. **Un solo medio contra error grave.** No conté como grave un dato que está en las notas pero en un solo medio (las brechas del dólar, los US$4400 millones, las penas de Díaz y Perroni). Sí conté como grave presentar un pronóstico como hecho (45, 48) y mezclar cifras de medios distintos (24).
3. **El Niño.** Casi todo el contenido viene de Tiempo Argentino. Perfil solo trae titulares breves, y el de La Nación es la entrevista a Bonomo. Si se exige un segundo medio con el dato concreto ("nueve grados", "se aproxima"), este hecho no tiene candidata firme. Con una lectura amplia, los titulares de Perfil alcanzan.
4. **Deuda de enero.** La candidata queda en una oración. Además, "busca cubrir" es una interpretación, aunque los titulares de TN ("se encamina a cubrir") y El Cronista ("¿está cubierto?") la sostienen.
5. **Intento 26 (RIGI).** Pone como hechos "prevé la generación de exportaciones" y las proyecciones de producción. Mantienen la modalidad, así que lo dejé como fiel.
6. **Intento 56 (Bocacci).** Dice "Hospital de Mar de Ajó", que solo trae Perfil, mientras Clarín dice "ciudad de Mar de Ajó". Lo dejé como fiel porque el lugar coincide, pero es discutible.
7. **Intento 1 (Insfrán).** "Declaró por unanimidad": TN lo dice en un fragmento cortado sobre el fallo de 2024 (n1.f8). Igual lo sostienen LPO y Tiempo Argentino sobre este fallo.
8. **Intento 42 (zambas).** "Celebran" contra "ahogar las penas": lo conté como cambio de sentido en el titular.
