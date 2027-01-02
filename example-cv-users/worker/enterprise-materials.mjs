import {routeName} from '../lib/ai/purpose-routes.mjs';
import {storageExhibition,confirmed} from '../lib/company/exhibit.mjs';
import {DurableObject} from 'cloudflare:workers'
import {available,configuredTrial,planStamp,roomName} from '../lib/recruitment-review/trial.mjs'
import {createTrialStore} from '../lib/recruitment-review/trial-engine.mjs'

// RPC only. This binding belongs exclusively to the authenticated Users Worker.
// There is deliberately no fetch handler, public address or credential in a command.
export class EnterpriseMaterialTrial extends DurableObject{
 #handle
 constructor(ctx,env){
  super(ctx,env)
  ctx.blockConcurrencyWhile(async()=>{this.#handle=createTrialStore(ctx.storage)})
 }
 async exhibitCurrent(id){
  const p=storageExhibition(this.env)
  return !!p&&p.publicationId===id&&this.ctx.id.name===roomName&&confirmed(this.ctx.storage,p)
 }
 async run(actor,stamp,cmd,stages){
  const p=configuredTrial(this.env)
  if(!available(this.env,p)||stamp!==planStamp(p)||this.ctx.id.name!==roomName)
   return {status:403,body:{unavailable:true}}
  return this.#handle(p,actor,cmd,stages,(body,attempt)=>{
   if(p.mode!=='provider'||!p.providerBatch||!available(this.env,p))throw Error('OFFLINE')
   const keyName=routeName(this.env,'enterprise',p.providerBatch.batchId)
   if(!keyName)throw Error('OFFLINE')
   return fetch('https://api.openai.com/v1/responses',{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),body,
    headers:{'Content-Type':'application/json','X-Client-Request-Id':attempt,
     Authorization:'Bearer '+this.env[keyName]}
   })
  })
 }
}
