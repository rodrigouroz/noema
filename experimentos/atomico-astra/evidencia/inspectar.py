import json,sys
for a in sys.argv[1:]:
 try:print(a,json.load(open('crudos/'+a+'.txt'))['result']['choices'][0]['message']['content'][:460])
 except:pass
