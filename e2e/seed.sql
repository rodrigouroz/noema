-- Deterministic E2E fixtures for Noema (28 visible cards across 4 days + 2 evergreen cards + 1 zero-facts opinion card).
-- All source_url values use https://example.org/...

INSERT INTO sources(id, name, domain, feed_urls_json, poll_interval_minutes, paywall_excerpt_only, enabled) VALUES
  ('clarin',    'Clarín',     'example.org', '[]', 60, 1, 0),
  ('lanacion',  'La Nación',  'example.org', '[]', 60, 1, 0),
  ('infobae',   'Infobae',    'example.org', '[]', 60, 1, 0),
  ('pagina12',  'Página/12',  'example.org', '[]', 60, 1, 0),
  ('perfil',    'Perfil',     'example.org', '[]', 60, 1, 0),
  ('eldestape', 'El Destape', 'example.org', '[]', 60, 1, 0);

-- Day 1: 2026-12-28 (ART, base 1798470000000 = 12:00 ART / 15:00 UTC)
-- Day 2: 2026-12-27 (ART, base 1798383600000 = 12:00 ART / 15:00 UTC)
-- Day 3: 2026-12-26 (ART, base 1798297200000 = 12:00 ART / 15:00 UTC)
-- Day 4: 2026-12-25 (ART, base 1798210800000 = 12:00 ART / 15:00 UTC)

