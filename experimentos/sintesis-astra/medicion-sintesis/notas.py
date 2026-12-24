import json,sys
for c in sys.argv[2:]:
 print(c)
 for a in json.load(open('casos.json'))[c]['notas']: print(a['source_id'],a['title'],'|',a['excerpt'][:int(sys.argv[1])])
