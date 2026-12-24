from resolver import *
patrones={1:'sol[ií]s|adelant',3:'340,2|10[, ]',5:'junto con|junto a',6:'blue|informal|subi',8:'gremi|sindic|media sanci',9:'1705|1.705|175 ',11:'celebr',12:'pico|máxim',13:'80%',15:'Forlini|Cosachov'}
for i,p in patrones.items():
 for n in range(4*i-3,4*i+1):
  a=items(extraer(f'{n:02}'))
  r=resolver(n)['traza']
  for k,v in a.items():
   if re.search(p,str(v),re.I) and (not k.startswith('D') or i not in [6,9]):
    t=r[k]
    print(n,k,t['accion'],str(v)[:160],(t.get('texto','') if t['accion']!='conservar' else '')[:120])
