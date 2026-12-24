from resolver import *
from collections import Counter
tot=Counter()
for n in range(1,65):
 x=resolver(n)
 tr=x['traza'];a=Counter(t['accion'] for t in tr.values());tot.update(a)
 print(n,plan[n-1]['modelo'].split('/')[1],len(tr),len(x['salida']['comun']),*(k+':'+t['accion'][:3] for k,t in tr.items() if t['accion']!='conservar'))
print(tot)
