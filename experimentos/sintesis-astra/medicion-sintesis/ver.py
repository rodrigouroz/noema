import json,sys
casos=json.load(open('casos.json'))
for f in sorted(json.load(open('evaluacion.json')),key=lambda f:f['caso']):
 if not any(f['archivo'].startswith(p) for p in sys.argv[1:]):continue
 notas=casos[f['caso']]['notas']
 medios={a['url']:a['source_id'] for a in notas}
 print(f['archivo'],f['razon'],f['sin'],f['coincidencias'])
 try:
  o=json.load(open(f['archivo']))['result']['response']
  if isinstance(o,str):o=json.loads(o)
  print(o['headline'])
  for h in o['sharedFacts']:print(','.join(medios.get(u,'?') for u in h['urls']),h['text'])
  for h in o['attributedClaims']:print(medios.get(h['sourceUrl'],'?'),h['source'],h['claim'])
 except:pass
