import json,re,unicodedata
B='/home/box/orca/workspaces/noema/sintesis-astra/piloto-fase1/'
rows={r['n']:r for r in map(json.loads,open(B+'llamadas.jsonl'))}
ent=json.load(open(B+'entradas.json'))
def parse(n):
    d=json.loads(open(B+f'crudos/{n:02d}.txt').read())
    c=d['result']['choices'][0]['message']['content'].strip()
    return json.loads(re.sub(r'^```(?:json)?\s*|\s*```$','',c))
def norm(s):
    s=unicodedata.normalize('NFKD',s.lower()); return ''.join(ch for ch in s if not unicodedata.combining(ch))
def nums(s):
    out=set()
    for m in re.findall(r'\d+(?:[.,]\d+)*',s):
        out.add(m.replace('.','').replace(',','').lstrip('0') or '0')
    return out
STOP=set('el la los las de del en y a que con por para un una se su sus al lo es fue como mas o e u le les este esta estos estas tras desde sobre entre'.split())
def toks(s): return {w for w in re.findall(r'[a-z]+',norm(s)) if len(w)>2 and w not in STOP}
out={}
for n in range(1,65):
    o=parse(n); notas=ent[rows[n]['caso']]['notas']
    kept=[]
    for i,h in enumerate(o.get('hechos',[]),1):
        hn=nums(h['texto']); ht=toks(h['texto'])
        medios=set()
        for nt in notas:
            allt=' '.join(nt['fragmentos'].values())
            if hn<=nums(allt) and ht and len(ht & toks(allt))/len(ht)>=0.6:
                medios.add(nt['medio'])
        kept.append((i,len(medios)>=2,sorted(medios),h['texto']))
    out[n]=kept
json.dump({str(k):v for k,v in out.items()},open('/workspace/noema-verif/multi.json','w'),ensure_ascii=False)
for n in range(1,65):
    k=out[n]
    print(n, rows[n]['modelo'].split('/')[-1][:8], ''.join('S' if x[1] else '-' for x in k))
