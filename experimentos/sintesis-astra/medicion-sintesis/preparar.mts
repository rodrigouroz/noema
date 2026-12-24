import {generateSynthesis,synthesizeCluster} from '../src/prompts/neutral-synthesis.ts'
import fs from 'node:fs'
const datos=JSON.parse(fs.readFileSync('../prod-clusters-3plus.json','utf8'))
const casos={}
for(const c of datos.clusters){
 const notas=datos.articles.filter(a=>a.cluster_id===c.id).map(({id,title,url,source_id,excerpt})=>({id,title,url,source_id,excerpt:excerpt??''}))
 const pedidos=[]
 await synthesizeCluster(notas,p=>generateSynthesis({run:async(m,b)=>{pedidos.push(b);throw Error('Verbatim excerpt')}},p)).catch(()=>{})
 casos[c.id.slice(0,8)]={notas,pedidos}
}
fs.writeFileSync('casos.json',JSON.stringify(casos))
