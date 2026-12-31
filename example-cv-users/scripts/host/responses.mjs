// Only an explicitly configured private host supplies transport and credentials.
// The model sees numbered sources, never tenant IDs, actors, storage paths or the ledger.
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {tasks} from '../../lib/recruitment-prompts/instructions.mjs'

const integer=x=>Number.isSafeInteger(x)&&x>=0
function check(ok){if(!ok)throw Error('PROVIDER_EVIDENCE')}
const known=new Set(['gpt-6.2-sol','gpt-6.3-astra'])
export function ceiling(config){
 const {model,priceId,inputRate,outputRate,maxInput,maxOutput}=config
 if(!known.has(model)||!priceId||![inputRate,outputRate,maxInput,maxOutput].every(v=>integer(v)&&v>0)||
    maxOutput>16384||maxInput>100000)throw Error('RATE_CARD_REQUIRED')
 const high=inputRate*maxInput+outputRate*maxOutput
 check(integer(high)&&high<=3000000000)
 return high
}
export function responsesAdapter({file,rate,transport,apiKey}){
 const bound=ceiling(rate)
 check(apiKey&&typeof transport==='function')
 const db=new DatabaseSync(file)
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS provider_observation (
  org TEXT, batch TEXT, request TEXT, actor TEXT, task TEXT, fingerprint TEXT, attempt TEXT UNIQUE,
  model TEXT, price_id TEXT, prompt TEXT, started INTEGER, elapsed INTEGER, state TEXT,
  provider_ref TEXT UNIQUE, inputs INTEGER, outputs INTEGER, estimate INTEGER, PRIMARY KEY(org,batch,request));`)
 const entry=db.prepare('SELECT * FROM provider_observation WHERE org=? AND batch=? AND request=?')
 function serialize(ctx){
  const {contract,task,source,instructions,schema,revision,language}=ctx
  check(Object.hasOwn(tasks,task)&&source.length&&schema&&instructions)
  const body=JSON.stringify({model:rate.model,store:false,service_tier:'default',instructions,
   input:JSON.stringify({contract,task,revision,language,source}),max_output_tokens:rate.maxOutput,
   reasoning:{effort:'low'},text:{format:{type:'json_schema',name:'recruitment_material',strict:true,schema}}})
  check(Buffer.byteLength(body)+1024<=rate.maxInput)
  return body
 }
 return {
  kind:'provider',bound,
  precheck(ctx){serialize(ctx)},
  async generate(ctx,{request,signal,org,batch,actor,fingerprint}){
   const body=serialize(ctx)
   check(org&&actor&&batch&&fingerprint&&request)
   signal.throwIfAborted()
   const attempt=randomUUID(),start=Date.now()
   db.prepare(`INSERT INTO provider_observation(org,batch,request,actor,task,fingerprint,attempt,model,price_id,prompt,started,state)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,'dispatched')`).run(org,batch,request,actor,ctx.task,fingerprint,attempt,rate.model,rate.priceId,ctx.prompt,start)
   try{
    const res=await transport('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal,
     headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey,'X-Client-Request-Id':attempt},body})
    if(!res.ok||res.redirected){await res.body?.cancel();throw Error('PROVIDER_HTTP')}
    const parts=[];let size=0
    for await(const chunk of res.body){
     size+=chunk.byteLength
     check(size<=1048576)
     parts.push(chunk)
    }
    const msg=JSON.parse(Buffer.concat(parts).toString('utf8'))
    const input=msg.usage?.input_tokens,output=msg.usage?.output_tokens
    check(msg.model===rate.model&&typeof msg.id==='string'&&msg.id.length>0&&msg.id.length<160&&
     integer(input)&&input>0&&integer(output)&&output>0&&msg.service_tier==='default')
    const estimate=input*rate.inputRate+output*rate.outputRate
    check(integer(estimate))
    const contents=msg.output?.filter(x=>x.type==='message').flatMap(x=>x.content)
    const usable=msg.status==='completed'&&msg.output.every(x=>['message','reasoning'].includes(x.type))&&
     contents.length===1&&contents[0]?.type==='output_text'&&input<=rate.maxInput&&output<=rate.maxOutput
    db.prepare(`UPDATE provider_observation SET state=?,elapsed=?,provider_ref=?,inputs=?,outputs=?,estimate=?
     WHERE org=? AND batch=? AND request=?`).run(usable?'observed':'unusable',Date.now()-start,msg.id,input,output,estimate,org,batch,request)
    check(usable)
    return JSON.parse(contents[0].text)
   }catch(error){
    db.prepare(`UPDATE provider_observation SET state=CASE WHEN provider_ref IS NULL THEN 'unknown' ELSE 'unusable' END,
     elapsed=? WHERE org=? AND batch=? AND request=?`).run(Date.now()-start,org,batch,request)
    throw Error('PROVIDER_UNCONFIRMED',{cause:error})
   }
  },
  async receipt(key){
   const row=entry.get(key.org,key.batch,key.request)
   if(!row||row.actor!==key.actor||key.fingerprint!==row.fingerprint||row.state!=='observed')return null
   // Even a complete output with usage is not an invoice.
   return {...key,observed:true,final:false}
  },
  close:()=>db.close()
 }
}
