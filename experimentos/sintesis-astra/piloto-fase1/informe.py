"""Análisis local sobre respuestas ya guardadas."""
from revisar import *
import hashlib
from datetime import datetime
for n,h in leer('congelado.json').items():assert hashlib.sha256(Path(n).read_bytes()).hexdigest()==h
fs=datos()
reservas=list(map(json.loads,Path('reservas.jsonl').read_text().splitlines()))
filas=Path('lectura.tsv').read_text().splitlines()
assert len(fs)==len(reservas)==len(filas)==64
md=['# Lectura preliminar por intento','','H identifica los hechos y V las versiones en orden. S significa respaldo completo, P parcial, R referencia inválida y C contradicción o atribución errónea. En el titular y el núcleo, S indica fidelidad al corpus y presencia del mínimo, respectivamente. G señala una distorsión material. El guion indica ausencia. Cada referencia se lee como nota.fragmento. Ver [entradas](entradas.json) y [rúbrica previa](rubrica.md).','']
for i,(f,p,r,l) in enumerate(zip(fs,leer('plan.json'),reservas,filas)):
 assert all(f[k]==v for k,v in p.items()) and f['inicio']==r['inicio'] and f['n']==r['n']==i+1
 assert r['reservado_acumulado']<=1 and r['reserva_usd']==p['reserva_usd'] and (f['usd'] or 0)<=p['reserva_usd']
 if i:assert (datetime.fromisoformat(f['inicio'])-datetime.fromisoformat(fs[i-1]['inicio'])).total_seconds()*1000>=fs[i-1]['ms']-1
 n,h,v,t,k,g,nota=l.split(' ',6)
 assert int(n)==i+1
 h=h.strip('-');v=v.strip('-')
 assert len(h)==len(f['hechos']) and len(v)==len(f['versiones']),n
 assert all((c=='R')!=bool(a.get('_ok')) for c,a in zip(h+v,f['hechos']+f['versiones'])),n
 f.update(H=h,V=v,T=t,K=k,G=g=='G',aceptada=f['estructura'] and t==k=='S' and set(h+v)=={'S'} and g=='-')
 md+=['## '+n+' · '+f['caso']+' · '+f['modelo'].split('/')[1],'',f"[Crudo]({f['archivo']}) · Titular {t} · Núcleo {k} · Grave {g} · Completa {'sí' if f['aceptada'] else 'no'}",'',str(f['titular']),'']
 for tipo,cs,items in [('H',h,f['hechos']),('V',v,f['versiones'])]:
  for j,(c,a) in enumerate(zip(cs,items),1):
   refs=', '.join(f'{x[0]}.{x[1]}' if x else '?' for x in a['_pares'])
   md.append(f"- **{tipo}{j} {c}** ({refs}) "+(str(a.get('vocero',''))+' '+str(a.get('texto',''))).strip())
 md+=['',nota,'']
Path('revision.md').write_text('\n'.join(md))
def resumir(z):
 ms=sorted(f['ms'] for f in z)
 u=[f['uso'] or {} for f in z]
 return dict(n=len(z),http=sum(f['http']==200 for f in z),puro=sum(f['puro'] for f in z),json=sum(f['json'] for f in z),truncadas=sum(f['fin']=='length' for f in z),estructura=sum(f['estructura'] for f in z),notas=sum(f['total'] for f in z),citadas=sum(len(f['citas']) for f in z),p50=statistics.median(ms),p95=ms[math.ceil(.95*len(z))-1],tokensIn=sum(a.get('prompt_tokens',0) for a in u),tokensOut=sum(a.get('completion_tokens',0) for a in u),neuronas=sum(a.get('neurons',0) for a in u),usd=sum(f['usd'] or 0 for f in z),desconocido=sum(f['usd']==None for f in z),primera=sum(f['H'].startswith('S') for f in z),H=collections.Counter(''.join(f['H'] for f in z)),V=collections.Counter(''.join(f['V'] for f in z)),titular=sum(f['T']=='S' for f in z),nucleo=sum(f['K']=='S' for f in z),graves=[f['n'] for f in z if f['G']],aceptadas=[f['n'] for f in z if f['aceptada']])
out={s:{m.split('/')[1]:resumir([f for f in fs if f['modelo']==m and f['caso']!=omitir]) for m in dict.fromkeys(f['modelo'] for f in fs)} for s,omitir in [('todos',''),('sin_segundo_aysa','aafb829e')]}
out['total']=resumir(fs)
Path('resumen.json').write_text(json.dumps(out,indent=2)+'\n')
for m,z in out['todos'].items():print(m,z)
print(out['total'])
