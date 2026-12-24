import re
def filtrar(s,f,norm):
 # Las coincidencias literales solo sirven para generar alertas.
 if re.search(r'alcanza(?:rá)? (?:su|el) (pico|máximo)|se prolongará(?:n)? durante',s,re.I):return 'pronostico_o_opinion',None,None
 if 'celebran' in norm(s) and not any('celebran' in z for z in f.values()):return 'sin_respaldo',None,None
 for a in re.findall(r'\$\s*([\d.]+(?:,\d+)?)|\b(\d+(?:,\d+)?)\s*%',s):
  cifra=(a[0] or a[1]).replace('.','')
  hit=[k for k,z in f.items() if re.search(r'(?<!\d)'+re.escape(cifra)+r'(?!\d)',z)]
  if len(hit)<2:return 'cifra sin dos medios',None,hit[0] if hit else None
 for m in re.finditer(r'\b(?:junto con (?:los|las) \w+|por su impacto en el \w+ \w+|para servicios \w+ y \w+|para respaldar la \w+ \w+)\b',s,re.I):
  hit=[k for k,z in f.items() if norm(m.group()) in z]
  if len(hit)==1:
   z=(s[:m.start()].strip()+' '+s[m.end():].lstrip()).replace(' .','.').strip()
   z=re.sub(r"pagará de(l)? ",lambda a:"pagará en el " if a[1] else "pagará en ",z)
   if len(z.split())>=4:return 'complemento literal',z,hit[0]
 return None,None,None

def anual(s,f,norm):
 m=re.search(r'\b(blue|oficial)\b.*?\$\s*(\d+) por encima .*?arrancó (\d{4})',s)
 if not m:return []
 tipo,dato,year=m.groups()
 out=[]
 for medio,z in f.items():
  for a in re.finditer(r'\b'+tipo+r'\b',z):
   tramo=re.split(r'\b(?:oficial|blue|mayorista|tarjeta|cripto)\b',z[a.end():a.end()+500])[0]
   if re.search(r'\b'+dato+r'\b.{0,65}arranco '+year+r'|en lo que va del ano aumento +'+dato+r'\b',tramo):
    out.append(medio);break
 return out
