import json,re,unicodedata
rows={r['n']:r for r in map(json.loads,open('llamadas.jsonl'))}
ent=json.load(open('entradas.json'))
def parse(n):
    d=json.loads(open(f'crudos/{n:02d}.txt').read())
    c=d['result']['choices'][0]['message']['content'].strip()
    c=re.sub(r'^```(?:json)?\s*|\s*```$','',c)
    return json.loads(c)
def norm(s):
    s=unicodedata.normalize('NFKD',s.lower())
    s=''.join(ch for ch in s if not unicodedata.combining(ch))
    return s
def nums(s):
    s=s.replace('\u00a0',' ')
    out=set()
    for m in re.findall(r'\d+(?:[.,]\d+)*',s):
        t=m.replace('.','').replace(',','')
        out.add(t.lstrip('0') or '0')
        # also keep decimal interpretation
    return out
GRAVES={2,3,7,9,10,22,24,36,41,45,48,50,51,52,58}
res={}
for n in range(1,65):
    o=parse(n); caso=rows[n]['caso']; notas=ent[caso]['notas']
    flags=[]
    def frag(ref):
        try:
            i=int(ref['nota']); f=ref.get('fragmento')
            if f is None: return None,None
            nota=notas[i-1]
            return nota, nota['fragmentos'].get(str(f))
        except Exception: return None,None
    for h in o.get('hechos',[]):
        refs=h.get('referencias',[])
        medios=[]; texts=[]
        for r in refs:
            nota,t=frag(r)
            if nota is None or t is None: flags.append('ref'); continue
            medios.append(nota['medio']); texts.append(' '.join(nota['fragmentos'].values()))
        if len(set(medios))<2: flags.append('medio')
        for x in nums(h['texto']):
            for t in texts:
                if x not in nums(t): flags.append('cifra'); break
    for v in o.get('versiones',[]) or []:
        nota,t=frag(v)
        if t is None: flags.append('vref'); continue
        voc=norm(str(v.get('vocero','')))
        medio=norm(nota['medio'])
        # speaker: if vocero names the outlet, ok; else each capitalized word must appear
        if voc and medio not in voc and 'fuente' not in voc and 'no especific' not in voc:
            words=[w for w in re.findall(r'[a-z]+',voc) if len(w)>3 and w not in ('segun','secretario','ministra','ministro','portavoz','vocero','familia','gobierno')]
            if words and not all(w in norm(t) for w in words): flags.append('vocero')
        for x in nums(v.get('texto','')):
            if x not in nums(' '.join(nota['fragmentos'].values())): flags.append('vcifra')
    for x in nums(o.get('titular','')):
        allt=' '.join(f for nt in notas for f in nt['fragmentos'].values())
        if x not in nums(allt): flags.append('tcifra')
    res[n]=sorted(set(flags))
caught=[n for n in sorted(GRAVES) if res[n]]
print('graves detectados',len(caught),'/15',caught)
print('graves no detectados',[n for n in sorted(GRAVES) if not res[n]])
nog=[n for n in range(1,65) if n not in GRAVES]
print('no graves marcados',len([n for n in nog if res[n]]),'/',len(nog))
print('intento 5 (completa):',res[5])
for n in range(1,65): print(n, rows[n]['modelo'].split('/')[-1][:10], 'G' if n in GRAVES else ' ', res[n])
