from resolver import *
from collections import Counter
for prefix in ['','g','d']:
 l=[x for i,x in logs.items() if i[:-2]==prefix];print(prefix,len(l),sum(x['usd'] or 0 for x in l),Counter(x.get('fin') for x in l))
 for r in l:
  i=r['id']
  try:
   x=extraer(i)
   if not prefix:items(x);continue
   a=set(items(extraer(i[1:])))
   b={k for k,v in x.items() if valido(v)}
   if a!=b:print(i,'faltan',a-b,'extra',b-a)
  except Exception as e:
   print(i,str(e)[:80])
   if hasattr(e,'pos'):print(e.doc[max(0,e.pos-30):e.pos+55])
