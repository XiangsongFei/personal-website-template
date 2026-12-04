import {createHash,randomUUID} from 'node:crypto';
import {request} from 'node:https';
import {checkServerIdentity} from 'node:tls';
import {setTimeout as wait} from 'node:timers/promises';
import {exact,uuid} from '../business/protocol.mjs';
import {resolveOutboxSenderQuery} from './owner-outbox-database.node.mjs';

const commands={
  list:'list_owner_outbox($1::integer)',
  read:'read_text_outbox($1::uuid)',
  current:'read_text_outbox_publication($1::uuid)',
  claim:'claim_text_outbox($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::boolean,$6::integer)',
  start:'start_text_outbox($1::uuid,$2::uuid,$3::uuid,$4::bigint)',
  finish:'finish_text_outbox($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::text,$6::bigint)',
  unknown:'unknown_text_outbox($1::uuid,$2::uuid,$3::uuid,$4::bigint)',
};
const leaseMs=20_000;
const recipientTimeoutMs=4_000;
const fingerprint=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;
const terminal=new Set(['delivered','superseded','unknown']);
const eventTypes=new Set(['published','unpublished']);
const revision=value=>Number.isSafeInteger(value)&&value>0;
function checkBatchSize(size){
  if(!Number.isSafeInteger(size)||size<1||size>5)throw Error('OUTBOX_BATCH_SIZE_INVALID');
}

export function createPublicationInvalidationSender({origin,tls,recipientFingerprint}={}){
  const base=typeof origin==='string'?URL.parse(origin):null;
  if(!base)throw Error('OUTBOX_RECIPIENT_NOT_CONFIGURED');
  const target=new URL('/invalidate',base);
  if(origin!==target.origin||target.protocol!=='https:'||
    !fingerprint.test(recipientFingerprint)||![tls?.ca,tls?.cert,tls?.key].every(
      value=>typeof value==='string'&&value.length>0)){
    throw Error('OUTBOX_RECIPIENT_NOT_CONFIGURED');
  }
  const {ca,cert,key}=tls;
  return async function send(event){
    exact(event,['event_id','site_id','publication_revision','event_type']);
    if(!uuid(event.event_id)||!uuid(event.site_id)||!revision(event.publication_revision)||
       !eventTypes.has(event.event_type))throw Error('OUTBOX_EVENT_INVALID');
    const body=JSON.stringify(event);
    const expectedDigest=createHash('sha256').update(body).digest('hex');
    return new Promise((resolve,reject)=>{
      const req=request(target,{method:'POST',agent:false,ca,cert,key,rejectUnauthorized:true,
        minVersion:'TLSv1.2',signal:AbortSignal.timeout(recipientTimeoutMs),
        checkServerIdentity(host,certificate){
          return checkServerIdentity(host,certificate)||
            (certificate.fingerprint256===recipientFingerprint?undefined:Error('OUTBOX_RECIPIENT_IDENTITY'));
        },
        headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
          'Idempotency-Key':event.event_id}},async response=>{
        try{
          if(response.statusCode!==200||response.headers['content-type']!=='application/json'){
            throw Error('OUTBOX_RECEIPT_INVALID');
          }
          const chunks=[];
          let size=0;
          for await(const chunk of response){
            size+=chunk.length;
            if(size>1024)throw Error('OUTBOX_RECEIPT_INVALID');
            chunks.push(chunk);
          }
          if(!response.complete)throw Error('OUTBOX_RECEIPT_INVALID');
          const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
          const reply=exact(JSON.parse(text),['accepted','bodySHA256']);
          if(text!==JSON.stringify(reply)||reply.accepted!==true||reply.bodySHA256!==expectedDigest){
            throw Error('OUTBOX_RECEIPT_INVALID');
          }
          resolve();
        }catch(error){
          response.destroy();
          reject(error);
        }
      });
      req.once('error',reject);
      req.end(body);
    });
  };
}

function recordFor(id,record){
  if(record?.id!==id||!uuid(record.site_id)||!revision(record.publication_revision)||
    !eventTypes.has(record.event_type)||!Number.isSafeInteger(record.lease_generation)||
    record.lease_generation<0)throw Error('OUTBOX_ROW_INVALID');
  return record;
}

function owned(record,event,worker,token,generation){
  if(record.site_id!==event.site_id||record.publication_revision!==event.publication_revision||
    record.event_type!==event.event_type||record.lease_owner!==worker||record.lease_token!==token||
    record.lease_generation!==generation||!Number.isSafeInteger(record.lease_until)){
    throw Error('OUTBOX_LEASE_INVALID');
  }
  return record;
}

