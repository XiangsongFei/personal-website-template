import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {uuid} from '../../lib/business/protocol.mjs';

export const outboxRole='ecv_s411_outbox_login';
const functions={
  claim:['claim_text_outbox','uuid,uuid,uuid,bigint,boolean,integer','outboxClaim'],
  current:['read_text_outbox_publication','uuid','outboxRead'],
  read:['read_text_outbox','uuid','outboxRead'],
  start:['start_text_outbox','uuid,uuid,uuid,bigint','outboxStart'],
  finish:['finish_text_outbox','uuid,uuid,uuid,bigint,text,bigint','outboxFinish'],
  fail:['fail_text_outbox','uuid,uuid,uuid,bigint,bigint','outboxFail'],
  unknown:['unknown_text_outbox','uuid,uuid,uuid,bigint','outboxUnknown'],
};
export const outboxSignatures=Object.freeze(Object.values(functions).map(([name,signature])=>
  'site_private.'+name+'('+signature+')'));

function sqlValue(value,type){
  if(type==='uuid')assert.ok(uuid(value));
  else if(type==='text')assert.ok(['delivered','superseded'].includes(value));
  else if(type==='boolean')assert.equal(typeof value,'boolean');
  else assert.ok(Number.isSafeInteger(value)&&value>=0);
  return (typeof value==='string'?"'"+value+"'":String(value))+'::'+type;
}

export function callPublicationOutbox(sql,charge,record){
  return (action,...parameters)=>{
    assert.ok(Object.hasOwn(functions,action));
    const [name,signature,counter]=functions[action];
    const types=signature.split(',');
    assert.equal(parameters.length,types.length);
    const args=parameters.map((value,index)=>sqlValue(value,types[index]));
    charge({sql:1,[counter]:1});
    try{
      const result=JSON.parse(sql('\\set VERBOSITY verbose\nSELECT site_private.'+name+'('+args.join(',')+');',outboxRole));
      record({action,target:parameters[0],state:result?.state??result?.record?.state});
      return result;
    }catch(error){
      const code=/ERROR:\s+([A-Z0-9]{5}):/.exec(error.stderr??'')?.[1]??error.code;
      record({action,target:parameters[0],code});
      if(code)throw Object.assign(Error('S411_OUTBOX_'+action.toUpperCase()),{code});
      throw error;
    }
  };
}

const eventReceipt=event=>({event_id:event.id,site_id:event.site_id,
  publication_revision:event.publication_revision,event_type:event.event_type});

export async function runPublicationOutbox({call,receiver,events,observe,received}){
  const worker=crypto.randomUUID();
  const {old,retry,current,discardedReply}=events;
  const selected=[old,retry,current,discardedReply];
  assert.equal(new Set(selected.map(event=>event?.id)).size,4);
  for(const event of selected)assert.ok(uuid(event?.id)&&uuid(event.site_id)&&event.state==='pending');
  assert.equal(old.site_id,current.site_id);
  assert.equal(retry.site_id,current.site_id);
  assert.notEqual(discardedReply.site_id,current.site_id);
  assert.ok(old.publication_revision<current.publication_revision&&retry.publication_revision<current.publication_revision);

  function claim(event,{generation=0,retry=false,leaseMs=20_000}={}){
    const token=crypto.randomUUID();
    const result=call('claim',event.id,worker,token,generation,retry,leaseMs);
    assert.equal(result.claimed,true);
    assert.equal(result.record.id,event.id);
    assert.equal(result.record.lease_generation,generation+1);
    assert.equal(result.record.state,'leased');
    assert.ok(Number.isSafeInteger(result.record.lease_until));
    return [event.id,worker,token,generation+1];
  }
  function verifyCurrent(event){
    assert.deepEqual(call('current',event.site_id),{publication_revision:event.publication_revision,state:event.event_type});
  }
  function refused(event,generation,state){
    const refused=call('claim',event.id,worker,crypto.randomUUID(),generation,false,1000);
    assert.equal(refused.claimed,false);
    assert.equal(refused.record.state,state);
  }

  verifyCurrent(current);
  const staleLease=claim(old);
  assert.throws(()=>call('start',old.id,worker,crypto.randomUUID(),1),{code:'PT409'});
  assert.equal(call('finish',...staleLease,'superseded',current.publication_revision).state,'superseded');

  const retryLease=claim(retry);
  const next=Date.now()+1500;
  assert.equal(call('fail',...retryLease,next).state,'failed');
  await wait(Math.max(0,next-Date.now()+20));
  const expired=claim(retry,{generation:1,retry:true,leaseMs:20});
  await wait(30);
  assert.throws(()=>call('start',...expired),{code:'PT409'});
  refused(retry,2,'failed');

  const deliveryLease=claim(current);
  assert.ok(Number.isSafeInteger(call('start',...deliveryLease).dispatch_started_at));
  assert.throws(()=>call('start',...deliveryLease),{code:'PT503'});
  receiver.admit(eventReceipt(current));
  let reply;
  try{
    reply=await receiver.send(current.id);
    assert.equal(reply.accepted,true);
  }catch(error){
    assert.equal(call('unknown',...deliveryLease).state,'unknown');
    throw error;
  }
  assert.equal(call('finish',...deliveryLease,'delivered',current.publication_revision).state,'delivered');
  assert.equal(received(current.id).bodySHA256,reply.bodySHA256);
  refused(current,1,'delivered');

  verifyCurrent(discardedReply);
  const unknownLease=claim(discardedReply);
  assert.ok(Number.isSafeInteger(call('start',...unknownLease).dispatch_started_at));
  receiver.admit(eventReceipt(discardedReply),{loseReply:true});
  await assert.rejects(receiver.send(discardedReply.id));
  assert.equal(call('unknown',...unknownLease).state,'unknown');
  assert.equal(received(discardedReply.id).replyInterrupted,true);
  refused(discardedReply,1,'unknown');

  const observed=await observe(selected.map(event=>event.id));
  assert.deepEqual(selected.map(event=>observed.find(row=>row.id===event.id)?.state),
    ['superseded','failed','delivered','unknown']);
  assert.ok(observed.every(row=>row.operation_id&&row.lease_generation===row.attempt_count));
  return observed;
}
