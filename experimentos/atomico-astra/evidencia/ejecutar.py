import json,os,time,signal,fcntl,requests
from pathlib import Path
from datetime import datetime,timezone
BASE=Path(__file__).resolve().parent
os.chdir(BASE)
def leer(n):return json.loads(Path(n).read_text())
def anotar(n,x):
 with open(n,'a') as f:
  f.write(json.dumps(x,ensure_ascii=False)+'\n');f.flush();os.fsync(f.fileno())
def limite(*args):raise TimeoutError()
token=os.environ['CLOUDFLARE_WORKERS_AI_TOKEN']
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
mutex=Lock()
lock=open('reservas.jsonl','a+')
if not os.getenv('LECTURA'):fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
def registros(nombre):
 return {r['id']:r for r in map(json.loads,Path(nombre).read_text().splitlines())} if Path(nombre).exists() else {}
prev=registros('reservas.jsonl')
logs=registros('llamadas.jsonl')
cost={i:logs.get(i,{}).get('usd') or v['reserva'] for i,v in prev.items()}
plan=leer('plan.json');entradas=leer('entradas.json')
Path('crudos').mkdir(exist_ok=True)
def pedir(id,p,prompt):
 if id in prev:return
 a,b=p['usd_millon'];params=p['parametros']
 reserva=max(p['reserva_usd'],1.3*((len(prompt.encode())+500)*a+params['max_tokens']*b)/1e6)
 with mutex:
  if sum(cost.values())+reserva>.18:print('Pausa',id,flush=True);return
  anotar('reservas.jsonl',dict(id=id,reserva=reserva));cost[id]=reserva
 ruta=Path(f'crudos/{id}.txt')
 cuerpo=dict(messages=[dict(role='user',content=prompt)],**params)
 m=p['modelo']
 f=dict(id=id,modelo=m,usd_millon=[a,b],inicio=datetime.now(timezone.utc).isoformat(),http=None,usd=None)
 t=time.monotonic()
 try:
  r=requests.post('https://api.cloudflare.com/client/v4/accounts/8fc393cfb28394d5126b0c756f9af8c4/ai/run/'+m,headers={'Authorization':'Bearer '+token},json=cuerpo,timeout=120,allow_redirects=False)
  f.update(ms=round((time.monotonic()-t)*1000),http=r.status_code)
  ruta.write_bytes(r.content.replace(token.encode(),b'[oculto]'))
  res=r.json()['result'];u=res['usage']
  f.update(uso=u,fin=res['choices'][0]['finish_reason'])
  f['usd_tokens']=(u['prompt_tokens']*a+u['completion_tokens']*b)/1e6
  f['usd']=u['neurons']*.000011 if 'neurons' in u else f['usd_tokens']
 except Exception as e:f.update(error=type(e).__name__)
 with mutex:
  anotar('llamadas.jsonl',f)
  cost[id]=f['usd'] or reserva
  print(id,f['http'],f.get('fin'),f['usd'],sum(cost.values()),flush=True)
def generar(p):
 prompt=entradas[p['caso']]['prompt'].replace('No cites fragmentos','Cada oración de comun y del titular debe afirmar un solo dato verificable.\n\nNo cites fragmentos',1)
 pedir(str(p['n']).zfill(2),p,prompt)
if __name__=='__main__':
 generar(plan[0])
 if cost['01']<.01:
  with ThreadPoolExecutor(5) as ex:list(ex.map(generar,plan[1:]))