INSERT INTO articles(id, source_id, url, normalized_url, url_hash, title, published_at, fetched_at) VALUES
  -- Day 1 (7 visible + 1 evergreen)
  ('e2e-01', 'clarin',    'https://example.org/e2e/01', 'https://example.org/e2e/01', 'h-e2e-01', 'Energía solar en Córdoba',                   1798477200000, 1798477201000),
  ('e2e-02', 'lanacion',  'https://example.org/e2e/02', 'https://example.org/e2e/02', 'h-e2e-02', 'Índice de precios de noviembre',             1798473600000, 1798473601000),
  ('e2e-03', 'infobae',   'https://example.org/e2e/03', 'https://example.org/e2e/03', 'h-e2e-03', 'Reunión de gobernadores en el norte',        1798470000000, 1798470001000),
  ('e2e-04', 'pagina12',  'https://example.org/e2e/04', 'https://example.org/e2e/04', 'h-e2e-04', 'Plan de educación técnica',                  1798466400000, 1798466401000),
  ('e2e-05', 'perfil',    'https://example.org/e2e/05', 'https://example.org/e2e/05', 'h-e2e-05', 'Sesión extraordinaria en Córdoba',           1798462800000, 1798462801000),
  ('e2e-06', 'eldestape', 'https://example.org/e2e/06', 'https://example.org/e2e/06', 'h-e2e-06', 'Cumbre bilateral en Ginebra',                1798459200000, 1798459201000),
  ('e2e-07', 'clarin',    'https://example.org/e2e/07', 'https://example.org/e2e/07', 'h-e2e-07', 'Operativo de tránsito en la autopista',      1798455600000, 1798455601000),
  ('e2e-ev1', 'clarin',   'https://example.org/e2e/ev1','https://example.org/e2e/ev1','h-e2e-ev1','Guía permanente de trámites jubilatorios XYZEV1', 1798478000000, 1798478001000),
  ('e2e-zf1', 'infobae',  'https://example.org/e2e/zf1','https://example.org/e2e/zf1','h-e2e-zf1','Columna de opinión sin hechos XYZZF1', 1798478100000, 1798478101000),

  -- Day 2 (7 visible)
  ('e2e-08', 'lanacion',  'https://example.org/e2e/08', 'https://example.org/e2e/08', 'h-e2e-08', 'Exportaciones de granos en alza',            1798390800000, 1798390801000),
  ('e2e-09', 'infobae',   'https://example.org/e2e/09', 'https://example.org/e2e/09', 'h-e2e-09', 'Acuerdo comercial con Brasil',               1798387200000, 1798387201000),
  ('e2e-10', 'pagina12',  'https://example.org/e2e/10', 'https://example.org/e2e/10', 'h-e2e-10', 'Debate legislativo sobre alquileres',        1798383600000, 1798383601000),
  ('e2e-11', 'perfil',    'https://example.org/e2e/11', 'https://example.org/e2e/11', 'h-e2e-11', 'Campaña de vacunación en Córdoba',           1798380000000, 1798380001000),
  ('e2e-12', 'eldestape', 'https://example.org/e2e/12', 'https://example.org/e2e/12', 'h-e2e-12', 'Tensión diplomática en el Pacífico',         1798376400000, 1798376401000),
  ('e2e-13', 'clarin',    'https://example.org/e2e/13', 'https://example.org/e2e/13', 'h-e2e-13', 'Proyección anual de precios minoristas',     1798372800000, 1798372801000),
  ('e2e-14', 'lanacion',  'https://example.org/e2e/14', 'https://example.org/e2e/14', 'h-e2e-14', 'Comisión bicameral revisa presupuestos',     1798369200000, 1798369201000),

  -- Day 3 (7 visible + 1 evergreen)
  ('e2e-15', 'infobae',   'https://example.org/e2e/15', 'https://example.org/e2e/15', 'h-e2e-15', 'Inauguran laboratorio de biotecnología',     1798304400000, 1798304401000),
  ('e2e-16', 'pagina12',  'https://example.org/e2e/16', 'https://example.org/e2e/16', 'h-e2e-16', 'Nuevo tratado de cooperación europea',       1798300800000, 1798300801000),
  ('e2e-17', 'perfil',    'https://example.org/e2e/17', 'https://example.org/e2e/17', 'h-e2e-17', 'Licitación para obras ferroviarias',         1798297200000, 1798297201000),
  ('e2e-18', 'eldestape', 'https://example.org/e2e/18', 'https://example.org/e2e/18', 'h-e2e-18', 'Elección de autoridades municipales',        1798293600000, 1798293601000),
  ('e2e-19', 'clarin',    'https://example.org/e2e/19', 'https://example.org/e2e/19', 'h-e2e-19', 'Ampliación de hospitales regionales',        1798290000000, 1798290001000),
  ('e2e-20', 'lanacion',  'https://example.org/e2e/20', 'https://example.org/e2e/20', 'h-e2e-20', 'Cumbre climática aprueba metas',             1798286400000, 1798286401000),
  ('e2e-21', 'infobae',   'https://example.org/e2e/21', 'https://example.org/e2e/21', 'h-e2e-21', 'Línea de crédito para pequeñas industrias',  1798282800000, 1798282801000),
  ('e2e-ev2', 'perfil',   'https://example.org/e2e/ev2','https://example.org/e2e/ev2','h-e2e-ev2','Manual eterno de educación financiera XYZEV2', 1798305000000, 1798305001000),

  -- Day 4 (7 visible)
  ('e2e-22', 'pagina12',  'https://example.org/e2e/22', 'https://example.org/e2e/22', 'h-e2e-22', 'Reforma del reglamento del Senado',          1798218000000, 1798218001000),
  ('e2e-23', 'perfil',    'https://example.org/e2e/23', 'https://example.org/e2e/23', 'h-e2e-23', 'Festival anual de cine independiente',       1798214400000, 1798214401000),
  ('e2e-24', 'eldestape', 'https://example.org/e2e/24', 'https://example.org/e2e/24', 'h-e2e-24', 'Negociación de paz en Medio Oriente',        1798210800000, 1798210801000),
  ('e2e-25', 'clarin',    'https://example.org/e2e/25', 'https://example.org/e2e/25', 'h-e2e-25', 'Informe trimestral sobre el dólar',          1798207200000, 1798207201000),
  ('e2e-26', 'lanacion',  'https://example.org/e2e/26', 'https://example.org/e2e/26', 'h-e2e-26', 'Intendentes reclaman fondos de obras',       1798203600000, 1798203601000),
  ('e2e-27', 'infobae',   'https://example.org/e2e/27', 'https://example.org/e2e/27', 'h-e2e-27', 'Apertura de bibliotecas barriales',          1798200000000, 1798200001000),
  ('e2e-28', 'pagina12',  'https://example.org/e2e/28', 'https://example.org/e2e/28', 'h-e2e-28', 'Acuerdo energético entre países andinos',    1798196400000, 1798196401000);

