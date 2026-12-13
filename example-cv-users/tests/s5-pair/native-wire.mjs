// Network-none only. The real J6 bindings talk to synthetic Unix RPC and
// loopback Storage peers. No database, GoTrue, or stock server is launched.
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID as id,sign} from 'node:crypto';
import {once} from 'node:events';
import {chmod,mkdir,mkdtemp,readFile,readdir,rm,unlink} from 'node:fs/promises';
import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {issuer} from '../../scripts/j1-a/sql.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from '../../scripts/j6/native-target.mjs';
import {label} from '../../scripts/s5/pair/window.mjs';
import {nativePair,nativeFiles} from '../../scripts/s5/pair/native.mjs';
import {openPublicationReceiver} from '../../scripts/s411/outbox-receiver.mjs';
import {nativeObservation} from '../../scripts/s5/pair/native-observation.mjs';
import {deliverNativeRevision,nativeMappings,nativeRelease,nativeVisitors} from '../../scripts/s5/pair/native-release.mjs';
import {nativeJournal} from '../../scripts/s5/pair/custody.mjs';
import {runtime} from '../runtime.mjs';
import {TEST_KEY,TEST_ORIGIN} from '../auth-fixture.mjs';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {pair} from './fixture.mjs';

async function setup(t){
  assert.ok(Object.values(networkInterfaces()).flat().every(i=>i.internal),'network-none required');
  const run='j6-b-'+randomBytes(8).toString('hex');
  const {root,restSocket:socketPath}=j6NativeTarget(run);
  await mkdir(root,{mode:0o700});
  const audit=await mkdtemp('/tmp/audit-'),vault=await mkdtemp('/tmp/vault-');
  t.after(()=>Promise.all([root,audit,vault].map(path=>rm(path,{recursive:true}))));
  const inputs=j6aSourceInputs(run);
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk={...publicKey.export({format:'jwk'}),kid:run+'-source',alg:'ES256',use:'sig'};
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const now=Date.now(),exp=Math.floor(now/1000)+180;
  function account(slot){
    const uid=inputs.accounts[slot].uid,sid=id();
    const data=encode({alg:'ES256',kid:jwk.kid})+'.'+encode({sub:uid,session_id:sid,iss:issuer,
      aud:'authenticated',role:'authenticated',is_anonymous:false,exp});
    return {uid,sid,token:data+'.'+sign('sha256',Buffer.from(data),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
  }
  const owners=['alice','bob'].map(slot=>({...account(slot),slot,siteId:id(),slug:'s49-acceptance-'+slot,
    grantId:id(),siteRequest:inputs.siteKeys[slot],proofId:inputs.sourceProofIds[slot]}));
  const worker=account('worker');
  const qualification={owners,worker,workerToken:worker.token,mediaReader:account('media-reader'),socketPath,
    ownerTokens:owners.map(o=>o.token),grantDeadline:exp,observation:{gatesClosed:true,sites:2,receipts:2,liveSessions:4,
      rows:owners.map(o=>({...o,siteCommit:'committed',registerCommit:'committed',grantCommit:'committed',
        owner:true,originalReceipt:true,proofBound:true}))}};
  const config={run,qualification,from:now-10000,until:now+60000,workerVersion:id(),windowId:id()};
  const raw=nativePair(config);
  const rows=raw.sites.map(({ownerId,siteId,hostname})=>({ownerId,siteId,hostname,ready:true,domainId:id(),
    verifiedAt:new Date(now).toISOString().replace('Z','123Z')}));
  const identity=label(id());
  const scope=await nativeMappings(raw,{identity,observe(sql){
    assert.match(sql,/BEGIN READ ONLY/);assert.ok(sql.includes(identity));assert.ok(sql.includes(run));
    return JSON.stringify(rows);
  }});
  const journal=await nativeJournal(scope,audit,vault);
  const [a,b]=scope.sites;
  return {scope,a,b,config,identity,rows,qualification,jwk,raw,journal,audit,vault,inputs,root};
}

test('qualified J6-B only, J4 closed startup, per-host registration and irreversible local stop',async t=>{
  const {scope,a,b,config,identity,rows,raw,journal,inputs,qualification,jwk,root,audit}=await setup(t);
  assert.throws(()=>nativePair({...config,run:'isolated-users'}));
  const wrong=structuredClone(config);
  wrong.qualification.observation.rows[0].grantCommit='unknown';
  assert.throws(()=>nativePair(wrong));
  await assert.rejects(nativeMappings(raw,{identity,observe:()=>JSON.stringify([rows[0],rows[0]])}));
  await assert.rejects(nativeJournal(scope,audit,audit));
  const never=()=>assert.fail('no backend before approval');
  const files=nativeFiles(raw,{qualification,run:config.run,runId:inputs.sourceRunId,publicKey:jwk,
    foundation:{identity,database:'ecv_s49_r02',target:{root,socket:root+'/pgsock',data:root+'/pg',port:55477,
      restSocket:qualification.socketPath,queryDatabase:never},stage:{cwd:root+'/stock-storage',
      entry:root+'/stock-storage/dist/start/server.js',node:root+'/stock-storage/toolchain/node-v26.13.1-darwin-arm64/bin/node'}},
    persist:never,readHttp:never,credentialFor:never,freeze:never,take:never},never,journal);
  assert.throws(()=>files.openPublicRead(),/PILOT_SCOPE/);
  await assert.rejects(files.handle(new Request('https://users.assets.example.invalid/api/files/upload',{
    method:'POST',headers:{authorization:'Bearer '+qualification.ownerTokens[0],'x-asset-kind':'pdf-en'}})),/PILOT_SCOPE/);
  const first=scope.registration(a.siteId),other=scope.registration(b.siteId);
  await journal.register(first);
  await assert.rejects(journal.register(first),{code:'EEXIST'});
  await assert.rejects(journal.enabled(b.siteId),{code:'ENOENT'});
  await journal.register(other);
  await assert.rejects(journal.stop({...first,verifiedAt:other.verifiedAt.replace('123Z','124Z')}));
  await assert.rejects(journal.stop({...first,siteId:b.siteId}));
  await journal.stop(first);
  assert.equal(await journal.enabled(a.siteId),false);
  assert.equal(await journal.enabled(b.siteId),true);
  await assert.rejects(journal.register(first),{code:'EEXIST'});
});

test('stock J6 dispatch, lost reply, independent receipt, fence before withdrawal and Bob isolation',async t=>{
  const {scope,a,b,qualification,jwk,journal,audit,vault,root,identity}=await setup(t);
  const receiver=await openPublicationReceiver({root,journal:vault,take:()=>{}});
  t.after(()=>receiver.close());
  for(const site of [a,b])await journal.register(scope.registration(site.siteId));
  const publish={action:'publish',sourceVersionId:id(),requestId:j6aSceneId(scope.target,'release/publish'),publicationRevision:0};
  const withdraw={action:'withdraw',sourceVersionId:null,requestId:j6aSceneId(scope.target,'release/withdraw'),publicationRevision:1};
  const snapshotId=id(),received=[],events=[],observations=new Map();
  function observation(command){
    const pointer={snapshotId:command.action==='publish'?snapshotId:null,revision:command.publicationRevision+1};
    const receipt={site_id:a.siteId,changed:true,requestId:command.requestId,digest:label(command.requestId),pointer};
    return {eventId:id(),state:'pending',receipt};
  }
  const projection={...pair().release,siteId:a.siteId,origin:'https://'+a.hostname,snapshotId,publicationRevision:1};
  const [file]=projection.snapshot.material.files;
  projection.snapshot={
    basis:{siteId:a.siteId,introduction:1,sections:Object.fromEntries(textSections.map(name=>[name,1])),
      appearance:1,methodPairs:0,files:1},
    material:{introduction:{schema_version:1,entries:[{id:id(),position:0,translations:{zh:'测试',en:'Test'}}]},
      sections:Object.fromEntries(textSections.map(name=>[name,sampleText(name)])),
      appearance:defaultPreviewAppearance,methodPairs:[],files:[file]},
  };
  const objectPath=[a.siteId,file.assetId,file.objectVersion+'.png'].join('/');
  const media=[],http=[];
  const stock=createServer((req,res)=>{
    assert.equal(req.url,'/object/authenticated/users-site-assets-private/'+objectPath+'?versionId='+file.nativeVersion);
    assert.equal(req.headers.authorization,'Bearer '+qualification.mediaReader.token);
    http.push(req.headers['sb-request-id']);
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':fixturePng.length});
    res.end(fixturePng);
  });
  stock.listen(19555,'127.0.0.1');await once(stock,'listening');
  t.after(()=>new Promise((resolve,reject)=>stock.close(err=>err?reject(err):resolve())));
  const rpc=createServer(async(req,res)=>{
    const parts=[];
    for await(const part of req)parts.push(part);
    const args=JSON.parse(Buffer.concat(parts));
    if(req.url==='/rpc/j6_public_image_lease'){
      assert.equal(req.headers.authorization,'Bearer '+qualification.mediaReader.token);
      assert.equal(args.target,a.siteId);
      assert.equal(args.native_version,file.nativeVersion);
      res.end(JSON.stringify({traceId:args.trace_id,objectPath,version:file.nativeVersion,expiresAt:Date.now()+3000}));
      return;
    }
    assert.equal(req.url,'/rpc/j6_owner_release');
    const {target,command,view_key:view}=args;
    const site=scope.select(target);
    assert.equal(req.headers.authorization,'Bearer '+qualification.ownerTokens[site.slot-1]);
    if(view==='status'){
      res.end(JSON.stringify({siteId:target,snapshotId:null,sourceVersionId:null,revision:0,verifiedOrigin:'https://'+site.hostname}));
      return;
    }
    assert.equal(target,a.siteId);
    if(view==='submit')observations.set(command.requestId,observation(command));
    received.push(view);
    if(view==='submit'&&command.action==='publish'){res.destroy();return;}
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({state:'confirmed',receipt:observations.get(command.requestId).receipt}));
  });
  rpc.listen(qualification.socketPath);await once(rpc,'listening');
  t.after(()=>new Promise((resolve,reject)=>rpc.close(err=>err?reject(err):resolve())));
  await chmod(qualification.socketPath,0o600);
  let allow=false;
  const {readAdmission,observeRelease}=nativeObservation(scope,{identity,lookup(windowId,slot){
    const site=scope.sites[slot-1];
    return {uid:site.ownerId,sid:site.sid,siteId:site.siteId,target:scope.target,grantId:site.grantId,slot,
      active:true,approvedUntil:scope.until,windowId,publishEnabled:allow,workerVersion:scope.workerVersion,
      ...scope.generation(site.siteId)};
  },observe(sql){
    assert.ok(sql.includes(identity)&&sql.includes('BEGIN READ ONLY'));
    if(sql.includes('j6-public-release-v1')){
      const id=[...observations.keys()].find(uuid=>sql.includes(uuid));
      return JSON.stringify([observations.get(id)]);
    }
    const site=scope.sites.find(s=>sql.includes(s.grantId));
    return JSON.stringify([{uid:site.ownerId,sid:site.sid,siteId:site.siteId,grantId:site.grantId,expiresAt:scope.until}]);
  }});
  const service=nativeRelease(scope,{qualification,jwk,journal,readAdmission,
    plan:[publish,withdraw].map(command=>({siteId:a.siteId,command})),take(count){assert.ok(count.binding||count.rpc);},
    record:event=>{
      assert.equal(event.sid,undefined);
      assert.equal(event.sessionDigest,label(a.sid));
      events.push(event.state);
    },observeRelease});
  const body=(command,view_key)=>({target:a.siteId,command,view_key});
  const call=(command,view='submit',index=0)=>service.fetch(new Request('https://users.j6-owner-release.example.invalid/rpc/j6_owner_release',
    {method:'POST',headers:{authorization:'Bearer '+qualification.ownerTokens[index],'content-type':'application/json'},
      body:JSON.stringify({...body(command,view),...(view==='status'?{target:scope.sites[index].siteId}:{})})}));
  assert.equal((await service.ownerReads(new Request('https://users.j6-owner-release.example.invalid/rpc/j6_owner_release'))).status,403);
  assert.equal((await (await call(null,'status')).json()).verifiedOrigin,'https://'+a.hostname);
  assert.equal((await call({...withdraw,publicationRevision:0})).status,403);
  assert.equal((await call(publish)).status,403);
  allow=true;
  assert.equal((await call(publish,'submit',1)).status,403);
  assert.deepEqual(received,[]);
  assert.equal((await call(publish)).status,503);
  assert.deepEqual(service.pending(),[publish.requestId]);
  assert.equal((await call(publish)).status,503);
  assert.deepEqual(received,['submit']);
  const signal=AbortSignal.timeout(3500);
  async function seal(command,projection){
    const reply=await call(command,'receipt');
    assert.equal(reply.status,200);
    const original=body(command,'receipt');
    const event=await observeRelease(original,signal);
    await assert.rejects(journal.seal(original,projection,event));
    const n=command.publicationRevision+1;
    const dispatch=()=>deliverNativeRevision(scope,{call:original,observeRelease,journal,signal,receiver,
      anonymous:{fetch:async()=>projection?Response.json(projection):new Response(null,{status:404})},
      invoke(action,key,...args){
        if(action==='current'){
          assert.equal(key,a.siteId);
          return {publication_revision:n,state:projection?'published':'unpublished'};
        }
        assert.equal(key,event.eventId);
        if(action==='claim')return {claimed:true,record:{id:key,state:'leased',lease_generation:1}};
        if(action==='start')return {dispatch_started_at:Date.now()};
        assert.equal(action,'finish');
        assert.deepEqual(args.slice(-2),['delivered',n]);
        const db=observations.get(command.requestId);
        db.state='delivered'; // synthetic backend, actual mTLS receiver file
        return {state:db.state};
      }});
    if(projection){
      await assert.rejects(dispatch(),{code:'ENOENT'});
      const observed=await observeRelease(original,signal);
      await assert.rejects(journal.seal(original,projection,{...observed,receipt:{...event.receipt,digest:label(id())}}));
      const [{assetId,objectVersion,nativeVersion}]=projection.snapshot.material.files;
      const objectKey=[a.siteId,assetId,objectVersion+'.png'].join('/');
      await journal.saveCreation({operation:'create',allowed:true,committed:true,requestId:id(),leaseId:id(),
        objectKey,nativeVersion,committedXid:'345'}, {objectKey,nativeVersion,requestId:id(),leaseId:id()},file);
      await journal.seal(original,projection,observed);
    }else await dispatch();
  }
  await seal(publish,projection);
  assert.deepEqual(service.pending(),[]);
  assert.equal((await journal.current(a.siteId,1,signal)).snapshotId,snapshotId);
  await assert.rejects(journal.preflight(body({...publish,publicationRevision:1},'submit')));
  let current=projection;
  const bindings=nativeVisitors(scope,{journal,anonymous:{fetch:async()=>current?Response.json(current):new Response(null,{status:404})},qualification,jwk,
    stock:{origin:'http://127.0.0.1:19555',assertListener:()=>stock.listening},record:event=>media.push(event),
    take:counts=>assert.ok(counts.rpc||counts.storage)});
  const worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:TEST_ORIGIN,
    USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},serviceBindings:bindings});
  t.after(()=>worker.dispose());
  const live=await worker.dispatchFetch(projection.origin+'/');
  assert.equal(live.status,200);
  assert.equal(live.headers.get('cache-control'),'no-store');
  const result=await live.json();
  assert.equal(result.files.length,1);
  const image=()=>worker.dispatchFetch(projection.origin+result.files[0].url);
  assert.deepEqual(Buffer.from(await (await image()).arrayBuffer()),Buffer.from(fixturePng));
  assert.deepEqual(media.map(e=>e.kind),['lease','storage']);
  assert.deepEqual(http,[media[0].traceId]);
  const page=()=>bindings.USERS_J6_PUBLIC_RELEASE(new Request('https://users.j6-projection.example.invalid/current',
    {method:'POST',body:JSON.stringify({hostname:a.hostname})}));
  assert.equal((await page()).status,200);
  allow=false;
  assert.equal((await call(withdraw)).status,200);
  await assert.rejects(journal.current(a.siteId,1,signal));
  assert.equal((await page()).status,503);
  await seal(withdraw,null);
  assert.equal((await journal.current(a.siteId,2,signal)).state,'unpublished');
  current=null;
  assert.equal((await image()).status,404);
  assert.equal((await worker.dispatchFetch(projection.origin+'/')).status,404);
  assert.equal(http.length,1);
  assert.equal(media.length,2);
  await journal.stop(scope.registration(a.siteId));
  assert.equal((await page()).status,404);
  assert.equal((await (await call(null,'status')).json()).verifiedOrigin,null);
  assert.equal((await (await call(null,'status',1)).json()).verifiedOrigin,'https://'+b.hostname);
  assert.equal(await journal.enabled(b.siteId),true);
  assert.deepEqual(received,['submit','receipt','submit','receipt']);
  assert.ok(events.includes('UNKNOWN'));
  for(const name of await readdir(audit)){
    const copy=await readFile(join(vault,name),'utf8');
    assert.equal(copy,await readFile(join(audit,name),'utf8'));
    assert.ok(!copy.includes(qualification.ownerTokens[0])&&!copy.includes(a.sid));
  }
  await unlink(join(vault,scope.windowId+'.'+a.siteId+'.2.anchor'));
  await assert.rejects(journal.current(a.siteId,2,signal),{code:'ENOENT'});
});
