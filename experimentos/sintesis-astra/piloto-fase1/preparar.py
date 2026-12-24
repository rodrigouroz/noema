from pathlib import Path
import json,re,hashlib
def guardar(n,x):
 Path(n).write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n')
ids=re.findall(r'\b[0-9a-f]{8}\b',Path('../PILOTO-fase1.md').read_text())
casos=json.loads(Path('../medicion-sintesis/casos.json').read_text())
assert len(ids)==len(set(ids))==16 and all(i in casos for i in ids)
assert sum(len(casos[i]['notas']) for i in ids)==103
export={a['id']:a for a in json.loads(Path('../prod-clusters-3plus.json').read_text())['articles']}
prompt=next(l[2:] for l in Path('../RONDA2-astra.md').read_text().splitlines() if l.startswith('> Leé todas las notas numeradas'))
formato='Cada hecho: objeto con texto y referencias (lista de dos objetos con nota y fragmento, ambos enteros). Cada versión: objeto con texto, vocero, nota y fragmento. Los números de fragmento son locales a cada nota. Sin versiones, usá lista vacía.'
def limpiar(t):
 return re.sub(r'\s+',' ',re.split(r'\(function\(i,s,o,g,r,a,m\)|<script\b',t or '',flags=re.I)[0]).strip()
entradas={}
for c in ids:
 notas=[];mapa=[]
 for i,a in enumerate(casos[c]['notas'],1):
  orig=export[a['id']]
  assert orig['cluster_id'].startswith(c) and orig['url']==a['url']
  t,b,e=map(limpiar,[a['title'],orig.get('description'),a['excerpt']])
  f=[t]
  if b and b not in [t,e]:f.append(b)
  for x in re.split(r'(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ“¿¡])',e):
   if x and x not in f:f.append(x)
  notas.append(dict(nota=i,medio=a['source_id'],fragmentos={str(k):s for k,s in enumerate(f,1)}))
  mapa.append(dict(nota=i,id=a['id'],url=a['url'],medio=orig['name']))
 entradas[c]=dict(notas=notas,mapa=mapa,prompt=prompt+'\n'+formato+'\n'+json.dumps(notas,ensure_ascii=False,separators=(',',':')))
guardar('entradas.json',entradas)
modelos=[('deepseek-ai/deepseek-v4.1-flash-1214',.300,1.200,{'thinking':False}),('google/gemma-4-26b-a4b-it',.100,.300,{'enable_thinking':False,'thinking':False}),('mistralai/mistral-small-3.1-24b-instruct',.351,.555,{}),('meta/llama-3.3-70b-instruct-fp8-fast',.293,2.253,{})]
plan=[]
for i,c in enumerate(ids):
 for j in range(4):
  m,pe,ps,op=modelos[(i+j)%4]
  parametros=dict(temperature=0,max_tokens=1024)
  if op:parametros['chat_template_kwargs']=op
  maxin=len(entradas[c]['prompt'].encode())+1024
  reserva=round(1.02*(maxin*pe+1024*ps)/1e6,9)
  plan.append(dict(n=len(plan)+1,caso=c,modelo='@cf/'+m,parametros=parametros,usd_millon=[pe,ps],max_entrada_estimado=maxin,reserva_usd=reserva))
guardar('plan.json',plan)
guardar('congelado.json',{k:hashlib.sha256(Path(k).read_bytes()).hexdigest() for k in ['entradas.json','rubrica.md','plan.json']})
print(len(plan),sum(x['reserva_usd'] for x in plan))