INSERT INTO article_cards(article_id, version, status, card) VALUES
  -- Day 1
  ('e2e-01', 'e2e', 'ready', '{"neutral_headline":"Inauguran una planta de energía solar en Córdoba","facts":["La central instalada en el norte provincial aporta 45 megavatios a la red.","La inversión inicial superó los 60 millones de dólares."],"attributions":["Según la empresa operadora, la obra abastecerá a 35.000 hogares."],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Economía","scope":"argentina","entities":["Córdoba","energía solar"]}'),
  ('e2e-02', 'e2e', 'ready', '{"neutral_headline":"La inflación mensual registró una desaceleración en noviembre","facts":["El índice nacional alcanzó el 2,4 por ciento según datos oficiales.","El rubro alimentos mostró el menor incremento del trimestre."],"attributions":["El ministerio señaló que la tendencia podría consolidarse en el verano."],"canonical_event_date":"2026-12-28","date_precision":"month","category":"Economía","scope":"argentina","entities":["inflación","INDEC"]}'),
  ('e2e-03', 'e2e', 'ready', '{"neutral_headline":"Gobernadores del norte analizaron el reparto de obras públicas","facts":["Los mandatarios firmaron un acta conjunta en Salta.","El encuentro duró cuatro horas en la sede provincial."],"attributions":["Voceros presentes indicaron que volverán a reunirse en enero."],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Política","scope":"argentina","entities":["Salta","gobernadores"]}'),
  ('e2e-04', 'e2e', 'ready', '{"neutral_headline":"Presentan un programa nacional de educación técnica","facts":["La iniciativa suma 120 talleres en escuelas secundarias.","Los equipos incluyen robótica y diseño digital."],"attributions":[],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["educación","escuelas"]}'),
  ('e2e-05', 'e2e', 'ready', '{"neutral_headline":"La legislatura de Córdoba aprobó el cronograma de sesiones","facts":["El texto reunió votos de tres bloques distintos.","El período ordinario comenzará el primer lunes de febrero."],"attributions":["La presidencia del cuerpo remarcó la importancia del diálogo legislativo."],"canonical_event_date":null,"date_precision":"unknown","category":"Política","scope":"argentina","entities":["Córdoba","legislatura"]}'),
  ('e2e-06', 'e2e', 'ready', '{"neutral_headline":"Delegaciones firmaron un convenio sanitario en Ginebra","facts":["El acuerdo prevé intercambio de datos epidemiológicos.","Participaron representantes de 40 países."],"attributions":["La organización internacional calificó el texto como un avance técnico."],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["Ginebra","salud"]}'),
  ('e2e-07', 'e2e', 'ready', '{"neutral_headline":"Refuerzan controles de velocidad en rutas turísticas","facts":["El operativo incorpora 18 puestos móviles en accesos principales.","Los controles estarán vigentes durante todo el receso estival."],"attributions":[],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["rutas","seguridad vial"]}'),
  ('e2e-ev1', 'e2e', 'ready', '{"content_type":"evergreen","neutral_headline":"Guía permanente de trámites jubilatorios XYZEV1","facts":["Documentación necesaria para iniciar el expediente previsional."],"attributions":[],"canonical_event_date":null,"date_precision":"unknown","category":"Sociedad","scope":"argentina","entities":["jubilaciones"]}'),
  ('e2e-zf1', 'e2e', 'ready', '{"content_type":"opinion","neutral_headline":"Columna de opinión sin hechos XYZZF1","facts":[],"attributions":["El autor afirma que el escenario político es incierto."],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Otros","scope":"argentina","entities":["opinión"]}'),

  -- Day 2
  ('e2e-08', 'e2e', 'ready', '{"neutral_headline":"Las exportaciones agrícolas crecieron un 12 por ciento interanual","facts":["El complejo cerealero lideró los envíos desde el puerto de Rosario.","La liquidación de divisas aumentó durante diciembre."],"attributions":[],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Economía","scope":"argentina","entities":["Rosario","exportaciones"]}'),
  ('e2e-09', 'e2e', 'ready', '{"neutral_headline":"Cancillerías acordaron ampliar el cupo automotriz bilateral","facts":["El documento extiende el régimen vigente por dos años.","Las terminales deberán mantener el equilibrio de autopartes."],"attributions":["Fuentes diplomáticas señalaron que la firma se realizó en Brasilia."],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["Brasil","automotriz"]}'),
  ('e2e-10', 'e2e', 'ready', '{"neutral_headline":"El Congreso debate cambios en los contratos de locación","facts":["Las comisiones iniciaron el análisis del proyecto en plenario."],"attributions":["Legisladores de la oposición pidieron extender el plazo mínimo a tres años.","El oficialismo defendió la libertad de pactar índices de ajuste."],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Política","scope":"argentina","entities":["Congreso","alquileres"]}'),
  ('e2e-11', 'e2e', 'ready', '{"neutral_headline":"Amplían la campaña de vacunación escolar en Córdoba","facts":["Se habilitaron 30 centros barriales con horario extendido.","La atención se brinda de lunes a sábado sin turno previo."],"attributions":[],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["Córdoba","vacunación"]}'),
  ('e2e-12', 'e2e', 'ready', '{"neutral_headline":"Aumenta la tensión por rutas marítimas en el Pacífico","facts":["Dos países anunciaron patrullajes preventivos en la zona.","El comercio internacional monitorea posibles desvíos de buques."],"attributions":["Analistas consultados advierten por demoras en el transporte de contenedores."],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["Pacífico","comercio"]}'),
  ('e2e-13', 'e2e', 'ready', '{"neutral_headline":"Consultoras proyectan una inflación anual menor para 2027","facts":["El relevamiento reúne estimaciones de 25 estudios privados.","La mediana del informe ubica el índice en un rango moderado."],"attributions":["Según el reporte, la estabilidad cambiaria es el factor central."],"canonical_event_date":"2026-12-27","date_precision":"month","category":"Economía","scope":"argentina","entities":["inflación","consultoras"]}'),
  ('e2e-14', 'e2e', 'ready', '{"neutral_headline":"La comisión bicameral inició la revisión de cuentas públicas","facts":["Se convocó a técnicos de distintas áreas para exponer informes.","El dictamen final deberá presentarse antes de marzo."],"attributions":[],"canonical_event_date":"2026-12-27","date_precision":"day","category":"Política","scope":"argentina","entities":["cuentas públicas"]}'),

  -- Day 3
  ('e2e-15', 'e2e', 'ready', '{"neutral_headline":"Inauguran un centro de investigación en biotecnología","facts":["El edificio cuenta con cuatro laboratorios de alta complejidad.","Trabajarán 50 investigadores en proyectos de salud y agro."],"attributions":[],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["biotecnología","ciencia"]}'),
  ('e2e-16', 'e2e', 'ready', '{"neutral_headline":"Europa lanza un fondo para transición digital y energética","facts":["El presupuesto trienal destina recursos a infraestructura de fibra óptica.","Las primeras convocatorias abrirán en el segundo trimestre."],"attributions":["La comisión europea indicó que se priorizarán proyectos regionales."],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["Europa","energía"]}'),
  ('e2e-17', 'e2e', 'ready', '{"neutral_headline":"Abren licitación para renovar vías ferroviarias de carga","facts":["El pliego abarca 280 kilómetros del corredor central.","Las ofertas técnicas se recibirán hasta mediados de febrero."],"attributions":[],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Economía","scope":"argentina","entities":["ferrocarriles","inversión"]}'),
  ('e2e-18', 'e2e', 'ready', '{"neutral_headline":"Confirman la fecha para la renovación de autoridades locales","facts":["El calendario electoral municipal fue publicado en el boletín oficial.","Las juntas vecinales tendrán plazo hasta marzo para presentar listas."],"attributions":[],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Política","scope":"argentina","entities":["municipio","calendario"]}'),
  ('e2e-19', 'e2e', 'ready', '{"neutral_headline":"Finalizó la ampliación de dos hospitales regionales","facts":["Se incorporaron 60 camas de internación y un área de diagnóstico.","Las guardias funcionarán las 24 horas desde la próxima semana."],"attributions":[],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["hospitales","salud"]}'),
  ('e2e-20', 'e2e', 'ready', '{"neutral_headline":"Foro internacional fija nuevas metas de reducción de emisiones","facts":["Más de 90 delegaciones respaldaron el documento de cierre.","El monitoreo de cumplimiento será anual y público."],"attributions":["La presidencia del foro subrayó el compromiso con energías limpias."],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["clima","emisiones"]}'),
  ('e2e-21', 'e2e', 'ready', '{"neutral_headline":"Anuncian una línea de crédito para pequeñas industrias","facts":["Los préstamos contemplan tasa fija durante los primeros 18 meses.","El cupo total asciende a 120.000 millones de pesos."],"attributions":[],"canonical_event_date":"2026-12-26","date_precision":"day","category":"Economía","scope":"argentina","entities":["pymes","crédito"]}'),
  ('e2e-ev2', 'e2e', 'ready', '{"content_type":"evergreen","neutral_headline":"Manual eterno de educación financiera XYZEV2","facts":["Conceptos básicos sobre ahorro, intereses y presupuestos familiares."],"attributions":[],"canonical_event_date":null,"date_precision":"unknown","category":"Economía","scope":"argentina","entities":["ahorro"]}'),

  -- Day 4
  ('e2e-22', 'e2e', 'ready', '{"neutral_headline":"El Senado aprobó reformas en el reglamento de comisiones","facts":["La votación concluyó con respaldo mayoritario en el recinto.","El cambio reduce los plazos de giro de los expedientes."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Política","scope":"argentina","entities":["Senado","reglamento"]}'),
  ('e2e-23', 'e2e', 'ready', '{"neutral_headline":"Cierra el festival de cine independiente con récord de público","facts":["Se proyectaron 85 películas en seis salas de la ciudad.","Más de 22.000 espectadores asistieron a las funciones."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["cine","cultura"]}'),
  ('e2e-24', 'e2e', 'ready', '{"neutral_headline":"Reanudan las conversaciones de mediación en Medio Oriente","facts":["Los delegados mantuvieron reuniones separadas con los anfitriones.","Se busca definir una hoja de ruta para el intercambio humanitario."],"attributions":["Portavoces oficiales indicaron que las negociaciones continúan bajo reserva."],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["Medio Oriente","mediación"]}'),
  ('e2e-25', 'e2e', 'ready', '{"neutral_headline":"El tipo de cambio cerró la semana sin variaciones bruscas","facts":["El informe trimestral destaca la reducción de la volatilidad del dólar.","La inflación núcleo también registró un descenso moderado."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Economía","scope":"argentina","entities":["dólar","inflación"]}'),
  ('e2e-26', 'e2e', 'ready', '{"neutral_headline":"Intendentes pidieron acelerar la transferencia de fondos viales","facts":["El reclamo fue elevado mediante una nota formal al Ejecutivo.","Las comunas priorizan el mantenimiento de caminos rurales."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Política","scope":"argentina","entities":["intendentes","caminos"]}'),
  ('e2e-27', 'e2e', 'ready', '{"neutral_headline":"Inauguran tres bibliotecas barriales con acceso digital","facts":["Cada sede cuenta con 4.000 ejemplares y puestos de lectura.","También se dictarán talleres gratuitos de alfabetización digital."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["bibliotecas","educación"]}'),
  ('e2e-28', 'e2e', 'ready', '{"neutral_headline":"Países andinos avanzan en un acuerdo de integración energética","facts":["El proyecto busca interconectar líneas de alta tensión en frontera.","Las mesas técnicas presentarán estudios de factibilidad en abril."],"attributions":[],"canonical_event_date":"2026-12-25","date_precision":"day","category":"Internacionales","scope":"internacional","entities":["energía","Andes"]}');

