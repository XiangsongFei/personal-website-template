// No discovery request, implicit generation or automatic retries.
import {readFileSync} from 'node:fs'
import {listen}from'./listener.mjs'
import {materialBinding}from'../controlled/private-bindings.mjs'
import {responsesAdapter,ceiling}from'./responses.mjs'
import {randomUUID}from'node:crypto'

process.umask(0o077)
const [file,op='plan',confirm]=process.argv.slice(2)
const cfg=JSON.parse(readFileSync(file,'utf8'))
const {batch,allocations,providerOpening,rate}=cfg
if(!['plan','simulate','serve'].includes(op)||!batch||!allocations?.length||
 !allocations.every(g=>g.org&&g.owner&&g.hold>0&&g.hold<=g.cap))throw Error('EDITOR_CONFIG')
if(op==='plan'){
 const bound=rate?ceiling(rate):null
 console.log(JSON.stringify({batch,companies:allocations.length,bound,contacts:false,providerCalled:false,active:false}))
}else{
 if(confirm!==batch+'@'+cfg.host||!cfg.port||!cfg.host||!cfg.tls?.clients?.editor)throw Error('EXPLICIT_TARGET')
 const live=op==='serve'
 if(live&&(!cfg.approval||!cfg.exclusiveLedger||!cfg.verifiedPrices||!providerOpening||
  !cfg.file||cfg.file===cfg.simulationFile||!allocations.every(g=>g.hold>=ceiling(rate))))throw Error('APPROVED_LEDGER_REQUIRED')
 const db=live?cfg.file:cfg.simulationFile
 if(!db||db===cfg.file&&!live)throw Error('SEPARATE_SIMULATION_REQUIRED')
 const adapter=live?responsesAdapter({file:db,apiKey:process.env.ECV_ENTERPRISE_KEY,transport:fetch,rate}):{
  kind:'simulated',
  async generate({contract,revision,source,task}){
   return {contract,task,revision,review:['Synthetic rehearsal'],conflicts:[],
    facts:source.map(s=>({source:s.id,span:s.text,kind:'BACKGROUND',field:'OTHER'})),
    roots:source.map((_,i)=>i),nodes:source.map((_,i)=>({op:'ATOM',args:[i],n:0})),
    draft:source.map(s=>({sources:[s.id],text:s.text}))}
  },
  async receipt(key){return {...key,state:'completed',amount:0,id:randomUUID(),final:true}}
 }
 const service=materialBinding({file:db,batch,allocations,providerOpening,adapter,promptEdition:cfg.promptEdition})
 const server=await listen(cfg,{editor:service.ECV_REVIEW_SERVICE})
 const close=()=>server.close(()=>{service.close();adapter.close?.()})
 process.once('SIGTERM',close);process.once('SIGINT',close)
 console.log(JSON.stringify({binding:'ECV_REVIEW_SERVICE',mode:adapter.kind,started:true}))
}
