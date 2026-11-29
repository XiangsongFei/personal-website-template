import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {chmod,mkdtemp,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPostgrestOwnerControl} from '../lib/assets/owner-control.node.mjs';

test('real Unix wire retains actor scope and refuses an unrelated or duplicate native claim',async t=>{
  const dir=await mkdtemp(join(await realpath(tmpdir()),'s49-owner-'));
  const socketPath=join(dir,'rpc.sock');
  const [uid,sid,siteId,grantId,id,objectVersion,permitId,claimKey,authorizeVerifyKey,requestId,worker,workerSid,lease]=
    Array.from({length:13},randomUUID);
  const actorRecord={uid,sid,siteId,grantId};
  const upload={requestId,kind:'avatar',name:'肖像.png',size:120,digest:'a'.repeat(64),fingerprint:'b'.repeat(64)};
  const asset={id,objectVersion,permitId,claimKey,authorizeVerifyKey,requestId,siteId,kind:upload.kind,size:upload.size,sha256:upload.digest};
  const objectKey=[siteId,id,objectVersion+'.png'].join('/');
  const charged=[], calls=[];
  let replay=false, conflict=false;
  const server=createServer(async(req,res)=>{
    const data=[];
    for await(const chunk of req)data.push(chunk);
    const input=JSON.parse(Buffer.concat(data).toString('utf8'));
    calls.push({url:req.url,token:req.headers.authorization,profile:req.headers['content-profile']});
    res.setHeader('Content-Type','application/json');
    if(req.url==='/rpc/s49_file_authority')res.end(JSON.stringify(actorRecord));
    else if(req.url==='/rpc/s49_file_operation')res.end(JSON.stringify({requestId:input.operation_key,state:'pending',assetId:id}));
    else if(req.url==='/rpc/s49_prepare_upload')res.end(JSON.stringify(replay?{receipt:{requestId,state:'pending',assetId:id}}:{claim:asset}));
    else if(req.url==='/rpc/s49_claim_upload'&&!conflict)res.end(JSON.stringify({
      id:lease,uid:worker,sid:workerSid,traceId:input.trace_key,role:'authenticated',objectKey,
    }));
    else{res.statusCode=409;res.end(JSON.stringify({code:'PT409'}));}
  });
  server.listen(socketPath);
  await once(server,'listening');
  t.after(async()=>{
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await rm(dir,{recursive:true,force:true});
  });
  await chmod(socketPath,0o600);
  const api=createPostgrestOwnerControl({socketPath,admitRequest:name=>charged.push(name)});
  const owner=await api.authority(new Request('https://users.assets.example.invalid/api/files',{
    headers:{authorization:'Bearer ey.header.signature'},
  }));
  assert.deepEqual(owner,actorRecord);
  assert.equal(JSON.stringify(owner).includes('signature'),false);
  await api.confirmCurrent(owner);
  await assert.rejects(()=>api.lookup({...owner},requestId),{status:403});
  assert.deepEqual(await api.admitUpload(owner,upload),{claim:asset});
  const traceId=randomUUID();
  assert.deepEqual(await api.claimUpload(owner,asset,traceId),{
    id:lease,uid:worker,sid:workerSid,traceId,objectKey,role:'authenticated',
  });
  conflict=true;
  await assert.rejects(()=>api.claimUpload(owner,asset,traceId),{code:'ASSET_CONFLICT'});
  replay=true;
  assert.equal((await api.admitUpload(owner,upload)).receipt.state,'pending');
  assert.equal((await api.lookup(owner,requestId)).requestId,requestId);
  assert.equal(charged.length,calls.length);
  assert.ok(calls.every(call=>call.profile==='site_api'&&call.token==='Bearer ey.header.signature'));
  assert.deepEqual(charged,[
    's49_file_authority','s49_file_authority','s49_prepare_upload','s49_claim_upload','s49_claim_upload',
    's49_prepare_upload','s49_file_operation',
  ]);
});

test('only the exact witnessed create and verified lease can seal the original operation',async()=>{
  const {createVerifierControl}=await import('../lib/assets/verifier-control.node.mjs');
  const names=['uid','sid','siteId','id','objectVersion','permitId','requestId','authorizeVerifyKey'];
  const ids=Object.fromEntries(names.map(name=>[name,randomUUID()]));
  const actor={uid:ids.uid,sid:ids.sid,siteId:ids.siteId};
  const asset={...ids,kind:'avatar',size:120,sha256:'a'.repeat(64)};
  const role={bucket:'users-site-assets-private',role:'authenticated',allowed:true,sessionUser:'supabase_storage_admin',
    effectiveRole:'authenticated',uid:randomUUID(),sid:randomUUID(),objectKey:[ids.siteId,ids.id,ids.objectVersion+'.png'].join('/'),
    nativeVersion:randomUUID()};
  const create={...role,operation:'create',requestId:randomUUID(),leaseId:randomUUID(),committed:true,committedXid:'480',registryRole:'ecv_s49_storage_service'};
  const verify={...role,operation:'verify',requestId:randomUUID(),leaseId:randomUUID(),noCache:true};
  const calls=[];
  const verifier=createVerifierControl({execute(sql,args){
    calls.push({sql,args});
    if(sql.includes('s49_authorize_verify'))return [{result:{
      ...role,id:verify.leaseId,traceId:verify.requestId,
    }}];
    return [{result:{requestId:asset.requestId,state:'ready',assetId:asset.id}}];
  }});
  await assert.rejects(()=>verifier.sealReady(actor,asset,{}),{code:'NATIVE_STORAGE_UNPROVEN'});
  await verifier.authorizeVerify(actor,asset,create,verify.requestId);
  assert.throws(()=>verifier.proof({actor,asset,create,verify:{...verify,nativeVersion:randomUUID()}}),{code:'NATIVE_STORAGE_UNPROVEN'});
  const proof=verifier.proof({actor,asset,create,verify});
  assert.deepEqual(await verifier.sealReady(actor,asset,proof),{
    requestId:asset.requestId,state:'ready',assetId:asset.id,revision:undefined,
  });
  await assert.rejects(()=>verifier.sealReady(actor,asset,proof),{code:'NATIVE_STORAGE_UNPROVEN'});
  assert.equal(calls.length,2);
  assert.equal(calls[0].args[4],create.committedXid);
  assert.equal(calls[1].args[1],asset.requestId);
  assert.match(calls[1].args[6],/^[a-f0-9]{64}$/);
});
