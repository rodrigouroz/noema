from filtros import filtrar,anual
from auditar import *
import re,unicodedata
def norm(s):
 return re.sub('[^a-z0-9, ]','',unicodedata.normalize('NFD',s.lower()))
def fuentes(n):
 f={}
 for a in entradas[plan[n-1]['caso']]['prompt'].split('Medio: ')[1:]:
  nombre,nota=a.split('\n',1)
  f.setdefault(norm(nombre),'')
  f[norm(nombre)]+=' '+norm(nota)
 return f
def filas(n):
 out=[]
 for letra in 'gd':
  try:out.append(extraer(f'{letra}{n:02}'))
  except Exception:pass
 return out
prioridad=['ok','solo_un_medio','parcial','conflicto','sin_respaldo','pronostico_o_opinion']
def valido(v):
 return isinstance(v,list) and len(v)==6 and v[0] in prioridad and all(isinstance(l,list) and all(type(m)==str for m in l) for l in v[1:3]) and all(isinstance(s,str) or s is None for s in v[3:])
def marcas(s):
 return set(re.findall(r'\b(?:\d+(?:,\d+)?|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|prision|inhabilitacion)\b',norm(s)))
def protege(a,b,f):
 if re.search('prisi[oó]n|inhabilitaci[oó]n|conden|pena',a,re.I):return False
 if marcas(a)-marcas(b):return False
 sust=set(re.findall(r'\b[A-ZÁÉÍÓÚÑ][\wáéíóúñ]{3,}',a))
 return not any(norm(t) not in norm(b) and sum(norm(t) in m for m in f.values())>=2 for t in sust)
def resolver(n):
 f=fuentes(n)
 def medios(l):return {norm(m).replace(' ','') for m in l}&set(f)
 x=extraer(f'{n:02}'); judges=filas(n)
 y={'titular':None,'comun':[],'diferencias':[]}
 tr={}
 for k,v in items(x).items():
  d=k.startswith('D');s=v['texto'] if d else v
  votos=[j.get(k) for j in judges if valido(j.get(k))]
  votos.sort(key=lambda r:prioridad.index(r[0]),reverse=True)
  t=tr[k]={'original':v,'estados':[r[0] for r in votos],'accion':'pendiente'}
  if not votos:continue
  estado,base,full,c,b,motivo=votos[0]
  base=medios(base);full=medios(full)
  def colocar(z,accion):
   if d:y['diferencias'].append(dict(v,texto=z))
   elif k=='T':y['titular']=z
   else:y['comun'].append(z)
   t.update(accion=accion,texto=z)
  if d and "fallo adelanto" in norm(s) and "fallo adelanto" not in f.get(norm(v["quien"]),""):
   t["alerta"]="sujeto del anticipo";continue
  if d and estado=='solo_un_medio' and norm(v['quien']).replace(' ','') in full:
   colocar(s,'conservar');continue
  if not d:
   alerta,z,q=filtrar(s,f,norm)
   if alerta:
    t['alerta']=alerta
    if k!='T' and z and estado in ['ok','parcial','solo_un_medio'] and protege(s,z,f):
     colocar(z,'recorte literal')
     y['diferencias'].append(dict(quien=q,texto=s));t.update(atribuido=q)
    elif k!='T' and q and full=={q}:
     y['diferencias'].append(dict(quien=q,texto=s));t.update(accion='atribuir')
    continue
  # Desempate conservador
  if not d and estado in ['ok','parcial','solo_un_medio']:
   an=anual(s,f,norm)
   if len(an)>=2:
    t.update(anual=an);colocar(s,'conservar');continue
   if estado=='parcial' and any(r[0]=='ok' and len(medios(r[2]))>=2 for r in votos):
    if len(full)>=2 or (c and len(c.split())>=3 and norm(c) in norm(s) and sum(norm(c) in z for z in f.values())>=2):
     colocar(s,'conservar');continue
  if d and estado=='parcial' and any(r[0]=='ok' for r in votos) and norm(v['quien']).replace(' ','') in full:
   if 'solo_un_medio' in str(motivo) or (norm(s) in f[norm(v['quien']).replace(' ','')]):
    colocar(s,'conservar');continue
  # Fuentes coincidentes
  if k.startswith('C') and estado=='ok':
   comunes=set.intersection(*(medios(r[2]) for r in votos))
   if len(comunes)==1 and all(len(medios(r[2]))==1 for r in votos) and len(votos)>1:
    q=next(iter(comunes))
    if 'homicidio simple' not in norm(s) or 'homicidio simple' in f[q]:
     y['diferencias'].append(dict(quien=q,texto=s));t.update(accion='atribuir',atribuido=q)
    continue
   if len(comunes)==1 and re.search(r'condenad[oa] a .* de prisión',s):
    q=next(iter(comunes))
    y['diferencias'].append(dict(quien=q,texto=s));t.update(accion='atribuir',atribuido=q)
    continue
  if estado=='ok' and (d or any(len(medios(r[2]))>=2 for r in votos)):
   colocar(s,'conservar');continue
  if d:continue
  if any(r[0]=='ok' and len(medios(r[2]))>=2 for r in votos) and estado in ['parcial','solo_un_medio']:
   continue
  if estado=='solo_un_medio' and len(base|full)==1 and k!='T' and all(len(medios(r[1]))<2 for r in votos):
   y['diferencias'].append(dict(quien=next(iter(base|full)),texto=s));t.update(accion='atribuir');continue
  if not c or len(base)<2 or not protege(s,c,f):continue
  if k=='T':continue
  if estado!="parcial" or norm(c).strip() not in norm(s) or len(c.split())<5 or norm(c)==norm(s):continue
  if b and len(full)==1 and len(b.split())>=4 and norm(b) in norm(s):
   y['diferencias'].append(dict(quien=next(iter(full)),texto=b));t.update(detalle=b)
  colocar(c,'recortar')
 if not y['titular'] and y['comun']:
  for z in y['comun']:
   if re.search(r'\b(?:\w+ó|\w+aron|\w+ieron|es|son|fue|fueron|cotiza|opera|se ubica|altera|presenta|implica|realiza|realizan|prevé|alcanza|tiene|está|están)\b',z) and len(z)<180:
    y['titular']=z;tr['T'].update(accion='reemplazo desde común',texto=z);break
 return dict(salida=y,traza=tr)
if __name__=='__main__':
 for n in range(1,65):
  try:r=resolver(n)
  except Exception as e:print(n,e);continue
  Path(f'salidas/{n:02}.json').write_text(json.dumps(r,indent=2,ensure_ascii=False))
  if n in candidatas:print(n,[(k,t['accion'],t.get('texto','')[:120]) for k,t in r['traza'].items() if t['accion']!='conservar'])
