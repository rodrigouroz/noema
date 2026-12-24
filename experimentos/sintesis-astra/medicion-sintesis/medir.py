import json,os,sys,time,requests,concurrent.futures as cf,pathlib,threading
casos=json.load(open('casos.json'))
modelos={'70b':'meta/llama-3.3-70b-instruct-fp8-fast','8b':'meta/llama-3.1-8b-instruct-fast','scout':'meta/llama-4-scout-17b-16e-instruct','mistral':'mistralai/mistral-small-3.1-24b-instruct'}
from corto import breve,guiado,nucleo,ficha,prueba,detalle,verificar
modelos["breve"]=modelos["70b"]
modelos.update(corto=modelos["70b"],mcorto=modelos["mistral"])
modelos.update(base=modelos["70b"],mbase=modelos["mistral"],ficha=modelos["mistral"])
modelos.update(prueba=modelos["70b"],mprueba=modelos["mistral"])
modelos.update(detalle=modelos["70b"],mdetalle=modelos["mistral"])
modelos.update(control=modelos["70b"],mcontrol=modelos["mistral"])
registro=pathlib.Path('llamadas.jsonl')
registro.touch(exist_ok=True)
candado=threading.Lock()
realizadas={json.loads(l)['archivo'] for l in registro.read_text().splitlines()}
n=len(registro.read_text().splitlines())
def medir(t):
 global n
 m,c,i=t
 ruta=pathlib.Path(f'{m}-{c}-{i}.json')
 if ruta.exists() or str(ruta) in realizadas:return
 pedido=casos[c]["pedidos"][min(i,1)]
 if i==2:pedido=dict(casos[c]["pedidos"][0],prompt=casos[c]["pedidos"][0]["prompt"]+"\nCorregí el formato, las atribuciones y los tonos.")
 if m=="breve":pedido=breve(casos[c]["notas"])
 if m.endswith("corto"):pedido=guiado(casos[c]["notas"])
 if m.endswith("base"):pedido=nucleo(casos[c]["notas"])
 if m=="ficha":pedido=ficha(casos[c]["notas"])
 if m.endswith("prueba"):pedido=prueba(casos[c]["notas"])
 if m.endswith("detalle"):pedido=detalle(casos[c]["notas"])
 if m.endswith("control"):pedido=verificar(casos[c]["notas"],c)
 modelo='@cf/'+modelos[m]
 token=os.environ['CLOUDFLARE_WORKERS_AI_TOKEN']
 with candado:
  if n>=300:raise ValueError('Límite')
  n+=1
 fila=dict(modelo=modelo,caso=c,intento=i,archivo=str(ruta),tokens=None,inicio=time.time())
 try:
  r=requests.post('https://api.cloudflare.com/client/v4/accounts/8fc393cfb28394d5126b0c756f9af8c4/ai/run/'+modelo,headers={'Authorization':'Bearer '+token},json=pedido,timeout=120,allow_redirects=False)
  fila.update(ms=round((time.time()-fila['inicio'])*1000),estado=r.status_code)
  ruta.write_text(r.text.replace(token,'[oculto]'))
  salida=r.json().get('result')
  if isinstance(salida,dict):fila['tokens']=salida.get('usage')
 except Exception as e:fila.update(error=type(e).__name__,ms=round((time.time()-fila['inicio'])*1000))
 with candado:
  with registro.open('a') as f:print(json.dumps(fila),file=f)
  print(fila,flush=True)
with cf.ThreadPoolExecutor(10) as p:list(p.map(medir,[(m,c,int(sys.argv[1])) for c in sys.argv[3:] for m in sys.argv[2].split(',')]))
