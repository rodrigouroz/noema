from resolver import *
import sys
for a in sys.argv[1:]:
 n=int(a)
 print(n)
 for k,v in items(extraer(f'{n:02}')).items():
  jj=[j.get(k) for j in filas(n)]
  if k=='T' or any(not valido(r) or r[0]!='ok' or len(r[2])<2 and k[0]!='D' for r in jj):
   print(k,str(v)[:95],*[r if not valido(r) or r[0]!='ok' else (r[2] if r else '-') for r in jj])