-- A matching older article on the last page must only appear in the story on page two.
INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at)
VALUES ('lab-early','perfil','https://example.org/lab','https://example.org/lab','h-lab','Laboratorios',1798200000000,1798200001000);
INSERT INTO article_cards(article_id,version,status,card)
VALUES ('lab-early','e2e','ready','{"neutral_headline":"Anuncian laboratorios","facts":["El edificio cuenta con cuatro laboratorios de alta complejidad.","Participa el instituto de genómica."],"attributions":["El equipo anticipó otra etapa."],"canonical_event_date":null,"date_precision":"unknown","category":"Internacionales","scope":"argentina","entities":[]}');
INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES ('lab','active',NULL,'lab-early',1798200000000,1798304400000,1798304400000,4,2,9,0,0);
INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at) VALUES
 ('lab-early','lab','singleton',2,0),('e2e-15','lab','event',1,0),
 ('e2e-ev1','lab','event',1,0),('e2e-zf1','lab','event',0,0);
-- A later repeat must not advance the story to page one or change its headline.
INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at)
VALUES ('lab-repeat','infobae','https://example.org/repeat','https://example.org/repeat','h-repeat','Repetición',1798478200000,1798478201000);
INSERT INTO article_cards(article_id,version,status,card)
SELECT 'lab-repeat',version,status,json_set(card,'$.neutral_headline','Repetición del anuncio') FROM article_cards WHERE article_id='e2e-15';
INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_fact_count,assigned_at)
VALUES ('lab-repeat','lab','event',1,0,0);
UPDATE shadow_clusters SET card_count=5,last_published_at=1798478200000 WHERE id='lab';

-- Current ART day, independent of the archived news dates. One legacy story member.
WITH reports(id,title,description) AS (VALUES
 ('svc-usd','Dólar hoy y dólar blue, EN VIVO','La divisa oficial opera a $1655 para la venta en el Banco Nación, mientras que el dólar blue se ubica en los $1720'),
 ('svc-high','Pronóstico del tiempo en el AMBA','Se espera una máxima de 27 grados.'),
 ('svc-warn','Alerta amarilla por tormentas en Salta, Mendoza y Córdoba',''),
 ('svc-pay','Calendario de pagos ANSES','El cronograma de pagos se extenderá del 11 al 29 de enero.'))
INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at)
SELECT id,'lanacion','https://example.org/'||id,'https://example.org/'||id,id,title,description,unixepoch()*1000,unixepoch()*1000 FROM reports;
INSERT INTO article_cards(article_id,version,status,card)
SELECT id,'e2e','ready',json_object('neutral_headline',title,'facts',json_array('XYZSERVICIO'),'category','Economía','entities',json_array(),'attributions',json_array()) FROM articles WHERE id LIKE 'svc-%';
INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
VALUES ('svc-pay','lab','event',1,0);
