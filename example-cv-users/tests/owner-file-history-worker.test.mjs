import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {runtime} from './runtime.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {fixturePng,fixtureReplacementPng,fixturePdf} from './fixtures/private-assets.mjs';
import {putAndVerifyR2} from '../lib/assets/r2-fixed-transport.ts';
import {readOwnerFileHistory} from '../lib/history/owner-file-history-client.ts';
import {readPinnedHistoryFile} from '../lib/history/pinned-file.mjs';

const project='makwjnbubmrmopjhzror', host='https://'+project+'.supabase.co', app='https://admin.example-cv.com';
const secret='1'.repeat(64),key='USERS_PRIVATE_FILE_R2',scopeKey='X-Workspace-Draft-Scope';
const no=(code,status)=>Response.json({code},{status});
test('compiled Worker: signed managed upload, fixed history and off-account rejection (offline)',async t=>{
 const auth=await realAuthority({url:host});
 const sites=new Map(Object.values(auth.ids).map(uid=>[uid,randomUUID()]));
 const rows=new Map(),snapshots=new Map(),operations=[],uploads=new Map();
 let enabled=false,historyEnabled=true;
 let rejectSealFor,lostReserveFor;
 const makeWorker=({j5,files})=>runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:project,USERS_SUPABASE_URL:host,
   USERS_APP_ORIGIN:app,USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PUBLISHABLE_KEY:TEST_KEY,
   USERS_PRODUCT_TEXT_MODE:'account-text-managed-v1',USERS_PRODUCT_RPC_SECRET:secret,
   ...(files?{USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1'}:{}),
   ...(j5?{USERS_J5_METADATA_MODE:'managed-history-v1'}:{})},
   ...(files?{r2Buckets:{[key]:'offline-synthetic-only'}}:{}),outboundService:async req=>{
    const target=new URL(req.url);assert.equal(target.origin,host);
    if(target.pathname.startsWith('/auth/'))return auth.fetch(req);
    assert.equal(target.pathname,'/rest/v1/rpc/ecv_account_text_v1');
    const a=auth.principal(req);assert.ok(a);
    const {payload,proof}=await req.json(),{uid,sid,project:dest,op,args}=JSON.parse(payload);
    assert.equal(proof,createHmac('sha256',secret).update(payload).digest('hex'));
    assert.deepEqual([uid,sid,dest],[a.id,a.sid,project]);
    const siteId=sites.get(uid);
    operations.push({uid,op,args});
    if(op==='prepare_private_workspace'||op==='get_my_site')return Response.json({siteId});
    if(!enabled)return no('PT503',503);
    const history=snapshots.get(uid)??[];
    const ordinary=f=>f.uid===uid&&(!history.some(rev=>rev.some(entry=>entry.assetId===f.assetId))||
      history.at(-1)?.some(entry=>entry.assetId===f.assetId));

    if(op==='owner_file_catalog'){
      const references=Object.fromEntries((history.at(-1)??[]).map(f=>[f.slot,f.assetId]));
      return Response.json({siteId,revision:history.length,references,projectIds:[],capabilities:{png:false,pdf:false,reference:false},
        files:[...rows.values()].filter(ordinary).map(f=>({id:f.assetId,name:f.displayName,kind:f.kind,size:f.size,sha256:f.sha256,state:'ready'}))});
    }
    if(op==='owner_file_reference'){
      if(args.action==='receipt')return Response.json({requestId:args.args.requestId,state:'unknown'});
      assert.equal(args.action,'history');
      if(!historyEnabled)return no('PT404',404);
      const revision=args.args.revision,files=history[revision-1];
      return files?Response.json({siteId,revision,files}):no('PT404',404);
    }
    if(op==='owner_upload_admission'){
      if(args.action==='status')return Response.json({siteId,png:true,pdf:true});
      const requestId=args.args.requestId,original=uploads.get(requestId);
      const prior=original?.owner===uid&&original.sid===sid?original:undefined;
      const receipt=prior&&{requestId,assetId:prior.claim.id,state:prior.state};
      if(args.action==='receipt')return Response.json(receipt??{requestId,state:'unknown'});
      if(args.action==='reconcile'){
        return Response.json(prior?.claimed&&prior.state==='pending'?{claim:prior.claim}:
          {receipt:receipt??{requestId,state:'unknown'}});
      }
      assert.equal(args.action,'prepare');
      if(receipt)return Response.json({receipt});
      const {kind,name,size,digest:sha256}=args.args;
      const claim={requestId,id:randomUUID(),siteId,kind,size,sha256,objectVersion:randomUUID()};
      uploads.set(requestId,{owner:uid,sid,claim,name,state:'pending',claimed:false});
      return Response.json({claim});
    }
    if(op==='owner_internal_r2_receipt'){
      const row=uploads.get(args.requestId);
      assert.equal(row.owner,uid);
      assert.equal(args.sid,sid);
      assert.equal(args.assetId,row.claim.id);
      assert.equal(args.objectVersion,row.claim.objectVersion);
      assert.equal(args.sha256,row.claim.sha256);
      if(args.action==='reserve'){
        assert.equal(row.claimed,false);
        row.claimed=true;
        if(args.requestId===lostReserveFor)return no('PT503',503);
      }else {
        assert.equal(args.action,'seal');
        assert.equal(row.claimed,true);
        if(args.requestId===rejectSealFor)return no('PT503',503);
        row.state='ready';
        rows.set(args.assetId,{...args,displayName:row.name});
      }
      return Response.json({requestId:args.requestId,assetId:args.assetId,state:row.state});
    }
    if(op==='owner_fixed_asset'){
      const f=rows.get(args.assetId);
      if(!f||f.uid!==uid||f.sha256!==args.sha256)return no('PT404',404);
      const eligible=args.nativeVersion&&args.objectVersion
        ? historyEnabled&&history.some(rev=>rev.some(entry=>entry.assetId===f.assetId&&
          entry.nativeVersion===args.nativeVersion&&entry.objectVersion===args.objectVersion))
        : ordinary(f);
      if(!eligible)return no('PT404',404);
      const {assetId,kind,size,sha256,objectVersion,nativeVersion}=f;
      return Response.json({version:2,backend:'r2',uid,sessionId:sid,siteId,assetId,kind,size,sha256,objectVersion,nativeVersion});
    }
    assert.fail(op);
   }});
 const mf=makeWorker({j5:true,files:true});
 t.after(()=>mf.dispose());
 async function login(which){
  const reply=await mf.dispatchFetch(app+'/api/account/login',{method:'POST',headers:{Origin:app,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+which+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(reply.status,200,await reply.clone().text());
  const cookie=reply.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  const page=await mf.dispatchFetch(app+'/dashboard/history',{method:'HEAD',headers:{Cookie:cookie}});
  assert.equal(page.status,200);const scope=page.headers.get(scopeKey);assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
 }
 function send(who,worker=mf){return (path,init={})=>worker.dispatchFetch(app+path,{...init,headers:{...init.headers,Cookie:who.cookie}});}
 const a=await login('a'),b=await login('b'), dead=()=>new AbortController().signal;
 const historyUI=await send(a)('/dashboard/history');
 assert.equal(historyUI.status,200);
 assert.ok(/Version history|版本历史/.test(await historyUI.text()),'existing version tab must render');
 assert.equal((await send(a)('/api/files/history/latest',{headers:{[scopeKey]:a.scope}})).status,503);
 assert.equal((await mf.dispatchFetch(app+'/api/files/history/latest')).status,401);
 assert.equal((await send(a)('/api/files/history/latest',{headers:{[scopeKey]:a.scope,'sec-fetch-site':'cross-site'}})).status,403);
 assert.equal((await send(b)('/api/files/history/latest',{headers:{[scopeKey]:a.scope}})).status,409);
 assert.equal((await send(a)('/api/files/history/latest?owner='+auth.ids.B,{headers:{[scopeKey]:a.scope}})).status,404);
 assert.equal((await mf.dispatchFetch('https://wrong-origin.example.invalid/api/files/history/latest')).status,421);
 const bucket=await mf.getR2Bucket(key);
 async function seed(uid,kind,bytes,n){
   const record={siteId:sites.get(uid),assetId:randomUUID(),objectVersion:randomUUID(),kind,
     size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
   const {nativeVersion}=await putAndVerifyR2(bucket,record,bytes,dead());
   const {siteId,...rest}=record;
   const f={...rest,slot:kind,nativeVersion,displayName:n+(kind==='avatar'?'.png':'.pdf')};
   rows.set(f.assetId,{...f,uid});
   return f;
 }
 const pdf1=await fixturePdf(false,'first'),pdf2=await fixturePdf(false,'second');
 assert.notDeepEqual(Buffer.from(pdf1),Buffer.from(pdf2));
 assert.notDeepEqual(Buffer.from(fixturePng),Buffer.from(fixtureReplacementPng));
 const old=[await seed(auth.ids.A,'avatar',fixturePng,'avatar-v1'),await seed(auth.ids.A,'pdf-en',pdf1,'res-v1')];
 const current=[await seed(auth.ids.A,'avatar',fixtureReplacementPng,'avatar-v2'),await seed(auth.ids.A,'pdf-en',pdf2,'res-v2')];
 snapshots.set(auth.ids.A,[old,current]);enabled=true;
 const latest=await readOwnerFileHistory('latest',a.scope,dead(),send(a));
 assert.equal(latest.revision,2);assert.deepEqual(latest.content.files.map(f=>f.pin.assetId),current.map(f=>f.assetId));
 const historical=await readOwnerFileHistory(1,a.scope,dead(),send(a));
 assert.equal(historical.revision,1);assert.deepEqual(historical.content.files.map(f=>f.pin.assetId),old.map(f=>f.assetId));
 for(const [i,bytes] of [fixturePng,pdf1].entries()){
   const pin=historical.content.files[i];
   const blob=await readPinnedHistoryFile(pin,{scope:a.scope,fetch:send(a)});
   assert.deepEqual(Buffer.from(await blob.arrayBuffer()),Buffer.from(bytes));
   await assert.rejects(readPinnedHistoryFile(pin,{scope:b.scope,fetch:send(b)}));
 }
 assert.equal((await send(b)('/api/files/history/1',{headers:{[scopeKey]:b.scope}})).status,404);
 const pinned=historical.content.files[0];
 await t.test('managed J5 enabled locally still honors the database history gate',async()=>{
   historyEnabled=false;
   try{
     await assert.rejects(readPinnedHistoryFile(pinned,{scope:a.scope,fetch:send(a)}),/HISTORY_FILE_UNAVAILABLE/);
     assert.equal((await send(a)('/api/files/history/1',{headers:{[scopeKey]:a.scope}})).status,404);
   }finally{historyEnabled=true;}
 });
 for(const [j5,files] of [[false,false],[false,true],[true,false]]){
   await t.test(`J5 ${j5} / files ${files} rejects history metadata and cached pins without RPC`, async sub=>{
     const worker=makeWorker({j5,files});
     sub.after(()=>worker.dispose());
     const before=operations.length;
     assert.equal((await send(a,worker)('/api/files/history/1',{headers:{[scopeKey]:a.scope}})).status,404);
     await assert.rejects(readPinnedHistoryFile(pinned,{scope:a.scope,fetch:async(path,init)=>{
       const reply=await send(a,worker)(path,init);
       assert.equal(reply.status,404);
       return reply;
     }}),/HISTORY_FILE_UNAVAILABLE/);
     assert.equal(operations.length,before);
     if(files){
       // An unpinned file in the independently authorized catalog keeps its existing download permission.
       const asset={siteId:sites.get(auth.ids.A),assetId:randomUUID(),objectVersion:randomUUID(),kind:'avatar',
         size:fixturePng.length,sha256:createHash('sha256').update(fixturePng).digest('hex')};
       const ordinaryBucket=await worker.getR2Bucket(key);
       const {nativeVersion}=await putAndVerifyR2(ordinaryBucket,asset,fixturePng,dead());
       rows.set(asset.assetId,{...asset,nativeVersion,uid:auth.ids.A,displayName:'ordinary.png'});
       const catalog=await send(a,worker)('/api/files',{headers:{[scopeKey]:a.scope}});
       assert.equal(catalog.status,200);
       const ordinaryFiles=(await catalog.json()).files;
       assert.ok(ordinaryFiles.some(row=>row.id===asset.assetId));
       assert.ok(!ordinaryFiles.some(row=>row.id===pinned.pin.assetId));
       const former=await send(a,worker)('/api/files/'+pinned.pin.assetId+'/content',{headers:{
         [scopeKey]:a.scope,'x-asset-expected-sha256':pinned.pin.sha256}});
       assert.equal(former.status,404);
       const downloaded=await send(a,worker)('/api/files/'+asset.assetId+'/content',{headers:{
         [scopeKey]:a.scope,'x-asset-expected-sha256':asset.sha256,
       }});
       assert.equal(downloaded.status,200);
       assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),new Uint8Array(fixturePng));
     }
   });
 }
 enabled=false;
 assert.equal((await send(a)('/api/files/history/1',{headers:{[scopeKey]:a.scope}})).status,503);
 await assert.rejects(readPinnedHistoryFile(pinned,{scope:a.scope,fetch:send(a)}),/HISTORY_FILE_UNAVAILABLE/);
 enabled=true;
 function upload(requestId,kind,bytes){
   const png=kind==='avatar';
   return send(a)('/api/files/upload',{method:'POST',body:bytes,headers:{
     Origin:app,[scopeKey]:a.scope,'content-type':png?'image/png':'application/pdf',
     'x-asset-kind':kind,'x-request-id':requestId,'x-asset-name':png?'managed.png':'managed.pdf',
   }});
 }
 for(const [kind,bytes] of [['avatar',fixturePng],['pdf-en',pdf2]]){
   const managedRequest=randomUUID();
   const managed=await upload(managedRequest,kind,bytes);
   assert.equal(managed.status,200,await managed.clone().text());
   const {assetId:managedAsset,state}=await managed.json();
   assert.equal(state,'ready');
   assert.deepEqual(operations.filter(row=>row.args?.requestId===managedRequest&&row.op==='owner_internal_r2_receipt')
     .map(row=>row.args.action),['reserve','seal']);
   const digest=uploads.get(managedRequest).claim.sha256;
   const downloaded=await send(a)('/api/files/'+managedAsset+'/content',{headers:{
     [scopeKey]:a.scope,'x-asset-expected-sha256':digest,
   }});
   assert.equal(downloaded.status,200);
   assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),new Uint8Array(bytes));
   const foreign=await send(b)('/api/files/'+managedAsset+'/content',{headers:{
     [scopeKey]:b.scope,'x-asset-expected-sha256':digest,
   }});
   assert.equal(foreign.status,404);
 }
 rejectSealFor=randomUUID();
 const incomplete=await upload(rejectSealFor,'pdf-en',pdf1);
 assert.equal(incomplete.status,503);
 assert.equal((await incomplete.json()).state,'unknown');
 const pending=await send(a)('/api/files/operations/'+rejectSealFor,{headers:{[scopeKey]:a.scope}});
 assert.equal(pending.headers.get('x-asset-reconcile'),'v1');
 assert.equal((await pending.json()).state,'pending');
 const replay=await upload(rejectSealFor,'pdf-en',pdf1);
 assert.equal((await replay.json()).state,'pending');
 assert.deepEqual(operations.filter(row=>row.args?.requestId===rejectSealFor&&row.op==='owner_internal_r2_receipt')
   .map(row=>row.args.action),['reserve','seal'],'pending receipt must never write a second object');
 const recover=(who,id,origin=app)=>send(who)('/api/files/operations/'+id+'/reconcile',{method:'POST',
   headers:{Origin:origin,[scopeKey]:who.scope}});
 const failedKey=rejectSealFor;
 assert.equal((await recover(a,failedKey,'https://wrong-origin.example.invalid')).status,403);
 assert.equal((await (await recover(b,failedKey)).json()).state,'unknown');
 rejectSealFor=undefined;
 const concurrent=await Promise.all([recover(a,failedKey),recover(a,failedKey)]);
 for(const reply of concurrent){
   assert.equal(reply.status,200);
   assert.deepEqual(await reply.json(),{state:'ready',requestId:failedKey,assetId:uploads.get(failedKey).claim.id});
 }
 const counts=operations.filter(row=>row.args?.requestId===failedKey&&row.op==='owner_internal_r2_receipt');
 assert.equal(counts.filter(row=>row.args.action==='reserve').length,1);
 assert.ok(counts.length===3||counts.length===4);
 assert.equal(new Set(counts.filter(row=>row.args.action==='seal').map(row=>row.args.nativeVersion)).size,1);
 const absentKey=randomUUID();
 lostReserveFor=absentKey;
 assert.equal((await upload(absentKey,'pdf-en',pdf1)).status,503);
 assert.equal((await (await recover(a,absentKey)).json()).state,'pending');
 assert.deepEqual(operations.filter(row=>row.args?.requestId===absentKey&&row.op==='owner_internal_r2_receipt')
   .map(row=>row.args.action),['reserve']);
 await send(a)('/api/account/logout',{method:'POST',headers:{Origin:app,'Content-Type':'application/json'},body:'{}'});
 assert.equal((await recover(a,absentKey)).status,401);
 const after=await send(a)('/api/files/history/1',{headers:{[scopeKey]:a.scope}});
 assert.equal(after.status,401);
 await assert.rejects(readPinnedHistoryFile(pinned,{scope:a.scope,fetch:async(path,init)=>{
   const reply=await send(a)(path,init);
   assert.equal(reply.status,401);
   return reply;
 }}),/HISTORY_FILE_UNAVAILABLE/);
 assert.equal(operations.filter(row=>row.op==='owner_file_reference'&&row.args.action==='history').length,3);
});
