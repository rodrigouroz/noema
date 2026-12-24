"""Control local de coincidencias. Python 3.10+."""
import json
import re
import unicodedata
from pathlib import Path

BASE = Path(__file__).resolve().parent
D = BASE.parents[1]/'atomico-gemini/evidencia/piloto-atomico'
N = Path('/workspace/Projects/noema/piloto-simple/entradas.json')
IDS = [2,5,11,14,17,18,21,27,30,34,40,43,47,50,56,59,63]
STOP = set('el la los las un una unos unas a al ante bajo con de del desde en entre para por sobre tras que y e o u se lo le les su sus este esta estos estas ese esa esos esas es son fue fueron sera ser han ha como tambien'.split())

def leer(p):
    return json.loads(p.read_text(encoding='utf8'))

def cargar():
    a, entradas = leer(D/'resultados_auditados.json'), leer(N)
    for i in IDS:
        audit = a[str(i)]
        entrada = entradas[audit['caso']]
        partes = re.split(r'^Medio: (.+)\n',entrada['prompt'],flags=re.M)
        assert partes[1::2] == entrada['medios']
        notas = list(zip(partes[1::2],partes[2::2]))
        s = leer(D/f'crudos/{i:02}.txt')['result']['choices'][0]['message']['content']
        raw = json.loads(s[s.index('{'):s.rindex('}')+1])
        yield i, notas, raw, audit

def tokens(s):
    for m in re.finditer(r'\d+(?:[.,/]\d+)*|[^\W\d_]+',s):
        t = m[0]
        k = ''.join(c for c in unicodedata.normalize('NFD',t.lower()) if not unicodedata.combining(c))
        if k in STOP:
            continue
        if k[0].isdigit():
            k = re.sub(r'\.(?=\d{3}(?:\D|$))','',k)
        else:
            k = k[:5]
        yield t,k

def control(s,notas):
    ts = list(tokens(s))
    pruebas = []
    for n in (1,2):
        for j in range(len(ts)-n+1):
            parte = ts[j:j+n]
            medios = sorted({m for m,ks in notas if any(
                k==parte[0][1] and (n==1 or parte[1][1] in ks[p+1:p+25] or parte[1][1] in ks[max(0,p-24):p])
                for p,k in enumerate(ks))})
            pruebas.append(dict(parte=' '.join(t for t,k in parte),medios=medios))
    comunes = sorted(set.intersection(*(set(p['medios']) for p in pruebas))) if pruebas else []
    return dict(texto=s,pasa=len(comunes)>=2,medios=comunes,pruebas=pruebas)

# Cambios acumulativos posteriores a la línea de base.
NUM = dict(zip('dos tres cuatro cinco seis siete ocho nueve diez'.split(),map(str,range(2,11))))
ORD = {'primer','primera','primero','segundo','segunda','tercera','tercer','tercero','cuarto','cuarta','quinto','quinta','noveno','novena'}
PASOS = ['base','moneda','cardinales','susceptible','flexible','vinculos','plazo','ordinal']

def normal(s,v):
    if v>=1:
        s=re.sub(r'(?i)\b(?:u\$s|us\$|usd\b|dólares?\b)', ' USD ',s)
    if v>=2:
        s=re.sub(r'\b('+'|'.join(NUM)+r')\b',lambda m:NUM[m[0].lower()],s,flags=re.I)
    if v>=3:
        s=re.sub(r'(?i)\bno (?:será susceptible de|estará sujet[oa] a)\b','no sujeto a',s)
    if v>=6:
        s=re.sub(r'(?i)\b(?:en un horizonte de|durante los próximos) (?=\d+ años\b)','',s)
    return list(tokens(s))

def flexible(s,docs,v):
    ts=normal(s,v)
    pruebas=[]
    def agregar(parte,medios):
        pruebas.append(dict(parte=parte,medios=sorted(set(medios))))
    for j,(t,k) in enumerate(ts):
        agregar(t,[m for m,ks in docs if k in ks])
        if v>=5 and j+1<len(ts) and t.lower() in ORD|{'junto','no','sin'}:
            t2,k2=ts[j+1]
            def coincide(ks):
                if (k,k2) in zip(ks,ks[1:]):
                    return True
                # Variante retrospectiva: completó las N + sustantivo.
                numero={'segun':'2','terce':'3','cuart':'4','quint':'5','noven':'9'}.get(k)
                return v>=7 and numero is not None and ('compl',numero,k2) in zip(ks,ks[1:],ks[2:])
            agregar(t+' '+t2,[m for m,ks in docs if coincide(ks)])
    agregar('cobertura 70%', [m for m,ks in docs if 10*sum(k in ks for t,k in ts)>=7*len(ts)])
    return dict(texto=s,pasa=bool(ts) and all(len(p['medios'])>=2 for p in pruebas),pruebas=pruebas)

SONDAS={2:['Eber Solís','Eber Walter Solís'],17:['junto con los haberes','no se computará para otros conceptos'],
        18:['no remunerativo','no estará sujeto a descuentos'],
        27:['tercera solicitud','US$44.000 millones','26 años'],
        30:['gremios marítimos','empleo nacional','impacto'],40:['4%']}
def main():
    filas=[]
    for i,notas,raw,audit in cargar():
        ejemplos={}
        for etapa,obj in [('C',raw),('A',audit)]:
            for j,s in enumerate([obj['titular'],*obj['comun']]):
                ejemplos.setdefault(s,[]).append(etapa+(str(j) if j else 'T'))
        for j,s in enumerate(SONDAS.get(i,[]),1):
            ejemplos[s]=['P'+str(j)]
        docs=[[(m,[k for t,k in normal(s,v)]) for m,s in notas] for v in range(len(PASOS))]
        for s,refs in ejemplos.items():
            resultados=[control(s if not v else ' '.join(t for t,k in normal(s,v)),docs[v])
                        if v<4 else flexible(s,docs[v],v) for v in range(len(PASOS))]
            fila=dict(id=i,refs=refs,texto=s,base=resultados[0],final=resultados[-1],
                      pasos={p:r['pasa'] for p,r in zip(PASOS,resultados)})
            filas.append(fila)
    (BASE/'detalle.json').write_text(json.dumps(filas,ensure_ascii=False,indent=1)+'\n')
    with (BASE/'cambios.tsv').open('w') as f:
        print('id','referencias',*PASOS,'texto',sep='\t',file=f)
        for r in filas:
            print(r['id'],','.join(r['refs']),*map(int,r['pasos'].values()),r['texto'],sep='\t',file=f)
    for grupo in ['C','A','P']:
        sub=[r for r in filas if any(ref.startswith(grupo) for ref in r['refs'])]
        print(grupo,len(sub),{p:sum(r['pasos'][p] for r in sub) for p in PASOS})

if __name__=='__main__':
    main()
