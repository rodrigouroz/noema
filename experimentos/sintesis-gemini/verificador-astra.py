"""Replay local. Python 3.10+. Sin dependencias externas, red ni etiquetas editoriales."""
from pathlib import Path
from decimal import Decimal
from functools import lru_cache
import argparse, json, re, unicodedata

BASE = Path(__file__).resolve().parent / 'piloto-fase1'
MESES = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split()
DIAS = 'lunes martes miercoles jueves viernes sabado domingo'.split()
NUM = dict(zip('cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte treinta'.split(), [*range(21),30]))
STOP = set('que con las los una del por para desde ante entre este esta estos estas como sus sobre hasta tras sin mas uno ese esa segun fue ser sido tambien nacional anos ano millones mil pesos dolares sector'.split())
# Familias aproximadas de acciones. Los números y los calificadores se comparan aparte.
GRUPOS = {
 'morir':r'mur(?:io|ieron)|fallec\w*|muerte|deceso',
 'venta':r'privatiz\w*|vend\w*|venta|transfir\w*|traspas\w*|adquir\w*|paso a manos privadas',
 'aprob':r'aprob\w*|sancion\w*|convirt\w* en ley|aval\w*',
 'condena':r'conden\w*|sentenci\w*|pena(?:s)?',
 'pago':r'pag\w*|abon\w*|cobr\w*|liquid\w*',
 'invers':r'inver(?:s|t)\w*',
 'pedido':r'pid\w*|solicit\w*|present\w*',
 'ejerc':r'ejercicios?|entrenamiento\w*|maniobras?',
 'reunion':r'reuni\w*|reunion|almorz\w*|almuerzo|se cruzo|se fueron|ahogar\w*',
 'confirma':r'confirm\w*|oficializ\w*|anunci\w*|inform\w*',
 'precio':r'cotiz\w*|ubic\w*|opera(?:n|ba|ron|ra)?|ofrec\w*|cerr\w*|venta|compra',
 'suba':r'subi\w*|sube\w*|alza|aument\w*',
 'baja':r'baj\w*|descend\w*',
 'deuda':r'deuda|vencimiento\w*',
 'porvenir':r'proyect\w*|prev\w*|estim\w*|pronostic\w*|alcanzaria\w*',
 'bloqueo':r'impid\w*|inhabilito|bloque\w*|inconstitucional\w*|no podra|fallo contra',
}
def plano(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if not unicodedata.combining(c))

@lru_cache(None)
def normalizar(s):
    s=plano(s)
    s=re.sub(r'\b(\d{4})-(\d{2})-(\d{2})\b',r'\3/\2/\1',s)
    s=re.sub(r'\b(?:u\s?\$s|us\$|usd|dolares(?: estadounidenses)?)',' usd ',s)
    s=re.sub(r'\$|\bpesos\b',' ars ',s)
    s=re.sub(r'\bpor ciento\b','%',s)
    s=re.sub(r'\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b',
        lambda m:f"{int(m[1])} {MESES[int(m[2])-1]} {m[3] or ''}" if 1<=int(m[2])<=12 else m[0],s)
    s=re.sub(r'\b(?:'+'|'.join(NUM)+r')\b',lambda m:str(NUM[m[0]]),s)
    s=re.sub(r'(?<=\d)\.(?=\d{3}(?!\d))','',s)
    def valor(m):
        v=Decimal(m[1].replace(',','.'))
        escala={'mil':10**3,'millon':10**6,'millones':10**6,'billon':10**12,'billones':10**12}
        return ' '+format((v*escala.get(m[2],1)).normalize(),'f')+' '
    return re.sub(r'(\d+(?:[.,]\d+)?)(?:\s+(mil|millones|millon|billones|billon)\b)?',valor,s)

@lru_cache(None)
def rasgos(s):
    z=normalizar(s)
    cifras=set(re.findall(r'\d+(?:\.\d+)?|%|\b(?:usd|ars)\b',z))
    palabras=set(re.findall('[a-z]{3,}',z))
    claves=palabras.intersection(MESES+DIAS+['ayer','hoy','blue','mayorista','tarjeta'])
    acciones={k for k,p in GRUPOS.items() if re.search(r'\b(?:'+p+r')\b',z)}
    sinonimos={'estado':'gobie','recibira':'ingre','pagar':'cubri','vendio':'venta','transfirio':'venta','rechazos':'negat','rancho':'casa','portavoz':'vocer'}
    terminos={sinonimos.get(w,w[:5]) for w in palabras-STOP}
    return cifras,claves,acciones,terminos

