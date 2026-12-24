import json
criterios={
'70b-aafb829e-0':'Excesivo. Relato neutral. Reproduce el nombre del plan y una obligación cuantificada en palabras de Caputo, identificado en A1. Los dos mil millones, el plazo y la participación obrera tienen respaldo. El precio redondeado concuerda con los 340,2 de La Nación.',
'70b-aafb829e-1':'Revisar. El listado contractual y la declaración atribuida son factuales. H2 combina el precio y la participación obrera, que El Cronista no explicita. Separar y citar NA para el 10 %. Falta sustento doble para toda la oración.',
'70b-6692d760-2':'Revisar. El fallo está bien sintetizado en el titular. La coincidencia A1 es parte de la declaración del gobernador, que se atribuye a TN. A3 y A5 reproducen redacción ajena, H1 especifica cuarta aunque LPO no la numera. Diez versiones redundantes. Mantener el núcleo y rehacer las atribuciones.',
'70b-f48edad7-0':'Copia. El topónimo de H1 es inocuo. A1 reproduce íntegra una interpretación de TN sobre la presión para abandonar el poder. Está atribuida pero requiere comillas o paráfrasis explícita.',
'70b-f48edad7-1':'Copia. Cambia el comienzo de H1 y conserva las mismas 28 palabras interpretativas de TN en A1.',
'70b-c26acb22-0':'Revisar. El titular preserva «hasta». Las categorías previsionales se pueden repetir, pero H6 y H9 calcan la enumeración, se duplican y terminan en palabras cortadas. No publicable.',
'70b-911d6b30-0':'Copia. H3 es una magnitud geográfica. A1 conserva casi toda la redacción de El Cronista. Además convierte la meseta estimada de producción en certeza.',
'70b-911d6b30-1':'Copia. A1 mantiene 18 palabras, se afirma que generará exportaciones aunque el texto de Perfil habla de una estimación.',
'70b-27817b2c-0':'Excesivo. Votos y apertura corroborados. Ciara-CEC es la voz identificada de la evaluación sobre costos. Es fiel como afirmación atribuida. Mostrar como cita el tramo literal, sin trasladarlo al hecho común.',
'70b-00f4950a-0':'Excesivo. El encuentro, el lugar y la ausencia de Bullrich tienen respaldo en las dos notas. A1 explicita LPO para el fastidio de la Casa de Gobierno. Es una formulación factual atribuida. Mejor precisar «fuentes de la Casa de Gobierno».',
'70b-e1449a2f-0':'Copia. Dos enunciados enteros, ningún hecho común, coma inicial y enero en el titular pese al desacuerdo con diciembre.',
'70b-e70d1afd-0':'Revisar. Fórmula meteorológica corriente. Incluye el pesebre sin pertinencia y atribuye a dos notas la intervención de Angeli aunque no consta en ambas.',
'70b-45bf11b5-0':'Copia. Tres afirmaciones enteras trasladadas, ninguna coincidencia redactada y título con coma inicial.',
'70b-49ff4885-0':'Revisar. Los rangos son fórmulas factuales. H2 cita a NA como sostén de la noche del martes aunque habla de la madrugada del miércoles. Separar franjas.',
'70b-7bb6ce1c-0':'Copia. Transcribe toda la explicación. Ámbito respalda el aumento pero el extracto no precisa los 179.487 millones que se le imputan.',
'70b-d0376fea-0':'Copia. A1 traslada la oración de TN. Debe limitarse desde el título a las causas tratadas, porque el enunciado general puede inducir a error.',
'mistral-aafb829e-0':'Revisar. El giro del plan es atribuible. La cifra exacta de 340,2 no consta con esa precisión en El Cronista. «Remató» requiere marcar la voz de Página/12.',
'mistral-2754aecc-0':'Revisar. Nombre institucional legítimo. El consorcio termina en «Transcl» y Clarín no enumera las mismas firmas.',
'mistral-f48edad7-0':'Copia. Traslada la frase sobre Trump. Atribuye a Télam dos versiones con enlace de TN sin justificar la agencia.',
'mistral-c26acb22-0':'Revisar. Fórmulas previsionales y nombres propios. El objetivo de mantener poder adquisitivo y la nómina de firmantes exigen comprobar los dos enlaces completos.',
'mistral-911d6b30-0':'Copia. La denominación del régimen es legítima. Reproduce la lista de obras de TN y vuelve segura la previsión de exportaciones.',
'mistral-27817b2c-0':'Copia. Núcleo y votación sólidos, pero dos versiones reproducidas literalmente como prosa sin delimitar citas. Conservar hechos.',
'mistral-fd9c5ee4-0':'Revisar. Nombre de partida poco distintivo. La larga serie de proyecciones requiere validar cada importe y el alcance de «ajustes» antes de publicar.',
'mistral-e1449a2f-0':'Revisar. Terminología geográfica aceptable. Afirma un pico ya ocurrido en diciembre citando a Perfil que anuncia enero.',
'mistral-797abecf-0':'Revisar. El cargo profesional es descriptivo. Ámbito no detalla las inhabilitaciones imputadas a esa fuente.',
'mistral-14c31d5b-0':'Copia. Una metáfora editorial sobre Hollywood ocupa casi toda la versión. Reformular o marcar la cita.'}
with open('coincidencias.md','w') as out:
 print('# Revisión de coincidencias\n\nCada fila corresponde a un tramo máximo común del campo y el extracto. Se muestran sus primeras 12 palabras normalizadas, sin listar las ventanas desplazadas del mismo tramo. H indica hecho, A afirmación y F fuente, con numeración desde 1. Los números finales de archivo son 0 para la primera salida, 1 para corrección por copia y 2 para corrección genérica.\n',file=out)
 for f in sorted(json.load(open('evaluacion.json')),key=lambda f:f['archivo']):
  if not f['coincidencias']:continue
  nombre=f['archivo'][:-5]
  print('## ['+nombre+']('+f['archivo']+')\n\n'+criterios[nombre]+'\n\n|Campo|Medio|Palabras iguales / campo|Ventana de 12|\n|---|---|---|---|',file=out)
  for campo,medio,n,t,l in f['coincidencias']:print(f'|{campo}|{medio}|{n}/{l}|{t}|',file=out)
  print(file=out)
