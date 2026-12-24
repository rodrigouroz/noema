from resolver import *
assert len(logs)==len(prev)==192
for n in range(1,65):
 r=resolver(n)
 assert leer(f'salidas/{n:02}.json')==r
 assert set(r['traza'])==set(items(extraer(f'{n:02}')))
 assert all(any(valido(j.get(k)) for j in filas(n)) for k in r['traza'])
 assert r['salida']['titular'] and r['salida']['comun']
def arriba(n):
 y=resolver(n)['salida']
 return y['titular']+' '+' '.join(y['comun'])
def abajo(n,medio):
 return ' '.join(d['texto'] for d in resolver(n)['salida']['diferencias'] if norm(d['quien'])==medio)
for n in [17,20]:
 assert 'junto con los haberes' not in arriba(n) and 'junto con los haberes' in abajo(n,'tn')
assert 'Solis' in abajo(2,'na')
assert '340,2' in arriba(11) and '10 millones' in abajo(11,'cronista') and '10,7' in abajo(11,'pagina12')
assert 'gremios' in arriba(30) and 'empleo nacional' not in arriba(30) and 'media sanción' in abajo(30,'cronista')
assert '1705' not in arriba(24) and '1705' in arriba(33) and '175' in arriba(33)
assert '80%' not in arriba(51) and '80%' in abajo(51,'tn')
assert all('celebran' not in arriba(n) for n in range(41,45))
assert all('pico' not in arriba(n) for n in range(45,49))
assert 'Forlini fue condenada a ocho años de prisión' in arriba(59)
for a in ['Cosachov recibió nueve años de inhabilitación','Forlini recibió ocho años de inhabilitación']:assert a in abajo(59,'tiempoar')
print('Controles textuales OK. USD',sum(cost.values()))
# Regresiones de reglas locales, sin llamadas adicionales.
assert filtrar('Senadores de La Libertad Avanza celebran con tragos y música después de sesión fallida en el Senado',fuentes(42),norm)[0]=='sin_respaldo'
assert not protege('Nancy Forlini, coordinadora de Swiss Medical, recibió ocho años de prisión y ocho de inhabilitación.', 'Nancy Forlini recibió ocho años de inhabilitación.',fuentes(60))
assert 'lpo adelanto' in fuentes(2)['lpo'] and 'fallo adelanto' not in fuentes(2)['lpo']
