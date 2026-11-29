import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createStandaloneStorageObserver} from '../lib/assets/standalone-observer.node.mjs';
import {storageServiceAclReady} from '../scripts/s49/closed-policy-catalog.mjs';

test('Storage preflight requires the separate stock service role ACL as well as the caller policy',()=>{
  const ready={role:'ecv_s49_storage_service',scopeBound:true,schemaUsage:true,bucketMetadata:true,
    bucketLock:true,registryRead:true,registryInsert:true,registryLock:true};
  assert.equal(storageServiceAclReady(ready),true);
  assert.equal(storageServiceAclReady(undefined),false);
  assert.equal(storageServiceAclReady({...ready,role:'authenticated'}),false);
  for(const key of Object.keys(ready).filter(key=>key!=='role')){
    assert.equal(storageServiceAclReady({...ready,[key]:false}),false,key);
  }
});

test('Standalone Storage observation needs matching native routing and independent database proof',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'s49-observer-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const logPath=join(directory,'storage.log'), tenant='s49-standalone';
  const requestId=randomUUID(), leaseId=randomUUID(), nativeVersion=randomUUID(), uid=randomUUID();
  const objectKey=Array.from({length:3},randomUUID).join('/')+'.png';
  const context={requestId,operation:'verify',objectKey,nativeVersion,leaseId};
  const witness={...context,uid,sid:randomUUID(),bucket:'users-site-assets-private',role:'authenticated',
    sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',allowed:true,noCache:true};
  const event={type:'request',sbReqId:requestId,tenantId:tenant,reqId:'req-position',
    req:{method:'GET',url:'/object/authenticated/users-site-assets-private/'+objectKey+'?versionId='+nativeVersion},
    res:{statusCode:200},operation:'storage.object.get_authenticated',owner:uid,role:'authenticated'};
  let proof=witness;
  const observe=createStandaloneStorageObserver({logPath,tenant,readDatabaseWitness:()=>proof});
  const log=event=>writeFile(logPath,JSON.stringify(event)+'\n',{mode:0o600});
  await log(event);
  assert.deepEqual(await observe(context),witness);
  proof={...witness,nativeVersion:randomUUID()};
  await assert.rejects(()=>observe(context),{code:'NATIVE_STORAGE_UNPROVEN'});
  proof=null;
  await assert.rejects(()=>observe(context),{code:'NATIVE_STORAGE_UNPROVEN'});
  proof=witness;
  await log({...event,res:{statusCode:304}});
  await assert.rejects(()=>observe(context),{code:'NATIVE_STORAGE_UNPROVEN'});
  await log({...event,role:'service_role'});
  await assert.rejects(()=>observe(context),{code:'NATIVE_STORAGE_UNPROVEN'});
  await log({...event,req:{method:'GET',url:event.req.url.split('?')[0]}});
  await assert.rejects(()=>observe(context),{code:'NATIVE_STORAGE_UNPROVEN'});
});

test('PostgreSQL witness matches the committed create XID and reads the policy-selected GET version',async t=>{
  const {createPostgresNativeWitness}=await import('../lib/assets/postgres-native-witness.node.mjs');
  const directory=await mkdtemp(join(tmpdir(),'s49-pg-observer-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const logPath=join(directory,'postgres.json');
  const requestId=randomUUID(), leaseId=randomUUID(), nativeVersion=randomUUID(), uid=randomUUID(), sid=randomUUID();
  const objectKey=Array.from({length:3},randomUUID).join('/')+'.png';
  const create={requestId,operation:'create',objectKey,leaseId};
  const initialXid='480', committedXid='4294967841'; // XID epoch 1 and xmin 545
  const input={trace:requestId,key:objectKey,bucket:'users-site-assets-private',uid,sid,
    sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',action:'create',version:null};
  const entry=(row,extra={})=>JSON.stringify({error_severity:'LOG',user:'supabase_storage_admin',dbname:'ecv_s49_r02',
    message:'S49_NATIVE_SCOPE '+JSON.stringify(row),...extra});
  const uploadLog=entry({...input,xid:initialXid})+'\n'+entry({...input,xid:committedXid})+'\n';
  await writeFile(logPath,uploadLog,{mode:0o600});
  let rows=[{version:nativeVersion,ownerUid:uid,xmin:'545',committedXid}];
  let queries=0;
  const observe=createPostgresNativeWitness({logPath,readOnlyQuery(sql,args){
    queries++;
    assert.match(sql,/transaction_read_only/);
    assert.match(sql,/pg_xact_status/);
    assert.deepEqual(args,[input.bucket,objectKey,[initialXid,committedXid]]);
    return rows;
  }});
  const proof=await observe(create);
  assert.equal(proof.committed,true);
  assert.equal(proof.committedXid,committedXid);
  assert.equal(proof.nativeVersion,nativeVersion);
  rows=[{...rows[0],xmin:'480'}];
  await assert.rejects(()=>observe(create),{code:'NATIVE_STORAGE_UNPROVEN'});
  rows=[];
  await assert.rejects(()=>observe(create),{code:'NATIVE_STORAGE_UNPROVEN'});
  const read={...create,operation:'verify',nativeVersion};
  const readEvent={...input,action:'verify',xid:null,version:nativeVersion};
  await writeFile(logPath,entry(readEvent)+'\n');
  assert.equal((await observe(read)).noCache,true);
  assert.equal(queries,3);
  await writeFile(logPath,entry({...readEvent,effectiveRole:'service_role'})+'\n');
  await assert.rejects(()=>observe(read),{code:'NATIVE_STORAGE_UNPROVEN'});
  await writeFile(logPath,entry({...readEvent,version:randomUUID()})+'\n');
  await assert.rejects(()=>observe(read),{code:'NATIVE_STORAGE_UNPROVEN'});
});
