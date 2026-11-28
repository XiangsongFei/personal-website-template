import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createStandaloneStorageObserver} from '../lib/assets/standalone-observer.node.mjs';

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
