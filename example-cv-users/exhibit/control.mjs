// A private operator entrypoint for a separate administration Worker.
// Bind only Recovery here. Commissioning must use a different one-time binding.
import {WorkerEntrypoint} from 'cloudflare:workers'
import {hold,preview,resume,stop} from './restore.mjs'
export class DisplayControl extends WorkerEntrypoint{
 plan(){return preview(this.env.RECOVERY)}
 async apply(change){
  if(!change?.confirmed||change.confirmed!==true)throw Error('CONFIRM')
  const target=this.env.RECOVERY
  switch(change.action){
   case 'hold':return hold(target,change.previous)
   case 'resume':return resume(target,change.previous,change.acceptance)
   case 'stop':return stop(target,change.previous)
   default:throw Error('UNKNOWN_ACTION')
  }
 }
}
export default {fetch(){return new Response(null,{status:404})}}
