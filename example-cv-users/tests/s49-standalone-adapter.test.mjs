// Synthetic rehearsal of the assembled adapter. Actual loopback and Unix
// HTTP connections exercise the wire and evidence readers. Neither backend
// stands in as evidence for the authorized native acceptance run.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {appendFile,chmod,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createStandaloneAssetAdapter} from '../lib/assets/standalone-adapter.node.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {createS49Budget} from '../scripts/s49/budget.mjs';
import {s49BindingManifest} from '../scripts/s49/binding-manifest.mjs';
import {openS49Browser} from '../scripts/s49/browser.mjs';
import {browserFileAuth,firstPngAcceptance} from '../scripts/s49/first-png.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';

const bucket='users-site-assets-private';
const ownerSite=()=>({uid:randomUUID(),sid:randomUUID(),siteId:randomUUID(),grantId:randomUUID()});
const bytes=async req=>{
  const data=[];
  for await(const part of req)data.push(part);
  return Buffer.concat(data);
};

const browserRehearsal=process.env.S49_ASSEMBLED_BROWSER==='1';

async function exerciseAssembly(t,{lostSeal,batchedReads=false}){
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-wire-'));
  const socketPath=join(root,'rpc.sock'), postgresLog=join(root,'postgres.json'), storageLog=join(root,'storage.json');
  const owner=ownerSite(), bob=ownerSite(), worker=ownerSite();
  let ownerToken='synthetic.owner.token';
  const bobToken='synthetic.bob.token', workerToken='synthetic.worker.token';
  const budget=createS49Budget();
  const traces=new Map(), calls=[], preflight=[];
  const nativeWitness=[], observations={};
  let staged,committed,ready,receipt,referenceReceipt,first,sealProofHash,creates=0,reads=0;
  const objectKey=()=>[owner.siteId,staged.id,staged.objectVersion+'.png'].join('/');
  const lease=(trace,operation,actor)=>{
    const id=randomUUID();
    traces.set(trace,{operation,actor,id});
    return {id,uid:actor.uid,sid:actor.sid,role:'authenticated',traceId:trace,objectKey:objectKey(),
      ...(operation==='create'?{}:{nativeVersion:committed.version})};
  };

  const rpc=createServer(async(req,res)=>{
    const actor=req.headers.authorization==='Bearer '+ownerToken?owner:
      req.headers.authorization==='Bearer '+bobToken?bob:null;
    const input=JSON.parse((await bytes(req)).toString('utf8'));
    const send=(value,status=200)=>{
      res.writeHead(status,{'content-type':'application/json'});
      res.end(JSON.stringify(value));
    };
    if(!actor)return send({code:'42501'},403);
    if(req.url==='/rpc/s49_file_authority')return send(actor);
    if(req.url==='/rpc/s49_file_catalog'||req.url==='/rpc/s49_catalog_context'){
      const selected=actor===owner&&referenceReceipt;
      const catalog={siteId:actor.siteId,projectIds:[],references:selected?{avatar:selected.assetId}:{},revision:selected?1:0,
        capabilities:{png:true,pdf:true},files:actor===owner&&ready?[ready]:[]};
      return send(req.url==='/rpc/s49_catalog_context'?{authority:actor,catalog}:catalog);
    }
    if(req.url==='/rpc/s49_file_operation')return send(actor===owner&&input.operation_key===staged?.requestId?
      receipt??{requestId:staged.requestId,state:'pending',assetId:staged.id}:{requestId:input.operation_key,state:'unknown'});
    if(actor!==owner)return send({code:'PT404'},404);
    if(req.url==='/rpc/s49_prepare_upload'){
      if(staged)return send({receipt});
      staged={requestId:input.operation_key,id:randomUUID(),objectVersion:randomUUID(),permitId:randomUUID(),
        claimKey:randomUUID(),authorizeVerifyKey:randomUUID(),siteId:owner.siteId,kind:input.kind_arg,
        size:input.size_arg,sha256:input.digest_arg,name:input.display_arg};
      return send({claim:staged});
    }
    if(req.url==='/rpc/s49_claim_upload'){
      assert.equal(input.permit_key,staged.permitId);
      assert.equal(input.operation_key,staged.claimKey);
      return send(lease(input.trace_key,'create',worker));
    }
    if(!ready)return send({code:'PT404'},404);
    if(req.url==='/rpc/s49_content_context'){
      assert.equal(input.asset_key,ready.id);
      return send({authority:actor,asset:ready,lease:lease(input.trace_key,'read',owner)});
    }
    if(req.url==='/rpc/s49_file_ready')return send(ready);
    if(req.url==='/rpc/s49_file_reference'){
      assert.equal(input.slot_arg,'avatar');
      assert.equal(input.basis,0);
      assert.equal(input.desired,ready.id);
      assert.equal(referenceReceipt,undefined);
      referenceReceipt={requestId:input.operation_key,state:'ready',assetId:ready.id,revision:1};
      return send(referenceReceipt);
    }
    if(req.url==='/rpc/s49_file_read_lease')return send(lease(input.trace_key,'read',owner));
    return send({code:'42501'},403);
  });
  const storage=createServer(async(req,res)=>{
    const trace=req.headers['sb-request-id'], current=traces.get(trace);
    const isCreate=req.method==='POST';
    const token=current?.actor===worker?workerToken:ownerToken;
    if(!current||req.headers.authorization!=='Bearer '+token||isCreate!==(current.operation==='create')){
      res.writeHead(403);res.end();return;
    }
    const path='/object/'+(isCreate?'':'authenticated/')+bucket+'/'+objectKey();
    assert.equal(req.url,path+(isCreate?'':'?versionId='+committed.version));
    const body=isCreate?await bytes(req):committed.bytes;
    if(isCreate){
      assert.equal(req.headers['x-upsert'],'false');
      assert.equal(committed,undefined);
      committed={bytes:body,version:randomUUID(),ownerUid:worker.uid,xmin:'632',committedXid:'632'};
      creates++;
    }else reads++;
    const row={trace,action:current.operation,key:objectKey(),bucket,version:isCreate?null:committed.version,
      uid:current.actor.uid,sid:current.actor.sid,sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',
      xid:isCreate?committed.committedXid:null};
    const log=message=>appendFile(postgresLog,JSON.stringify({
      error_severity:'LOG',user:'supabase_storage_admin',dbname:'ecv_s49_r02',message,
    })+'\n');
    await log('S49_NATIVE_SCOPE '+JSON.stringify(row));
    if(isCreate)await log('S49_NATIVE_REGISTRY '+JSON.stringify({
      ...row,version:committed.version,effectiveRole:'ecv_s49_storage_service',
    }));
    const status=isCreate?201:200;
    await appendFile(storageLog,JSON.stringify({type:'request',tenantId:'s49-wire',sbReqId:trace,reqId:randomUUID(),
      req:{method:req.method,url:req.url},res:{statusCode:status},role:'authenticated',owner:current.actor.uid,
      operation:isCreate?'storage.object.upload':'storage.object.get_authenticated'})+'\n');
    res.writeHead(status,{'content-type':'image/png','content-length':body.length});
    res.end(body);
  });

  rpc.listen(socketPath); storage.listen(0,'127.0.0.1');
  await Promise.all([once(rpc,'listening'),once(storage,'listening')]);
  t.after(async()=>{
    await Promise.all([rpc,storage].map(server=>new Promise(resolve=>server.close(resolve))));
    await rm(root,{recursive:true,force:true});
  });
  await chmod(socketPath,0o600);
  const storageOrigin='http://127.0.0.1:'+storage.address().port;
  const adapter=createStandaloneAssetAdapter({
    socketPath,storageOrigin,publishableKey:'sb_publishable_S49_SYNTHETIC',tenant:'s49-wire',storageLog,postgresLog,
    batchedReads,
    worker:{uid:worker.uid,sid:worker.sid,withCredential:fn=>fn(workerToken)},
    admitPostgrestRequest(name){
      calls.push(name);
      budget.http('postgrest',name,...(name==='s49_prepare_upload'?['workerPermits']:[]));
    },
    sendStorageRequest(url,options){
      const create=options.method==='POST';
      budget.http('storage',create?'create':'versioned_read',create?'storageCreates':'storageOwnerReadsAndVerifierReads');
      return fetch(url,options);
    },
    observeNativeWitness:record=>nativeWitness.push(record),
    async beforeNativeCreate({actor,asset,lease:claimed}){
      assert.equal(creates,0);
      assert.deepEqual(actor,owner);
      assert.equal(asset.requestId,staged.requestId);
      assert.equal(asset.sha256,staged.sha256);
      assert.equal(claimed.objectKey,objectKey());
      assert.equal(claimed.uid,worker.uid);
      assert.equal(claimed.withCredential,undefined);
      preflight.push(claimed.traceId);
      await first?.beforeCreate({actor,asset,lease:claimed});
    },
    readOnlyQuery(sql,args){
      assert.match(sql,/pg_xact_status/);
      assert.deepEqual(args,[bucket,objectKey(),committed.version,committed.committedXid]);
      return [committed];
    },
    executeVerifier(sql,args){
      if(sql.includes('s49_authorize_verify')){
        assert.deepEqual(args.slice(0,2),[staged.permitId,staged.authorizeVerifyKey]);
        assert.equal(args[3],committed.version);
        assert.equal(args[4],committed.committedXid);
        return [{result:lease(args[5],'verify',worker)}];
      }
      assert.match(sql,/s49_seal_verified_file/);
      assert.equal(args[2],[...traces].find(([,entry])=>entry.operation==='verify')[0]);
      assert.equal(args[3],committed.version);
      assert.equal(args[4],staged.size);
      assert.equal(args[5],staged.sha256);
      assert.match(args[6],/^[a-f0-9]{64}$/);
      assert.notEqual(args[6],staged.sha256);
      sealProofHash=args[6];
      ready={...staged,state:'ready',nativeVersion:committed.version};
      receipt={requestId:args[1],assetId:staged.id,state:'ready'};
      if(lostSeal)throw Error('synthetic response lost after seal');
      return [{result:receipt}];
    },
  });
  const request=(path,token,options={})=>adapter(new Request('https://users.assets.example.invalid/api/files'+path,
    {...options,headers:{Authorization:'Bearer '+token,...options.headers}}));
  let requestId;
  if(browserRehearsal){
    const syntheticAuth=await realAuthority();
    const dispatch=[],http=[];
    const users=await openS49UsersWorker({root,budget,recordHttp:entry=>http.push(entry),recordDispatched:entry=>dispatch.push(entry),auth:{
      publishableKey:TEST_KEY,
      async fromWorker(message){
        const url=new URL(message.url);
        const login=url.pathname.endsWith('/token')&&url.search==='?grant_type=password';
        budget.http('auth',login?'password':url.pathname.endsWith('/user')?'user':'jwks',...(login?['passwordLogins']:[]));
        const answer=await syntheticAuth.fetch(message);
        if(login&&answer.ok){
          const response=await answer.clone().json();
          ownerToken=response.access_token;
          owner.uid=response.user.id;
          owner.sid=JSON.parse(Buffer.from(ownerToken.split('.')[1],'base64url')).session_id;
        }
        return answer;
      },
    }});
    let browser;
    try{
      users.bindAssets(adapter);
      browser=await openS49Browser({kind:'chrome',origin:users.origin,evidence:process.env.S49_EVIDENCE});
      await browser.login({email:'user-a@example.invalid',password:TEST_PASSWORD});
      if(!lostSeal){
        first=firstPngAcceptance({origin:users.origin,readOnly:observeFixtureDb,budget,
          saveEvidence:(name,value)=>{observations[name]=value;},workerUid:worker.uid,nativeWitness,
          screenshotPrefix:'assembled-synthetic'});
        first.setOwner(owner,await browserFileAuth(users.origin,browser));
        await first.openDirectory(browser);
        const result=await first.run(browser);
        requestId=result.request;
        assert.deepEqual(result,{asset:staged.id,request:staged.requestId,nativeVersion:committed.version});
        assert.equal(observations.firstPngChromeDisplayed,true);
        assert.equal(observations.firstPngChromeRefresh,true);
        assert.deepEqual(observations.firstPngUploadReceipt,receipt);
        assert.equal(observations.firstPngCommitted.contentHash,staged.sha256);
        assert.equal(observations.firstPngCommitted.sealProofHash,sealProofHash);
        assert.equal(observations.firstPngPendingHttp.status,404);
        assert.equal(dispatch.length,1);
        assert.equal(budget.snapshot().used.storageCreates,1);
        assert.equal(budget.snapshot().used.operationEntrances,2);
        const contentReads=http.filter(entry=>entry.route==='file_content'&&entry.status===200);
        assert.ok(contentReads.length>=3&&contentReads.every(entry=>entry.noStore));
      }else{
        await browser.native.navigate('/dashboard/files');
        await browser.attach('上传头像',fixturePng,'portrait.png','image/png','avatar');
        await browser.ready('return document.body.textContent.includes("结果待核对，请勿重新提交")');
        assert.equal(dispatch.length,1);
        requestId=dispatch[0].key;
        assert.equal(requestId,staged.requestId);
        await browser.native.navigate('/dashboard/files');
        await browser.ready('return document.body.textContent.includes("结果待核对，请勿重新提交")');
        await browser.exec('([...document.querySelectorAll("button")].find(e=>e.textContent==="核对原操作")).click()');
        await browser.ready('return !document.body.textContent.includes("核对原操作")&&document.body.textContent.includes("portrait.png")');
        await browser.screenshot('assembled-synthetic-png-original-key');
        assert.equal(dispatch.length,1);
        assert.ok(http.some(row=>row.route==='file_upload'&&row.status===503&&row.noStore));
        assert.ok(http.some(row=>row.route==='file_original'&&row.status===200&&row.noStore));
        assert.equal(budget.snapshot().used.storageCreates,1);
        assert.equal(budget.snapshot().used.operationEntrances,1);
      }
    }finally{
      try{await browser?.close();}finally{assert.equal(await users.close(),true);}
    }
  }else{
    requestId=randomUUID();
    const upload=await request('/upload',ownerToken,{method:'POST',body:fixturePng,headers:{
      'content-type':'image/png','x-asset-kind':'avatar','x-asset-name':'portrait.png','x-request-id':requestId,
    }});
    assert.equal(upload.status,503);
    assert.deepEqual(await upload.json(),{requestId,state:'unknown'});
  }
  const options={method:'POST',body:fixturePng,headers:{
    'content-type':'image/png','x-asset-kind':'avatar','x-asset-name':'portrait.png','x-request-id':requestId,
  }};
  assert.equal(creates,1);
  assert.deepEqual(await (await request('/operations/'+requestId,ownerToken)).json(),receipt);
  const readStart=calls.length;
  const body=await request('/'+staged.id+'/content',ownerToken);
  assert.equal(body.status,200);
  assert.deepEqual(Buffer.from(await body.arrayBuffer()),fixturePng);
  if(batchedReads)assert.deepEqual(calls.slice(readStart),['s49_content_context','s49_file_authority']);
  assert.equal((await request('/'+staged.id+'/content',bobToken)).status,404);
  assert.equal((await (await request('/operations/'+requestId,bobToken)).json()).state,'unknown');
  assert.equal((await request('/upload',ownerToken,options)).status,200);
  assert.equal(creates,1);
  if(lostSeal)assert.equal(reads,2);
  assert.equal(calls.filter(name=>name==='s49_claim_upload').length,1);
  assert.equal(preflight.length,1);
  return {created:creates,budget:budget.snapshot(),observations};

  function observeFixtureDb(sql){
    const create=[...traces].find(([,row])=>row.operation==='create');
    assert.ok(create&&(sql.includes(staged.requestId)||sql.includes(staged.permitId)));
    const [trace,createLease]=create;
    if(sql.includes("'committedCommands'")){
      assert.equal(committed,undefined);
      assert.match(sql,/pg_xact_status/);
      return JSON.stringify({
        request:staged.requestId,site:owner.siteId,actor:owner.uid,session:owner.sid,grant:owner.grantId,
        asset:staged.id,version:staged.objectVersion,hash:staged.sha256,size:staged.size,
        permit:staged.permitId,claim:staged.claimKey,verify:staged.authorizeVerifyKey,lease:createLease.id,trace,
        committedCommands:2,pending:true,receipted:false,objects:0,
      });
    }
    assert.match(sql,/'contentHash',f[.]sha256/);
    assert.match(sql,/'sealProofHash',ready[.]verifier_sha256/);
    assert.equal(referenceReceipt.assetId,staged.id);
    assert.equal(receipt.state,'ready');
    const contentHash=createHash('sha256').update(committed.bytes).digest('hex');
    assert.equal(contentHash,staged.sha256);
    assert.notEqual(contentHash,sealProofHash);
    return JSON.stringify({
      nativeVersion:committed.version,verifiedVersion:ready.nativeVersion,contentHash,sealProofHash,
      committedObjectXid:committed.committedXid,registryXmin:committed.xmin,nativeCommitStatus:'committed',
      objectOwner:committed.ownerUid,metaSize:committed.bytes.length,metaMime:'image/png',receipt:receipt.state,
      keys:{prepare:staged.requestId,claim:staged.claimKey,'authorize-verify':staged.authorizeVerifyKey},
      ownReference:referenceReceipt.revision,otherReferences:0,
    });
  }
}

test('assembled PNG path checks original-key recovery and the full Chrome driver when enabled',async t=>{
  const lost=await exerciseAssembly(t,{lostSeal:true});
  if(!browserRehearsal)return;
  const completed=await exerciseAssembly(t,{lostSeal:false});
  if(process.env.S49_EVIDENCE){
    await writeFile(join(process.env.S49_EVIDENCE,'receipt.json'),JSON.stringify({
      result:'ASSEMBLED_PNG_SYNTHETIC_PASS',binding:s49BindingManifest(),budget:lost.budget,
      created:lost.created,replayedOriginal:true,
      firstPngDriver:{
        created:completed.created,
        chromeRefresh:completed.observations.firstPngChromeRefresh,
        contentHash:completed.observations.firstPngCommitted.contentHash,
        sealProofHash:completed.observations.firstPngCommitted.sealProofHash,
        budget:completed.budget,
      },
    },null,2)+'\n',{flag:'wx',mode:0o600});
  }
});

test('batched Owner read preserves the version lease and post-read qualification',async t=>{
  await exerciseAssembly(t,{lostSeal:true,batchedReads:true});
});
