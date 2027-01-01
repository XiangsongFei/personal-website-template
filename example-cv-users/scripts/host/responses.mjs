// Only an explicitly configured private host supplies transport and credentials.
// The model sees numbered sources, never tenant IDs, actors, storage paths or the ledger.
import {compact,decode,edition} from '../../lib/recruitment-review/interview-wire.mjs'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {ceiling,serialize,receive}from'../../lib/recruitment-review/responses-wire.mjs'
export {ceiling}
function check(ok){if(!ok)throw Error('PROVIDER_EVIDENCE')}
export function responsesAdapter({file,rate,transport,apiKey}){
 const bound=ceiling(rate)
 check(apiKey&&typeof transport==='function')
 const db=new DatabaseSync(file)
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS provider_observation (
  org TEXT, batch TEXT, request TEXT, actor TEXT, task TEXT, fingerprint TEXT, attempt TEXT UNIQUE,
  model TEXT, price_id TEXT, prompt TEXT, started INTEGER, elapsed INTEGER, state TEXT,
  provider_ref TEXT UNIQUE, inputs INTEGER, outputs INTEGER, estimate INTEGER, PRIMARY KEY(org,batch,request));
 CREATE TABLE IF NOT EXISTS provider_output_status (
   attempt TEXT PRIMARY KEY, code TEXT NOT NULL);`)
 const entry=db.prepare('SELECT * FROM provider_observation WHERE org=? AND batch=? AND request=?')
 return {
  kind:'provider',bound,
  precheck(ctx){serialize(ctx,rate)},
  async generate(ctx,{request,signal,org,batch,actor,fingerprint}){
   const body=serialize(ctx,rate)
   check(org&&actor&&batch&&fingerprint&&request)
   signal.throwIfAborted()
   const attempt=randomUUID(),start=Date.now()
   db.prepare(`INSERT INTO provider_observation(org,batch,request,actor,task,fingerprint,attempt,model,price_id,prompt,started,state)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,'dispatched')`).run(org,batch,request,actor,ctx.task,fingerprint,attempt,rate.model,rate.priceId,compact(ctx,rate)?edition:ctx.prompt,start)
   try{
    const res=await transport('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal,
     headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey,'X-Client-Request-Id':attempt},body})
    const {input,output,estimate,usable,reference,text,reason}=await receive(res,rate)
    db.prepare(`UPDATE provider_observation SET state=?,elapsed=?,provider_ref=?,inputs=?,outputs=?,estimate=?
     WHERE org=? AND batch=? AND request=?`).run(usable?'observed':'unusable',Date.now()-start,reference,input,output,estimate,org,batch,request)
    if(!usable&&reason){
     db.prepare('INSERT INTO provider_output_status(attempt,code) VALUES(?,?)').run(attempt,reason)
     throw Error(reason==='OUTPUT_TRUNCATED'?reason:'NO_USABLE_OUTPUT')
    }
    check(usable)
    return decode(text,ctx,rate)
   }catch(error){
    db.prepare(`UPDATE provider_observation SET state=CASE WHEN provider_ref IS NULL THEN 'unknown' ELSE 'unusable' END,
     elapsed=? WHERE org=? AND batch=? AND request=?`).run(Date.now()-start,org,batch,request)
    if(['OUTPUT_TRUNCATED','NO_USABLE_OUTPUT'].includes(error.message))throw error
    throw Error('PROVIDER_UNCONFIRMED',{cause:error})
   }
  },
  failure(key){
   const row=entry.get(key.org,key.batch,key.request)
   if(row?.state!=='unusable'||row.actor!==key.actor||row.fingerprint!==key.fingerprint)return
   const reason=db.prepare('SELECT code FROM provider_output_status WHERE attempt=?').get(row.attempt)?.code
   if(reason)return reason==='OUTPUT_TRUNCATED'?reason:'NO_USABLE_OUTPUT'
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
