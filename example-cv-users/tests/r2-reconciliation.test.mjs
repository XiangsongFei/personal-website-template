import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createR2ReceiptBridge} from '../lib/assets/r2-receipt-bridge.ts';
import {readUploadAdmissionCall,readUploadAdmissionReply} from '../lib/assets/owner-upload-admission-contract.ts';

const bytes=new Uint8Array([3,4,5]);
const sha256=createHash('sha256').update(bytes).digest('hex');
const actor={uid:randomUUID(),sid:randomUUID(),siteId:randomUUID()};
const claim={id:randomUUID(),siteId:actor.siteId,requestId:randomUUID(),objectVersion:randomUUID(),kind:'avatar',size:bytes.length,sha256};
const pending={requestId:claim.requestId,assetId:claim.id,state:'pending'};
const ready={...pending,state:'ready'};
const signal=()=>new AbortController().signal;
const object=(key,body=bytes)=>({key,size:body.length,version:'r2-version-1',
  httpMetadata:{contentType:'image/png'},body:new Response(body).body});

test('reconciliation accepts only the original key and a file receipt or frozen claim',()=>{
  const call=readUploadAdmissionCall({action:'reconcile',args:{requestId:claim.requestId}});
  assert.throws(()=>readUploadAdmissionCall({action:'reconcile',args:{requestId:claim.requestId,assetId:claim.id}}));
  assert.equal(readUploadAdmissionReply({claim},call).claim.id,claim.id);
  for(const receipt of [
    {...ready,assetId:undefined},{...ready,state:'failed'},{...ready,requestId:randomUUID()},
    {...ready,revision:1},{...ready,state:'unknown'},
  ])assert.throws(()=>readUploadAdmissionReply({receipt},call),err=>err.status===503);
  assert.throws(()=>readUploadAdmissionReply({receipt:{...ready,extra:true}},call),err=>err.status===503);
});

function bridge(get,{confirmCurrent=async()=>true,seal=async()=>ready}={}){
  return createR2ReceiptBridge({bucket:{get,put:async()=>assert.fail('reconciliation attempted a write')},
    reserve:async()=>assert.fail('reconciliation changed the reservation'),seal,confirmCurrent});
}

test('a missing object leaves the original request pending, and an unknown read never seals',async()=>{
  const noSeal=async()=>assert.fail('unverified object was sealed');
  assert.deepEqual(await bridge(async()=>null,{seal:noSeal}).reconcileExisting(actor,claim,signal()),pending);
  await assert.rejects(bridge(async()=>{throw new Error('network outcome unknown');},{seal:noSeal})
    .reconcileExisting(actor,claim,signal()),/network outcome unknown/);
  await assert.rejects(bridge(async key=>object(key,new Uint8Array([3,4,9])),{seal:noSeal})
    .reconcileExisting(actor,claim,signal()),err=>err.status===503);
  await assert.rejects(bridge(async key=>object('wrong/key'),{seal:noSeal})
    .reconcileExisting(actor,claim,signal()),err=>err.status===503);
});

test('verification uses the original immutable metadata and checks session both before read and before seal',async()=>{
  const observed=[];
  const resolve=bridge(async key=>object(key),{confirmCurrent:async candidate=>{
    assert.equal(candidate,actor);
    observed.push('check');
    return true;
  },seal:async command=>{
    observed.push('seal');
    assert.deepEqual({...command,nativeVersion:undefined},{uid:actor.uid,sid:actor.sid,siteId:actor.siteId,
      assetId:claim.id,requestId:claim.requestId,objectVersion:claim.objectVersion,kind:claim.kind,size:claim.size,sha256,nativeVersion:undefined});
    assert.match(command.nativeVersion,/^[a-f0-9-]{36}$/);
    return ready;
  }});
  assert.deepEqual(await resolve.reconcileExisting(actor,claim,signal()),{...ready,revision:undefined});
  assert.deepEqual(observed,['check','check','seal']);
  let checks=0;
  await assert.rejects(bridge(async key=>object(key),{confirmCurrent:async()=>++checks===1,
    seal:async()=>assert.fail('revoked session sealed')}).reconcileExisting(actor,claim,signal()),err=>err.status===403);
  await assert.rejects(resolve.reconcileExisting({...actor,siteId:randomUUID()},claim,signal()),err=>err.status===503);
});