// Each query uses its own committed database statement. The embedding service
// controls the schedule and the database and recipient lifecycles.
export function createOwnerOutboxConsumer({enabled=false,query,send}={}){
  if(enabled!==true||typeof query!=='function'||typeof send!=='function'){
    throw Error('OUTBOX_CONSUMER_NOT_CONFIGURED');
  }
  const worker=randomUUID();
  async function call(action,values){
    const sql=`SELECT CASE WHEN current_database()='postgres'
      AND session_user='ecv_owner_outbox_login' AND current_user=session_user
      THEN site_private.${commands[action]} END AS result`;
    const rows=await query(sql,values);
    if(!Array.isArray(rows)||rows.length!==1)throw Error('OUTBOX_DB_RESULT_INVALID');
    return exact(rows[0],['result']).result;
  }

  // Resolve a lost commit acknowledgement from the original event only.
  async function reconcile(id,lease){
    try{
      const result=await call('read',[id]);
      if(result===null)return 'deferred';
      const row=recordFor(id,result);
      if(terminal.has(row.state))return row.state;
      if(lease&&row.state==='leased'&&row.dispatch_started_at!==null){
        owned(row,lease.event,...lease.args.slice(1));
        const unknown=recordFor(id,await call('unknown',lease.args));
        if(unknown.state==='unknown')return 'unknown';
      }
    }catch{
      // The next pass can let the database expire the original lease.
    }
    return 'deferred';
  }

  async function consume(id){
    if(!uuid(id))throw Error('OUTBOX_EVENT_ID_INVALID');
    let lease;
    try{
      const read=await call('read',[id]);
      if(read===null)return 'unavailable';
      const event=recordFor(id,read);
      if(terminal.has(event.state))return event.state;
      if(event.state==='failed'&&event.dispatch_started_at!==null)return 'deferred';
      if(!['pending','failed','leased'].includes(event.state))throw Error('OUTBOX_ROW_INVALID');
      const token=randomUUID();
      // An expired lease is normalized before considering a pre-dispatch retry.
      const claim=exact(await call('claim',[id,worker,token,event.lease_generation,
        event.state==='failed',leaseMs]),['claimed','record']);
      const row=recordFor(id,claim.record);
      if(claim.claimed===false)return terminal.has(row.state)?row.state:'deferred';
      const args=[id,worker,token,event.lease_generation+1];
      owned(row,event,worker,token,args[3]);
      if(claim.claimed!==true||row.state!=='leased'||row.dispatch_started_at!==null){
        throw Error('OUTBOX_LEASE_INVALID');
      }
      const pointer=exact(await call('current',[event.site_id]),['publication_revision','state']);
      if(!revision(pointer.publication_revision)||!eventTypes.has(pointer.state)||
        pointer.publication_revision<event.publication_revision)throw Error('OUTBOX_POINTER_INVALID');
      if(pointer.publication_revision>event.publication_revision){
        const completed=recordFor(id,await call('finish',[...args,'superseded',pointer.publication_revision]));
        if(completed.state!=='superseded')throw Error('OUTBOX_STATE_INVALID');
        return 'superseded';
      }
      if(pointer.state!==event.event_type)throw Error('OUTBOX_POINTER_INVALID');
      lease={event,args};
      const beforeStart=performance.now();
      const started=owned(recordFor(id,await call('start',args)),event,worker,token,args[3]);
      const remaining=started.lease_until-started.dispatch_started_at-(performance.now()-beforeStart);
      if(started.state!=='leased'||!Number.isSafeInteger(started.dispatch_started_at)||
        remaining<=recipientTimeoutMs)throw Error('OUTBOX_LEASE_INVALID');
      await send({event_id:id,site_id:event.site_id,publication_revision:event.publication_revision,
        event_type:event.event_type});
      const completed=recordFor(id,await call('finish',[...args,'delivered',event.publication_revision]));
      if(completed.state!=='delivered')throw Error('OUTBOX_STATE_INVALID');
      return 'delivered';
    }catch{
      return reconcile(id,lease);
    }
  }

  async function drain(batchSize=5,{signal}={}){
    checkBatchSize(batchSize);
    if(signal?.aborted)return [];
    const ids=await call('list',[batchSize]);
    if(!Array.isArray(ids)||ids.length>batchSize||!ids.every(uuid)||new Set(ids).size!==ids.length){
      throw Error('OUTBOX_BATCH_INVALID');
    }
    const outcomes=[];
    for(const id of ids){
      if(signal?.aborted)break;
      outcomes.push(await consume(id));
    }
    return outcomes;
  }

  return Object.freeze({consume,drain});
}

export function startOwnerOutboxScheduler({enabled=false,query,database,recipient,intervalMs,batchSize=5,report}={}){
  if(enabled!==true||!Number.isSafeInteger(intervalMs)||
    intervalMs<1||intervalMs>2_147_483_647||(report!==undefined&&typeof report!=='function')){
    throw Error('OUTBOX_SCHEDULER_NOT_CONFIGURED');
  }
  const queryOutbox=resolveOutboxSenderQuery(query,database);
  if(typeof queryOutbox!=='function')throw Error('OUTBOX_SCHEDULER_NOT_CONFIGURED');
  checkBatchSize(batchSize);
  const send=createPublicationInvalidationSender(recipient);
  const {drain}=createOwnerOutboxConsumer({enabled,query:queryOutbox,send});
  const controller=new AbortController();
  const {signal}=controller;
  const done=(async()=>{
    while(!signal.aborted){
      let outcomes;
      try{outcomes=await drain(batchSize,{signal});}
      catch{report?.({state:'unavailable'});}
      if(outcomes?.length)report?.({state:'batch',outcomes});
      if(signal.aborted)break;
      try{await wait(intervalMs,undefined,{signal});}
      catch(error){if(!signal.aborted)throw error;}
    }
  })();
  return Object.freeze({done,stop(){controller.abort();}});
}
