"""Segunda simulación local. Python 3.10+. Sin dependencias externas, red ni etiquetas editoriales."""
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
 'condena':r'conden\w*|sentenci\w*|pena',
 'pago':r'pag\w*|abon\w*|cobr\w*|liquid\w*',
 'invers':r'inver(?:s|t)\w*',
 'pedido':r'pid\w*|solicit\w*|present(?:a|an|o|aron|ado|ada)',
 'ejerc':r'ejercicios?|entrenamiento\w*|maniobras?',
 'reunion':r'reuni\w*|reunion|almorz\w*|almuerzo|se cruzo|se fueron|ahogar\w*',
 'confirma':r'confirm\w*|oficializ\w*|anunci\w*|inform\w*',
 'precio':r'cotiz\w*|ubic\w*|opera(?:n|ba|ron|ra)?|ofrec\w*|cerr\w*|compra',
 'suba':r'subi\w*|sube\w*|alza|aument\w*',
 'baja':r'bajo|baja(?:ron|n)?|descend\w*',
 'deuda':r'deuda|vencimiento\w*',
 'porvenir':r'proyect(?:a|an|ado|ada)|preve[n]?|estim(?:an?|acion\w*)|pronostic\w*|alcanzaria\w*',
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

# Clasificación léxica de indicios, no un dictamen de verdad.
from itertools import combinations

MODAL = {
    'condicional': r'\b\w+rían?\b',
    'proyeccion': r'\b(?:pronostic\w*|preve[n]?|prevision(?:es)?|estimacion\w*|proyectan?|proyeccion\w*|perspectiva\w*)\b',
    'opinion': r'\b(?:opino|opina|considero|a su juicio|cree|sostuvo|segun|advirtio|califico)\b',
}
def modalidad(s):
    return {k for k,p in MODAL.items() if re.search(p,s.lower() if k=='condicional' else plano(s))}

def compactar(s):
    return re.sub('[^a-z0-9]', '', plano(s))

@lru_cache(None)
def rasgos(s):
    z=normalizar(s)
    numeros=set(re.findall(r'\d+(?:\.\d+)?|%|\b(?:usd|ars)\b',z))
    # No permitir que una cifra quede ligada a otra moneda, porcentaje o límite.
    for m in re.finditer(r'\b(usd|ars)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*%',z):
        numeros.add((m[1] or '%')+(m[2] or m[3]))
    for m in re.finditer(r'\b(hasta|mas de|menos de|al menos|como maximo)\s*(?:usd|ars)?\s*(\d+(?:\.\d+)?)',z):
        numeros.add(m[1]+m[2])
    palabras=set(re.findall('[a-z]{3,}',z))
    claves=palabras.intersection(MESES+DIAS+['ayer','hoy','manana','anteayer','unanimidad','presunto','presunta'])
    acciones={k for k,p in GRUPOS.items() if re.search(r'\b(?:'+p+r')\b',z)}
    sinonimos={'estado':'gobie','recibira':'ingre','pagar':'cubri','vendio':'venta','transfirio':'venta','rechazos':'negat','rancho':'casa','residencia':'casa','vivienda':'casa','domicilio':'casa','portavoz':'vocer'}
    terminos={sinonimos.get(w,w[:5]) for w in palabras-STOP}
    return numeros|claves,acciones,terminos

def comparable(s,t):
    """Evita confundir un pronóstico con una afirmación categórica."""
    a,b=modalidad(s),modalidad(t)
    if (b-a)&{'condicional','proyeccion'} and not a: return False
    if 'condicional' in a and not b: return False
    if 'opinion' in b and not a and re.match(r'^(segun |a juicio de )',plano(t)):return False
    return True

@lru_cache(None)
def pares(s):
    # Al elegir el testigo, conservar la asociación local de número y sustantivo
    # siempre que exista en la nota. Evita justificar cantidades con duraciones.
    tokens=re.findall(r'\d+(?:\.\d+)?|[a-z]+',normalizar(s))
    return {(x,y) for x,y in zip(tokens,tokens[1:]) if x[0].isdigit() and y.isalpha()}

def cobertura(texto,fragmentos,umbral):
    """Busca un conjunto testigo en UNA nota. Reduce sin perder rasgos."""
    req,acciones,pal=rasgos(texto)
    if not pal:return None
    partes={}
    for id_,s in fragmentos.items():
        if not comparable(texto,s):continue
        r,a,t=rasgos(s)
        partes[id_] = ({('r',x) for x in r&req} | {('a',x) for x in a&acciones}
                       | {('t',x) for x in t&pal})
    disponibles=set().union(*partes.values())
    if any(('r',x) not in disponibles for x in req):return None
    obligatorias=acciones-{'porvenir','precio','pago','confirma'}
    if any(('a',x) not in disponibles for x in obligatorias):return None
    if acciones and not any(k=='a' for k,x in disponibles):return None
    # Los datos duros y acciones aportan evidencia adicional sin sustituir el tema.
    if sum(k=='t' for k,x in disponibles)/len(pal)<.5:return None
    similitud=len(disponibles)/(len(req)+len(acciones)+len(pal))
    if similitud<umbral:return None
    restantes=disponibles.copy()
    ids=[]
    while restantes:
        mejor=max(partes,key=lambda k:(len(partes[k]&restantes),-len(fragmentos[k]),-int(k)))
        ids.append(mejor)
        restantes-=partes[mejor]
    for k in ids.copy():
        if set().union(*(partes[j] for j in ids if j!=k))==disponibles:ids.remove(k)
    for par in sorted(pares(texto)):
        if not any(par in pares(fragmentos[k]) for k in ids):
            candidatos=[k for k in partes if par in pares(fragmentos[k])]
            if candidatos:ids.append(min(candidatos,key=lambda k:len(fragmentos[k])))
    pasaje=' '.join(fragmentos[k] for k in sorted(ids,key=int))
    if re.search(r'\bno\b',plano(texto)) and not re.search(r'\bno\b|impid|bloque|inconstitucional|inhabilit',plano(pasaje)):return None
    if 'proyeccion' in modalidad(texto) and not modalidad(pasaje):return None
    return sorted(map(int,ids)), round(similitud,4)

