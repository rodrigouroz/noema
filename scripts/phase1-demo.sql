INSERT OR IGNORE INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled)
VALUES('demo-local','Diario de prueba (ficción)','example.org','[]',60,1,0);

INSERT OR IGNORE INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at)
VALUES ('demo-puente','demo-local','https://example.org/puente','https://example.org/puente','demo-puente','Reapertura del puente',1798455600000,1798455601000),
('demo-feria','demo-local','https://example.org/feria','https://example.org/feria','demo-feria','Feria municipal',1798369200000,1798369201000);

INSERT OR IGNORE INTO article_cards VALUES
('demo-puente','demo','ready','{"neutral_headline":"La ciudad reabrió el puente del río Norte","facts":["El tránsito se habilitó a las 7.","Las obras duraron tres meses.","Se renovaron las dos veredas del puente."],"attributions":["Según el municipio, la obra permitirá reducir las demoras."],"canonical_event_date":"2026-12-28","date_precision":"day","category":"Sociedad","scope":"argentina","entities":["río norte"]}'),
('demo-feria','demo','ready','{"neutral_headline":"La feria municipal sumó 20 puestos","facts":["La feria funciona en la plaza central.","Los puestos venden frutas y verduras.","El horario de atención es de 8 a 13."],"attributions":[],"canonical_event_date":null,"date_precision":"unknown","category":"Economía","scope":"argentina","entities":[]}');
