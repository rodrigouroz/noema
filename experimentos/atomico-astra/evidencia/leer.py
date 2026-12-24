import json,sys,re
from pathlib import Path
E=json.load(open('entradas.json'))
for arg in sys.argv[1:]:
 i,_,pat=arg.partition(':')
 for j,a in enumerate(list(E.values())[int(i)-1]['prompt'].split('Medio: ')[1:]):
  s=' '.join(a.split())
  r=' '.join(x.group() for x in re.finditer('.{0,65}(?:'+pat+').{0,80}',s,re.I)) if pat else s
  if r:print(j+1,s.split()[0],r)