def puntuar(texto,prueba):
    n,d,a,t=rasgos(texto)
    m,e,b,u=rasgos(prueba)
    if not n<=m or not d<=e or (a and not a&b): return 0
    if (a & {'morir','condena','bloqueo','suba','baja','confirma','invers','pedido'}) - b: return 0
    # Detalles de alto riesgo que el parecido global no debe compensar.
    for patron in [r'inhabilit',r'psiquiatra',r'california',r'ingresos? minimos?',r'consorcio',r'guantanamo',r'cuarta',r'competir con',
                   r'estable\b',r'hospital',r'turismo',r'residencia|casa|rancho',r'unanim',
                   r'mas de\s*\d',r'prolongara\b',r'proporcional',r'hasta\s*(?:ars|usd)?\s*\d']:
        if re.search(patron,normalizar(texto)) and not re.search(patron,normalizar(prueba)): return 0
    if re.search(r'\bno\b',plano(texto)) and not re.search(r'\bno\b|impid|bloque|inconstitucional|impide|inhabilito',plano(prueba)): return 0
    if re.search(r'\bpodria[n]?\b|\w+rian?\b',plano(prueba)) and not re.search(r'\w+rian?\b|proyect|pronostic|segun|prev[eé]',plano(texto)):
        # Solo condicionales verbales frecuentes, no sustantivos como economía o historia.
        if re.search(r'\b(?:podr|permitir|alcanzar|prolongar|ser|tendr|habr)ian?\b',plano(prueba)): return 0
    return (len(t&u)+len(n)+len(a&b))/max(1,len(t)+len(n)+len(a))

def voz_valida(voz,medio,pasaje):
    def compactar(s): return re.sub('[^a-z0-9]','',plano(s))
    if compactar(voz)==compactar(medio): return True
    nombre=plano(voz.split(',')[0]).strip()
    return bool(nombre and re.search(r'\b'+re.escape(nombre)+r'\b',plano(pasaje))
                and re.search(r'\b(dijo|afirmo|explico|sostuvo|senalo|celebro|confirmo|segun|prometio|declaro|informo|manifestaron|rechazan|busca|destaco|dijeron|recordaron|aseguro)\b',plano(pasaje)))

def elegir(item,pasajes,version,original):
    refs=[item] if version else item['referencias']
    indices={(r.get('nota'),r.get('fragmento')) for r in refs}
    candidatos=[]
    for i,k,medio,s in pasajes:
        citado=(i,k) in indices
        if (original or version) and not citado: continue
        if version and not voz_valida(item['vocero'],medio,s): continue
        p=puntuar(item['texto'],s)
        if p>=(.70 if version else .53):
            candidatos.append((p,citado,i,k,medio))
    elegidos={}
    for p,citado,i,k,medio in sorted(candidatos,reverse=True):
        elegidos.setdefault(medio,dict(nota=i,fragmento=k,medio=medio,original=citado,puntos=round(p,3)))
        if len(elegidos)==(1 if version else 2):break
    return dict(texto=item['texto'],vocero=item.get('vocero'),aceptado=len(elegidos)==(1 if version else 2),
                evidencia=list(elegidos.values()))

def evaluar(f,notas,original):
    r=json.loads((BASE/f['archivo']).read_text())['result']
    s=r['choices'][0]['message']['content'].strip() if r.get('choices') else r['response']
    o=json.loads(re.sub(r'^\x60{3}(?:json)?\s*|\s*\x60{3}$','',s,flags=re.I))
    pasajes=[(a['nota'],int(k),a['medio'],p) for a in notas for k,p in a['fragmentos'].items()]
    h=[elegir(x,pasajes,False,original) for x in o['hechos']]
    v=[elegir(x,pasajes,True,original) for x in o['versiones']]
    cuerpo=' '.join(x['texto'] for x in h if x['aceptado'])
    return dict(n=f['n'],caso=f['caso'],modelo=f['modelo'],titular=o['titular'],hechos=h,versiones=v,
                titular_lexico=bool(cuerpo and puntuar(o['titular'],cuerpo)>=.55))

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--original',action='store_true',help='limitar hechos a sus citas originales')
    ap.add_argument('--tabla',action='store_true',help='matriz mecánica, sin juicio editorial')
    ap.add_argument('--json',action='store_true',help='detalle de piezas, incluidas las rechazadas')
    args=ap.parse_args()
    entradas=json.loads((BASE/'entradas.json').read_text())
    fs=[json.loads(l) for l in (BASE/'llamadas.jsonl').read_text().splitlines()]
    filas=[evaluar(f,entradas[f['caso']]['notas'],args.original) for f in fs]
    assert len(filas)==64 and sum(len(f['hechos']) for f in filas)==173 and sum(len(f['versiones']) for f in filas)==106
    if args.json:
        print(json.dumps(filas,ensure_ascii=False,indent=2))
        return
    if args.tabla:
        for f in filas:
            def indices(tipo):
                return ''.join(str(j) for j,x in enumerate(f[tipo],1) if x['aceptado']) or '-'
            print(f['n'],f['caso'],f['modelo'].split('/')[1],indices('hechos'),indices('versiones'),int(f['titular_lexico']))
        return
    for f in filas:
        print(f['n'],f['modelo'].split('/')[1],f['titular_lexico'],f['titular'])
        for tipo in ['hechos','versiones']:
            for j,x in enumerate(f[tipo],1):
                if x['aceptado']:
                    print(tipo[0]+str(j),','.join(str(a['nota'])+'.'+str(a['fragmento']) for a in x['evidencia']),x['vocero'] or '',x['texto'])
if __name__=='__main__':main()
