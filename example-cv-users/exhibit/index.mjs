import {bookName,mediaLog,ownerScope,switchMedia} from './media.mjs'
import {trialOrg} from '../lib/recruitment-review/trial.mjs'
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers'
import {journal,key,need,terminalStop} from './ledger.mjs'
import {initialize,inspect,operate,visit} from './service.mjs'

class Events extends DurableObject{
 constructor(ctx,env){
  super(ctx,env)
  need(ctx.id.name===key)
  this.events=journal(ctx.storage)
 }
 read(){return this.events.read()}
 append(v){return this.events.append(v)}
}
export class DisplayLog extends Events{}
export class DisplayWitness extends Events{}

// Separate Service Bindings only. Never bind Commissioning to Users or RPC to HTTP.
export class Commissioning extends WorkerEntrypoint{
 inspect(site){return inspect(this.env,site)}
 initialize(site,approval){return initialize(this.env,site,approval)}
}
export class Recovery extends WorkerEntrypoint{
 run(cmd){return operate(this.env,cmd)}
}
export class Withdrawal extends WorkerEntrypoint{
 async stop(org,owner){
  need(org===trialOrg,'SCOPE')
  return terminalStop(this.env,owner)
 }
}
export default {fetch:visit}

class Images extends DurableObject{
 constructor(ctx,env){
  super(ctx,env)
  need(ctx.id.name===bookName)
  this.book=mediaLog(ctx.storage)
 }
 read(){return this.book.read()}
 append(event,asset){return this.book.append(event,asset)}
}
export class MediaLog extends Images{
 bytes(handle,tier){return this.book.bytes(handle,tier)}
}
export class MediaWitness extends Images{}
export class MediaWindow extends WorkerEntrypoint{
 run(cmd){return switchMedia(this.env,cmd)}
}
export class MediaOwner extends WorkerEntrypoint{
 run(actor,cmd){return ownerScope(this.env,actor,cmd)}
}
