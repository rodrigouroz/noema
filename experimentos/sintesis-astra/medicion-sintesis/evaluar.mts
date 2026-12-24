import {validateSynthesisOutput as validar,synthesisReason as motivo} from '../src/prompts/neutral-synthesis.ts'
import fs from 'node:fs'
const casos=JSON.parse(fs.readFileSync('casos.json','utf8'))
const palabras=t=>t.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]
const filas=[]
for(const linea of fs.readFileSync('llamadas.jsonl','utf8').trim().split('\n')){
 const f=JSON.parse(linea), {notas}=casos[f.caso], fuentes=new Map(notas.map(a=>[a.url,a.source_id]))
 if(/^(breve|m?corto|m?base|ficha|m?prueba|m?detalle|m?control)/.test(f.archivo))continue
 const r=fs.existsSync(f.archivo)?JSON.parse(fs.readFileSync(f.archivo,'utf8')).result:null
 const raw=r?.response
 function evaluar(ex){
 try{if(!r||f.estado!==200)throw Error();if(!('response' in r))throw Error('Missing response');validar(raw,fuentes.keys(),fuentes,ex);return 'OK'}catch(e){return motivo(e)}}
 const razon=evaluar(notas.map(a=>a.excerpt)),sin=evaluar([])
 let o
 try{o=typeof raw==='string'?JSON.parse(raw):raw}catch{}
 const coincidencias=[]
 if(razon==='Verbatim excerpt'){
 const campos={titular:o.headline}
 o.sharedFacts.forEach((x,i)=>campos['H'+(i+1)]=x.text)
 o.attributedClaims.forEach((x,i)=>{campos['A'+(i+1)]=x.claim;campos['F'+(i+1)]=x.source})
 for(const [campo,t] of Object.entries(campos)){
 let a=palabras(t)
 for(const nota of notas){
 const b=palabras(nota.excerpt)
 for(let i=0;i<=a.length-12;i++){
 for(let j=0;j<=b.length-12;j++){
 if(i&&j&&a[i-1]===b[j-1])continue
 let k=0;while(i+k<a.length&&a[i+k]===b[j+k])k++
 if(k>=12)coincidencias.push([campo,nota.source_id,k,a.slice(i,i+12).join(' '),a.length])
 }}}
 }}
 filas.push({...f,razon,sin,coincidencias,fin:r?.choices?.[0]?.finish_reason})
}
fs.writeFileSync('evaluacion.json',JSON.stringify(filas,null,2))
for(const f of filas) console.log(f.archivo,f.razon,f.sin,f.fin,f.coincidencias.length)
