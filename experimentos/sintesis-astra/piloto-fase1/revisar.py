import json,re,sys,collections,statistics,math
from pathlib import Path
def leer(p):return json.loads(Path(p).read_text())
entradas=leer('entradas.json')
def crudo(f):
 if not f['archivo'] or f['http']!=200:return ''
 r=leer(f['archivo'])['result']
 if r.get('choices'):return r['choices'][0]['message'].get('content') or ''
 x=r.get('response','')
 return x if isinstance(x,str) else json.dumps(x,ensure_ascii=False)
def analizar(f):
 e=entradas[f['caso']]['notas']
 def resolver(r):
  if not isinstance(r,dict):return None
  i,k=r.get('nota'),r.get('fragmento')
  if type(i)!=int or type(k)!=int or not 1<=i<=len(e):return None
  a=e[i-1]
  if str(k) in a['fragmentos']:return (i,k,a['medio'],a['fragmentos'][str(k)])
 texto=crudo(f).strip()
 bloque=re.fullmatch(r'```(?:json)?\s*([\s\S]*?)\s*```',texto,re.I)
 f.update(json=False,puro=False,estructura=False,citas=[],total=len(e),hechos=[],versiones=[],titular='',bloque=bool(bloque))
 try:o=json.loads(bloque[1] if bloque else texto)
 except ValueError:return f
 f.update(json=True,puro=not bloque)
 if not isinstance(o,dict):return f
 ti,h,v=map(o.get,('titular','hechos','versiones'))
 f.update(titular=ti,hechos=h if isinstance(h,list) else [],versiones=v if isinstance(v,list) else [])
 ok=isinstance(ti,str) and bool(ti.strip()) and isinstance(h,list) and 1<=len(h)<=3 and isinstance(v,list) and f['fin']!='length'
 ids=set()
 for k,a in enumerate(f['hechos']+f['versiones']):
  esh=k<len(f['hechos'])
  if not isinstance(a,dict):ok=False;continue
  refs=a.get('referencias',[]) if esh else [a]
  pares=[resolver(r) for r in refs] if isinstance(refs,list) else []
  a['_pares']=pares
  ids.update(r[0] for r in pares if r)
  valido=len(pares)==(2 if esh else 1) and all(pares) and len(set(r[2] for r in pares))==len(pares)
  a['_ok']=valido
  if not valido or not isinstance(a.get('texto'),str) or not a['texto'].strip():ok=False
  if not esh and not str(a.get('vocero') or '').strip():ok=False
 f.update(estructura=ok,citas=sorted(ids))
 return f
def datos():
 return [analizar(json.loads(l)) for l in Path('llamadas.jsonl').read_text().splitlines()]
def ver(fs):
 vistos=set()
 for f in fs:
  print(f['n'],f['caso'],f['modelo'].split('/')[1],f['fin'],f['estructura'],f['titular'])
  if not f['json']:print(crudo(f)[:450],crudo(f)[-80:]);continue
  for t in ['hechos','versiones']:
   for a in f[t]:
    if not isinstance(a,dict) or not a.get('_ok'):print('!',{k:v for k,v in a.items() if not k.startswith('_')} if isinstance(a,dict) else a)
    else:print(t[0],a.get('vocero',''),a['texto'],' '.join(f'{i}.{j}' for i,j,*_ in a['_pares']))
    if not isinstance(a,dict):continue
    for r in a.get('_pares',[]):
     if not r:continue
     i,j,m,s=r
     if (f['caso'],i,j) not in vistos:
      print(' ',str(i)+'.'+str(j),m,s);vistos.add((f['caso'],i,j))
if __name__=='__main__':
 fs=datos()
 if len(sys.argv)>1:ver(fs[int(sys.argv[1])-1:int(sys.argv[2])])
 else:
  for f in fs:print(f['n'],f['modelo'].split('/')[1],f['ms'],f['fin'],f['json'],f['estructura'],len(f['hechos']),len(f['versiones']),len(f['citas']))

def anonimo(f):
 texto=crudo(f)
 if not f['json']:return texto
 if f['bloque']:texto=re.fullmatch(r'```(?:json)?\s*([\s\S]*?)\s*```',texto.strip(),re.I)[1]
 return json.dumps(json.loads(texto),ensure_ascii=False,sort_keys=True,indent=2)
