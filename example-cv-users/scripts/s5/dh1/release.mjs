import {readReleaseCall,readReleaseReply} from '../../../lib/publication/owner-site-release-contract.ts';
import {createOwnerOutboxConsumer} from '../../../lib/publication/owner-outbox-consumer.node.mjs';
import {beforeRelease} from '../pair/admission.mjs';
import {label,requireScope as check,validId} from '../pair/window.mjs';

// Stable operation slots, not a retry counter. The durable journal reserves
// the slot and the original key together before PostgREST can see the write.
const order=[
  [1,0,'publish'],[2,0,'publish'],[1,1,'publish'],[1,2,'withdraw'],[2,1,'withdraw'],
];

export function releaseReceiver(scope,{exchange,readAdmission,reserve}){
  return async(who,input,signal)=>{
    const body=structuredClone(input);
    const call=readReleaseCall(body);
    const {target,command,view}=call;
    const site=scope.select(target);
    await beforeRelease(scope,who,body,readAdmission,signal);
    if(view==='submit'){
      const step=order.findIndex(([slot,revision,action])=>site.slot===slot&&
        command.publicationRevision===revision&&command.action===action);
      check(step>=0&&validId(command.requestId)&&
        (command.action==='withdraw'||validId(command.sourceVersionId)));
      check(await reserve({target:scope.target,windowId:scope.windowId,step:step+1,
        siteId:target,ownerId:who.uid,sessionId:who.session_id,command:{...command}},signal)===true);
      await beforeRelease(scope,who,body,readAdmission,signal);
    }
    signal.throwIfAborted();
    scope.live();
    const reply=readReleaseReply(await exchange('staging_site_release',body,signal),call,false);
    if(view==='status')check(reply.verifiedOrigin===null||reply.verifiedOrigin==='https://'+site.hostname);
    if(view==='submit')check(reply.receipt.changed===true);
    signal.throwIfAborted();
    scope.live();
    return reply;
  };
}

// Only an independently read pending event may be consumed. No list, drain,
// scheduler or second send. A non-delivered outcome leaves the site fenced.
export async function deliver(scope,{query,send,readEvent,claim,readAck,done},input,signal){
  const call=readReleaseCall(structuredClone(input));
  check(call.view==='receipt');
  const site=scope.select(call.target);
  const {requestId,action,publicationRevision}=call.command;
  const step=order.findIndex(([slot,rev,op])=>slot===site.slot&&rev===publicationRevision&&op===action);
  check(step>=0&&validId(requestId));
  scope.live();
  signal.throwIfAborted();
  const row=await readEvent(call,signal);
  const reply=readReleaseReply(row.reply,call,false);
  const revision=publicationRevision+1;
  const type=action==='publish'?'published':'unpublished';
  check(reply.receipt?.changed===true&&row.state==='pending'&&validId(row.eventId)&&
    row.siteId===site.siteId&&row.revision===revision&&row.eventType===type&&row.requestId===requestId);
  const expected={event_id:row.eventId,site_id:site.siteId,publication_revision:revision,event_type:type};
  const digest=label(JSON.stringify(expected));
  const evidence={windowId:scope.windowId,siteId:site.siteId,step:step+1,requestId,eventId:row.eventId,digest,command:{...call.command}};
  check(await claim({...evidence},signal)===true);
  let sent=false;
  const worker=createOwnerOutboxConsumer({enabled:true,query(sql,params){
    signal.throwIfAborted();
    scope.live();
    check(params[0]===(sql.includes('read_text_outbox_publication(')?site.siteId:row.eventId));
    return query(sql,params,signal);
  },send(event){
    scope.live();
    signal.throwIfAborted();
    check(!sent&&JSON.stringify(event)===JSON.stringify(expected));
    sent=true;
    return send(event);
  }});
  const outcome=await worker.consume(row.eventId);
  check(sent&&outcome==='delivered');
  const ack=await readAck(call,signal);
  check(ack.dispatchState==='delivered'&&ack.currentRevision===revision&&ack.currentState===type&&
    ack.currentSnapshot===reply.receipt.pointer.snapshotId&&ack.invalidation.eventId===row.eventId&&
    ack.invalidation.observedRevision===revision&&ack.invalidation.bodySHA256===digest);
  const confirmed=readReleaseReply(ack.reply,call,false).receipt;
  check(confirmed?.digest===reply.receipt.digest&&confirmed.changed&&
    confirmed.pointer.snapshotId===reply.receipt.pointer.snapshotId);
  check(await done(evidence,signal)===true);
  scope.live();
  signal.throwIfAborted();
  return ack;
}
