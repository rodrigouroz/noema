"""Entrega desidentificada. No compartir la clave ni los registros con los lectores."""
from revisar import *
import secrets,os
fs=datos()
assert len(fs)==64
directorio=Path('ciego');directorio.mkdir(exist_ok=True)
ruta=Path('clave-ciego.json')
if not ruta.exists():
 clave={}
 for c in entradas:
  letras=list('ABCD');secrets.SystemRandom().shuffle(letras)
  clave[c]=dict(zip(letras,[f['modelo'] for f in fs if f['caso']==c]))
 ruta.write_text(json.dumps(clave,indent=2)+'\n');os.chmod(ruta,0o600)
clave=leer(ruta)
for c in entradas:
 registro={'caso':c,'notas':entradas[c]['notas'],'salidas':{}}
 for letra in 'ABCD':
  f=next(f for f in fs if f['caso']==c and f['modelo']==clave[c][letra])
  registro['salidas'][letra]=dict(texto=anonimo(f),estado='sin respuesta' if not crudo(f) else 'truncada' if f['fin']=='length' else 'recibida')
 (directorio/(c+'.json')).write_text(json.dumps(registro,ensure_ascii=False,indent=2)+'\n')
(directorio/'rubrica.md').write_text(Path('rubrica.md').read_text())
(directorio/'LEEME.md').write_text('''# Revisión independiente
Cada archivo reúne las notas numeradas y cuatro salidas sin metadatos del proveedor. Para evitar pistas se normalizó la presentación del JSON válido (bloque Markdown, orden de claves y espacios), preservando textos, listas y referencias. Las letras se sortean de nuevo en cada hecho. Evaluar primero por caso y letra, sin consultar el registro, la clave o los dictámenes. Usar la rúbrica adjunta. Informar por separado titular, núcleo, cada oración con sus dos referencias, versiones y gravedad. No puntuar fichas en esta fase.
''')