def voz(autor,medio,s):
    if compactar(autor)==compactar(medio):return True
    nombre=plano(autor.split(',')[0]).strip()
    return bool(nombre and re.search(r'\b'+re.escape(nombre)+r'\b',plano(s))
                and re.search(r'\b(dijo|afirmo|explico|sostuvo|senalo|celebro|confirmo|segun|prometio|declaro|informo|manifestaron|rechazan|busca|destaco|dijeron|recordaron|aseguro)\b',plano(s)))

def seleccionar(item,notas,version=False,individual=False):
    origen={r.get('nota') for r in ([item] if version else item['referencias'])}
    candidatos=[]
    for nota in notas:
        i,medio,fr=nota['nota'],nota['medio'],nota['fragmentos']
        if version:
            if i not in origen:continue
            k=str(item['fragmento'])
            if k not in fr or not voz(item['vocero'],medio,fr[k]):continue
            fr={k:fr[k]}
        for grupo in ([{k:s} for k,s in fr.items()] if individual else [fr]):
            match=cobertura(item['texto'],grupo,.78 if version else .66)
            if match:
                ids,p=match
                candidatos.append(dict(nota=i,medio=medio,fragmentos=ids,puntos=p))
    candidatos.sort(key=lambda x:(-x['puntos'],len(x['fragmentos']),x['nota'] not in origen,x['nota']))
    ganadores={}
    for c in candidatos:
        ganadores.setdefault(c['medio'],c)
        if len(ganadores)==(1 if version else 2):break
    return dict(texto=item['texto'],vocero=item.get('vocero'),evidencia=list(ganadores.values()),
                pasa=len(ganadores)==(1 if version else 2))

def contradiccion(x,y):
    # Misma voz, asunto cercano y valores incompatibles sin contexto que los distinga.
    if compactar(x['vocero'])!=compactar(y['vocero']):return False
    a,_,p=rasgos(x['texto'])
    b,_,q=rasgos(y['texto'])
    return bool(a and b and a-b and b-a and len(p&q)>=.65*len(p|q))

def evaluar(f,notas,individual):
    r=json.loads((BASE/f['archivo']).read_text())['result']
    s=r['choices'][0]['message']['content'].strip() if r.get('choices') else r['response']
    o=json.loads(re.sub(r'^`{3}(?:json)?\s*|\s*`{3}$','',s,flags=re.I))
    h=[seleccionar(x,notas,individual=individual) for x in o['hechos']]
    v=[seleccionar(x,notas,version=True) for x in o['versiones']]
    for x,y in combinations([x for x in v if x['pasa']],2):
        if contradiccion(x,y):
            for z in (x,y):z.update(pasa=False,conflicto=True)
    cuerpo={str(j):x['texto'] for j,x in enumerate(h,1) if x['pasa']}
    titulo=cobertura(o['titular'],cuerpo,.60)
    return dict(n=f['n'],caso=f['caso'],modelo=f['modelo'],titular=o['titular'],hechos=h,versiones=v,
                candidata=bool(titulo),apoyo_titular=titulo)

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--individual',action='store_true',help='comparación con un fragmento por nota')
    ap.add_argument('--json',action='store_true')
    ap.add_argument('--leer',action='store_true',help='mostrar propuestas y sus evidencias')
    args=ap.parse_args()
    entradas=json.loads((BASE/'entradas.json').read_text())
    fs=[json.loads(l) for l in (BASE/'llamadas.jsonl').read_text().splitlines()]
    filas=[evaluar(f,entradas[f['caso']]['notas'],args.individual) for f in fs]
    assert len(filas)==64 and sum(len(f['hechos']) for f in filas)==173 and sum(len(f['versiones']) for f in filas)==106
    if args.json:
        print(json.dumps(filas,ensure_ascii=False,indent=2))
        return
    vistos=set()
    for f in filas:
        if args.leer and not f['candidata']:continue
        def indices(tipo):
            return ''.join(str(j) for j,x in enumerate(f[tipo],1) if x['pasa']) or '-'
        print(f['n'],f['caso'],f['modelo'].split('/')[1],indices('hechos'),indices('versiones'),int(f['candidata']),f['titular'] if args.leer else '')
        if not args.leer:continue
        for tipo in ['hechos','versiones']:
            for j,x in enumerate(f[tipo],1):
                if not x['pasa']:continue
                print(tipo[0]+str(j),x['vocero'] or '',x['texto'])
                for a in x['evidencia']:
                    i=a['nota']
                    print(i,a['medio'],a['fragmentos'])
                    for k in a['fragmentos']:
                        if (f['caso'],i,k) not in vistos:
                            print(f'{i}.{k}',entradas[f['caso']]['notas'][i-1]['fragmentos'][str(k)])
                            vistos.add((f['caso'],i,k))
if __name__=='__main__':main()
