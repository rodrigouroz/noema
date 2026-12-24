import sys,json
for n in sys.argv[1:]:
 try:
  s=json.load(open(f'crudos/{int(n):02}.txt'))['result']['choices'][0]['message']['content']
  x=json.loads(s[s.index('{'):s.rindex('}')+1])
  print(n,x['titular'],*x['comun'],*['['+v['quien']+']'+v['texto'] for v in x['diferencias']],sep='\n')
 except Exception as e:print(e)
