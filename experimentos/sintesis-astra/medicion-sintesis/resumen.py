import json,statistics,collections,math,pathlib
casos=json.load(open('casos.json'))
datos=collections.defaultdict(list)
ev={f['archivo']:f for f in json.load(open('evaluacion.json'))}
for l in open('llamadas.jsonl'):
 f=json.loads(l);m=f['archivo'].split('-')[0]
 if f['intento']:m+='bis'
 if m=='70b' and not pathlib.Path('8b-'+f['caso']+'-0.json').exists() and f['caso'] in 'e70d1afd 6b4bfeb3 28302f27 49ff4885 45bf11b5 588f719b beecff0c 7bb6ce1c 611828a6 8ff0792b d0376fea 879e9354'.split():m='extra'
 notas=casos[f['caso']]['notas']
 def medio(i):
  assert type(i)==int and 1<=i<=len(notas)
  return notas[i-1]['source_id']
 if f['archivo'] in ev:f.update(ev[f['archivo']])
 else:
  try:
   o=json.load(open(f['archivo']))['result']['response']
   if isinstance(o,str):o=json.loads(o)
   if m.endswith('control'):assert len(o['revisiones'])==len(json.load(open('mcorto-'+f['caso']+'-0.json'))['result']['response']['hechos'])
   elif m.endswith('base'):
    assert o['estado']=='confirmado' and 20<=len(o['sintesis'].strip())<=180 and medio(o['a'])!=medio(o['b'])
   elif m.endswith('prueba'):
    assert 1<=len(o['hechos'])<=2
    for h in o['hechos']:
     assert len(h['pruebas'])==2 and len({medio(a['nota']) for a in h['pruebas']})==2
     for a in h['pruebas']:assert any(a['cita'] in notas[a['nota']-1][k] for k in ['title','excerpt'])
   elif m=='ficha' or m.endswith('detalle'):
    assert o['encuadre'].strip() and (bool(o['fragmento'])==(o['voz']!='ninguna')) and any(o['fragmento'] in notas[0][k] for k in ['title','excerpt'])
   else:
    assert 0<len(o['titular'].strip())<=150 and 1<=len(o['hechos'])<=3 and len(o['versiones'])<=2
    for h in o['hechos']:assert 0<len(h['texto'].strip())<=240 and len(set(map(medio,h['notas'])))>=2
    for h in o['versiones']:assert medio(h['nota']) and 0<len(h['texto'].strip())<=240
   f['razon']='OK'
  except Exception as e:f['razon']=type(e).__name__
 datos[m].append(f)
print('Variante | llamadas | resultados | válidas sin veto (solo v1) | p50 ms | p95 ms | con uso | tokens de entrada | tokens de salida | neuronas | algunos casos fallidos (prefijos)')
for m,fs in sorted(datos.items()):
 t=sorted(f['ms'] for f in fs);u=[f['tokens'] for f in fs if f['tokens']]
 print(m,len(fs),collections.Counter(f['razon'] for f in fs),sum(f.get('sin')=='OK' for f in fs),statistics.median(t),t[math.ceil(.95*len(t))-1],len(u),*[round(sum(x[k] for x in u),1) for k in ['prompt_tokens','completion_tokens','neurons']],','.join(f['caso'][:4] for f in fs if f['razon']!='OK' and m in ('base','mbase','mcorto','ficha')))
print("Total de llamadas y neuronas informadas",sum(len(d) for d in datos.values()),sum((f['tokens'] or {}).get('neurons',0) for d in datos.values() for f in d))
