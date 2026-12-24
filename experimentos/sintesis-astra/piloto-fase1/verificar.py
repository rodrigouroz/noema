from revisar import *
import os,zipfile
fs=datos()
clave=leer('clave-ciego.json')
assert len(fs)==len(list(Path('crudos').glob('*.txt')))==64
assert len(list(Path('ciego').glob('*.json')))==len(entradas)==16
ms=[f['modelo'] for f in fs[:4]]
assert len(set(ms))==4
for i,c in enumerate(entradas):
 o=leer('ciego/'+c+'.json')
 assert o['notas']==entradas[c]['notas'] and set(o['salidas'])==set('ABCD')
 assert sorted(clave[c].values())==sorted(ms)
 for j,f in enumerate(fs[4*i:4*i+4]):
  assert f['caso']==c and f['modelo']==ms[(i+j)%4]
  letra=next(k for k,v in clave[c].items() if v==f['modelo'])
  assert o['salidas'][letra]['texto']==anonimo(f)
  assert not re.search(r'@cf/|deepseek|gemma|mistral|llama-3',crudo(f),re.I)
  assert f['parametros']['temperature']==0 and f['parametros']['max_tokens']==1024
  assert f['uso']['completion_tokens']<=1024
with zipfile.ZipFile('ciego.zip','w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(Path('ciego').iterdir()):
  if p.suffix=='.json' or p.name in ['LEEME.md','rubrica.md']:z.write(p)
with zipfile.ZipFile('ciego.zip') as z:assert len(z.namelist())==18 and not z.testzip()
token=os.getenv('CLOUDFLARE_WORKERS_AI_TOKEN')
if token:
 for p in Path('.').rglob('*'):
  if p.is_file():assert token.encode() not in p.read_bytes()
print('Control local completo')
