import json,sys,re
from pathlib import Path
E=json.load(open('entradas.json'))
for i in map(int,sys.argv[1:]):
 s=list(E.values())[i-1]['prompt'].split('Medio: ')[1:]
 for j,a in enumerate(s):
  print(j+1,' '.join(a.split())[:250])
