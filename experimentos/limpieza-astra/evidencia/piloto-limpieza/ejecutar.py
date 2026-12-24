import json,os,time,signal,fcntl,requests
from pathlib import Path
from datetime import datetime,timezone
BASE=Path(__file__).parent
os.chdir(BASE)
def leer(n):return json.loads(Path(n).read_text())
def anotar(n,x):
 with open(n,'a') as f:
  f.write(json.dumps(x,ensure_ascii=False)+'\n');f.flush();os.fsync(f.fileno())
def limite(*args):raise TimeoutError()
signal.signal(signal.SIGALRM,limite)
token=os.environ['CLOUDFLARE_WORKERS_AI_TOKEN']
TOPE=0.85  # queda del tope de USD 1: fase 1 0.058529 + pedido simple 0.06881
lock=open('reservas.jsonl','a+');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
plan=leer('plan.json');entradas=leer('entradas.json')
assert len(plan)==128
Path('crudos').mkdir(exist_ok=True)
prev=[json.loads(l) for l in Path('reservas.jsonl').read_text().splitlines()] if Path('reservas.jsonl').exists() else []
assert [x['n'] for x in prev]==list(range(1,len(prev)+1))
reservado=sum(x['reserva_usd'] for x in prev)
for p in plan[len(prev):]:
 n=p['n']
 if reservado+p['reserva_usd']>TOPE:raise SystemExit('Sin presupuesto')
 ruta=Path(f'crudos/{n:03}.txt')
 assert not ruta.exists()
 cuerpo=dict(messages=[dict(role='user',content=entradas[p['clave']])],**p['parametros'])
 reservado+=p['reserva_usd']
 inicio=datetime.now(timezone.utc).isoformat()
 anotar('reservas.jsonl',dict(n=n,inicio=inicio,reserva_usd=p['reserva_usd'],reservado_acumulado=reservado))
 f=dict(**p,inicio=inicio,archivo=str(ruta),http=None,uso=None,usd=None,fin=None)
 t=time.monotonic()
 try:
  signal.alarm(120)
  try:
   r=requests.post('https://api.cloudflare.com/client/v4/accounts/8fc393cfb28394d5126b0c756f9af8c4/ai/run/'+p['modelo'],headers={'Authorization':'Bearer '+token},json=cuerpo,timeout=120,allow_redirects=False)
  finally:signal.alarm(0)
  f.update(ms=round((time.monotonic()-t)*1000),http=r.status_code)
  ruta.write_bytes(r.content.replace(token.encode(),b'[oculto]'))
  obj=r.json();res=obj.get('result') or {};u=res.get('usage')
  f.update(uso=u,fin=(res.get('choices') or [{}])[0].get('finish_reason'))
  if u:
   a,b=p['usd_millon'];x=u.get('prompt_tokens',u.get('input_tokens'));y=u.get('completion_tokens',u.get('output_tokens'))
   if x!=None and y!=None:f['usd_tokens']=round((x*a+y*b)/1e6,10)
   f['usd']=round(u['neurons']*.000011,10) if u.get('neurons')!=None else f.get('usd_tokens')
 except Exception as e:
  f.update(error=type(e).__name__,ms=round((time.monotonic()-t)*1000))
  if not ruta.exists():f['archivo']=None
 anotar('llamadas.jsonl',f)
 print(n,f['http'],f.get('ms'),f.get('fin'),f.get('usd'),flush=True)
 if (f['usd'] or 0)>p['reserva_usd']:
  print('AVISO costo mayor que reserva', n, flush=True)
