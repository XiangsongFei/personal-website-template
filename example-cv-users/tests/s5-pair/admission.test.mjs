import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {createIdentityAdapter} from '../../lib/business/identity.mjs';
import {admissionReader,beforeRelease} from '../../scripts/s5/pair/admission.mjs';
import {restrictUploads} from '../../scripts/s5/pair/services.mjs';
import {pair} from './fixture.mjs';

function pilot(){
  const f=pair();
  const {scope,actor,admission}=f;
  const {uid,sid,grantId,siteId}=actor;
  const row={uid,sid,grantId,siteId,expiresAt:String(admission.expiresAt)};
  Object.assign(admission,scope.generation(siteId),{publishEnabled:true,workerVersion:scope.workerVersion});
  const read=admissionReader(scope,{lookup:async()=>admission,readGrant:async inputs=>{
    assert.deepEqual(inputs,[uid,siteId,sid,grantId]);
    return [row];
  }});
  return {...f,row,read,who:{uid,session_id:sid}};
}

test('independent grant lookup handles pg bigint strings and cannot extend a stale session',async()=>{
  const {read,actor,row}=pilot();
  const signal=AbortSignal.timeout(3000);
  assert.equal((await read(actor,signal)).expiresAt,Number(row.expiresAt));
  for(const value of ['0','invalid','9999999999999999',String(Date.now()-1)]){
    row.expiresAt=value;
    await assert.rejects(read(actor,signal));
  }
  row.expiresAt=Date.now()+1000;
  row.sid=id();
  await assert.rejects(read(actor,signal));
});

test('pause new publishes while preserving qualified withdrawal and original receipt reads',async()=>{
  const {scope,who,actor,admission,read}=pilot();
  const call={target:actor.siteId,view_key:'submit',command:{requestId:id(),action:'publish',sourceVersionId:id(),publicationRevision:2}};
  const check=()=>beforeRelease(scope,who,call,read,AbortSignal.timeout(3000));
  await check();
  admission.publishEnabled=false;
  await assert.rejects(check);
  call.view_key='receipt';
  await check();
  call.view_key='submit';
  call.command={requestId:id(),action:'withdraw',sourceVersionId:null,publicationRevision:2};
  await check();
  call.target=scope.sites[1].siteId;
  await assert.rejects(check);
});

test('check admission before upload prepare or pending receipt recovery without requiring a lease',async()=>{
  const {actor,read,scope,admission}=pilot();
  const issuer='https://'+scope.target+'.supabase.co/auth/v1';
  const identity=createIdentityAdapter({issuer,auth:{async verifyTokenAndUser(){
    return {data:{claims:{iss:issuer,sub:actor.uid,session_id:actor.sid,aud:'authenticated',role:'authenticated',
      exp:Math.floor(Date.now()/1000)+30,is_anonymous:false,amr:[{method:'password'}]},
      user:{id:actor.uid,is_anonymous:false,email_confirmed_at:'2026-01-01T00:00:00Z'}}};
  }}});
  const calls=[];
  const run=restrictUploads(scope,identity,read,request=>calls.push(request.method));
  const request=method=>new Request('https://upload.example.test/api/files/'+(method==='POST'?'upload':'operations/'+id()),
    {method,headers:{authorization:'Bearer local.fixture.only'}});
  for(const method of ['POST','GET']){
    admission.active=true;
    await run(request(method));
    admission.active=false;
    await assert.rejects(run(request(method)));
  }
  assert.deepEqual(calls,['POST','GET']);
});
