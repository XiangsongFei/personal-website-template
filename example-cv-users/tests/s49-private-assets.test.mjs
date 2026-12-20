import assert from 'node:assert/strict';
import test from 'node:test';
import {assetMime,expectedAssetSha256Header,pdfLimit,pngLimit} from '../lib/assets/contract.ts';
import {createNativeAssetStorage} from '../lib/assets/native-storage.node.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {assetObjectKey} from '../lib/business/asset-protocol.mjs';
import {sha256} from '../lib/business/protocol.mjs';
import {realAuthority,TEST_KEY,TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';
import {introductionRuntime} from './fixtures/introduction-rpc.mjs';
import {fixturePdf,fixturePng,privateAssetsFixture} from './fixtures/private-assets.mjs';
import {fixtureWebp,sizedPdfParts} from './fixtures/s49-local-media.mjs';

const id = () => crypto.randomUUID();
const cookie = jar => [...jar].map(([key,value])=>key+'='+value).join('; ');
async function login(fixture,name,workspace='/dashboard/files'){
  const jar = new Map();
  const auth = {...fixture,jar};
  assert.equal((await request(auth,'login',{email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})).status,200);
  const response = await fixture.mf.dispatchFetch(TEST_ORIGIN+workspace,{method:'HEAD',headers:{Cookie:cookie(jar)}});
  assert.equal(response.status,200);
  const scope=response.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {jar,scope};
}
function hit(fixture,actor,suffix,{headers,...init}={}){
  return fixture.mf.dispatchFetch(TEST_ORIGIN+'/api/files'+suffix,{...init,
    headers:{cookie:cookie(actor.jar),origin:TEST_ORIGIN,[workspaceScopeHeader]:actor.scope,...headers}});
}
function upload(fixture,actor,kind,bytes,name,key=id(),headers={}){
  return hit(fixture,actor,'/upload',{method:'POST',body:bytes,headers:{
    'content-type':assetMime(kind),'x-asset-kind':kind,'x-asset-name':encodeURIComponent(name),'x-request-id':key,...headers,
  }});
}
function associate(fixture,actor,slot,assetId,expectedRevision,requestId=id()){
  return hit(fixture,actor,'/reference',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({slot,assetId,expectedRevision,requestId})});
}

test('a content-only binding reads an authorized fixed PDF while other file and history routes stay closed',async t=>{
  const fixture=await introductionRuntime({
    privateAssets:privateAssetsFixture,
    makeRuntime(options){
      const {USERS_PRIVATE_ASSETS,...serviceBindings}=options.serviceBindings;
      return runtime({...options,serviceBindings:{...serviceBindings,USERS_PRIVATE_ASSET_CONTENT:USERS_PRIVATE_ASSETS}});
    },
  });
  t.after(()=>fixture.mf.dispose());
  const owner=await login(fixture,'a','/dashboard/editor');
  const other=await login(fixture,'b','/dashboard/editor');
  const {sites,objects,hits}=fixture.assetFixture;
  const site=sites.get(fixture.auth.ids.A);
  const assetId=id(),objectVersion=id(),pdf=await fixturePdf();
  const objectKey=assetObjectKey({site_id:site.siteId,asset_id:assetId,object_version:objectVersion,mime_type:'application/pdf'});
  site.files.set(assetId,{id:assetId,siteId:site.siteId,objectVersion,kind:'pdf-zh',state:'ready',
    size:pdf.length,sha256:await sha256(pdf),png:{object_key:objectKey}});
  objects.set(objectKey,{version:objectVersion,bytes:pdf});

  const path='/'+assetId+'/content';
  const response=await hit(fixture,owner,path);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),pdf);
  assert.equal((await hit(fixture,other,path)).status,404);
  assert.equal((await hit(fixture,{jar:other.jar,scope:owner.scope},path)).status,409);
  const contentCalls=hits.length;
  assert.equal((await hit(fixture,owner,'')).status,404);
  assert.equal((await upload(fixture,owner,'pdf-zh',pdf,'resume.pdf')).status,404);
  assert.equal((await associate(fixture,owner,'pdf-zh',assetId,0)).status,404);
  assert.equal((await hit(fixture,owner,'/operations/'+id())).status,404);
  assert.equal((await hit(fixture,owner,path,{method:'POST'})).status,404);
  assert.equal((await fixture.mf.dispatchFetch(TEST_ORIGIN+'/api/sites/history/activity')).status,404);
  assert.equal(hits.length,contentCalls);
  assert.equal(site.operations.size,0);

  site.revoked=true;
  assert.equal((await hit(fixture,owner,path)).status,403);
});

test('a saved file reference rejects a same-size replacement even when its bytes match the service digest',async t=>{
  const pdf=await fixturePdf();
  const original=await sha256(pdf);
  const replacement=Uint8Array.from(pdf);
  replacement[replacement.length-1]^=1;
  const replacementDigest=await sha256(replacement);
  let bytes=pdf,digest=original;
  const fixture=await introductionRuntime({
    makeRuntime(options){
      return runtime({...options,serviceBindings:{...options.serviceBindings,USERS_PRIVATE_ASSET_CONTENT:()=>
        new Response(bytes,{headers:{'Content-Type':'application/pdf','x-asset-sha256':digest}})}});
    },
  });
  t.after(()=>fixture.mf.dispose());
  const owner=await login(fixture,'a','/dashboard/editor');
  const path='/'+id()+'/content';
  const expected={headers:{[expectedAssetSha256Header]:original}};
  const match=await hit(fixture,owner,path,expected);
  assert.equal(match.status,200);
  assert.deepEqual(new Uint8Array(await match.arrayBuffer()),pdf);
  bytes=replacement;
  digest=replacementDigest;
  assert.equal((await hit(fixture,owner,path,expected)).status,404);
});

test('private Worker rejects local-only image content and above-limit bilingual PDFs without creating an intent',async t=>{
  const fixture=await introductionRuntime({receiptRecovery:true,combinedText:true,privateAssets:privateAssetsFixture});
  t.after(()=>fixture.mf.dispose());
  const actor=await login(fixture,'a');
  const {sites,objects}=fixture.assetFixture;
  const {before,contentLength,after}=sizedPdfParts(pdfLimit+1);
  const pdf=Buffer.concat([Buffer.from(before),Buffer.alloc(contentLength,32),Buffer.from(after)]);
  assert.equal(pdf.length,pdfLimit+1);
  const tests=[
    ['image',fixtureWebp,'image.webp',{'content-type':'image/webp'},400],
    ['image',fixtureWebp,'image.png',{},400],
    ['pdf-zh',pdf,'简历.pdf',{},413],
    ['pdf-en',pdf,'resume.pdf',{},413],
  ];
  for(const [kind,bytes,name,headers,status] of tests){
    const response=await upload(fixture,actor,kind,bytes,name,id(),headers);
    assert.equal(response.status,status,kind);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    await response.body?.cancel();
  }
  const site=sites.get(fixture.auth.ids.A);
  assert.deepEqual([site.revision,site.files.size,site.operations.size,objects.size],[0,0,0,0]);
});

test('S4.9 built Worker contracts, immutable asset lifecycle, reference history and isolation',async t=>{
  const fixture = await introductionRuntime({receiptRecovery:true,combinedText:true,privateAssets:privateAssetsFixture});
  t.after(()=>fixture.mf.dispose());
  const a=await login(fixture,'a'), b=await login(fixture,'b');
  const {sites,objects,controls,hits}=fixture.assetFixture;
  const alice=sites.get(fixture.auth.ids.A), bob=sites.get(fixture.auth.ids.B);
  const content=(actor,asset)=>hit(fixture,actor,'/'+asset+'/content');
  const check=(actor,key)=>hit(fixture,actor,'/operations/'+key);
  assert.equal((await hit(fixture,{jar:new Map(),scope:a.scope},'')).status,401);
  assert.equal((await hit(fixture,{jar:b.jar,scope:a.scope},'')).status,409);
  assert.equal((await upload(fixture,a,'avatar',fixturePng,'untrusted.png',id(),{origin:'https://elsewhere.invalid'})).status,403);
  assert.equal((await upload(fixture,a,'avatar',fixturePng,'../avatar.png')).status,400);
  assert.equal((await upload(fixture,a,'avatar',fixturePng,'avatar.png',id(),{'content-type':'application/pdf'})).status,400);
  assert.equal((await upload(fixture,a,'avatar',fixturePng.subarray(0,-1),'avatar.png')).status,400);
  assert.equal((await upload(fixture,a,'avatar',Buffer.alloc(pngLimit+1),'avatar.png')).status,413);
  assert.equal(objects.size,0);
  const key=id();
  const result=await upload(fixture,a,'avatar',fixturePng,'头像.png',key);
  assert.equal(result.status,200);
  const first=await result.json();
  assert.equal(first.state,'ready');
  assert.equal(first.requestId,key);
  assert.equal((await check(a,key)).status,200);
  assert.deepEqual(await (await check(a,key)).json(),first);
  assert.deepEqual(await (await upload(fixture,a,'avatar',fixturePng,'头像.png',key)).json(),first);
  assert.equal((await upload(fixture,a,'avatar',fixturePng,'another.png',key)).status,409);
  assert.equal(objects.size,1);
  const picture=await content(a,first.assetId);
  assert.match(picture.headers.get('cache-control'),/no-store/);
  assert.equal(picture.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()),fixturePng);
  assert.equal((await content(b,first.assetId)).status,404);
  assert.equal((await (await check(b,key)).json()).state,'unknown');
  controls.corrupt=true;
  assert.equal((await content(a,first.assetId)).status,404);
  controls.corrupt=false;

  const slotKey=id();
  const applied=await (await associate(fixture,a,'avatar',first.assetId,0,slotKey)).json();
  assert.equal(applied.revision,1);
  assert.deepEqual(await (await associate(fixture,a,'avatar',first.assetId,0,slotKey)).json(),applied);
  assert.equal((await associate(fixture,a,'avatar',null,0)).status,409);
  const replace=await (await upload(fixture,a,'avatar',fixturePng,'replacement.png')).json();
  assert.notEqual(replace.assetId,first.assetId);
  assert.equal((await (await associate(fixture,a,'avatar',replace.assetId,1)).json()).revision,2);
  assert.equal((await (await associate(fixture,a,'avatar',null,2)).json()).revision,3);
  assert.deepEqual(alice.history,[{avatar:first.assetId},{avatar:replace.assetId},{}]);
  assert.equal((await content(a,first.assetId)).status,200);
  assert.equal(bob.revision,0);
  controls.rollback=true;
  assert.equal((await associate(fixture,a,'avatar',first.assetId,3)).status,503);
  controls.rollback=false;
  assert.equal(alice.revision,3);

  const image=await (await upload(fixture,a,'image',fixturePng,'Project.png')).json();
  const [project]=alice.projects, [wrong]=bob.projects;
  assert.equal((await associate(fixture,a,'project:'+wrong,image.assetId,3)).status,404);
  assert.equal((await associate(fixture,a,'project:'+project,replace.assetId,3)).status,404);
  assert.equal((await (await associate(fixture,a,'project:'+project,image.assetId,3)).json()).revision,4);
  alice.projects.delete(project);
  assert.equal((await (await hit(fixture,a,'')).json()).references['project:'+project],undefined);
  assert.equal(alice.history.at(-1)['project:'+project],image.assetId);
  assert.equal((await content(a,image.assetId)).status,200);

  const pdf=await fixturePdf();
  controls.pdf=false;
  assert.equal((await upload(fixture,a,'pdf-zh',pdf,'resume.pdf')).status,403);
  controls.pdf=true;
  assert.equal((await upload(fixture,a,'pdf-zh',fixturePng,'resume.pdf')).status,400);
  assert.equal((await upload(fixture,a,'pdf-zh',await fixturePdf(true),'interactive.pdf')).status,400);
  const zh=await (await upload(fixture,a,'pdf-zh',pdf,'简历.pdf')).json();
  const en=await (await upload(fixture,a,'pdf-en',pdf,'resume.pdf')).json();
  assert.equal(zh.state,'ready');
  assert.equal(en.state,'ready');
  assert.notEqual(zh.assetId,en.assetId);
  assert.equal((await associate(fixture,a,'pdf-en',zh.assetId,4)).status,404);
  assert.equal((await (await associate(fixture,a,'pdf-zh',zh.assetId,4)).json()).revision,5);
  assert.equal((await (await associate(fixture,a,'pdf-en',en.assetId,5)).json()).revision,6);
  const download=await content(a,en.assetId);
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.match(download.headers.get('content-security-policy'),/^sandbox/);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()),pdf);

  const pending=id();
  controls.hold=true;
  assert.equal((await (await upload(fixture,a,'image',fixturePng,'pending.png',pending)).json()).state,'unknown');
  const staged=await (await check(a,pending)).json();
  assert.equal(staged.state,'pending');
  assert.equal((await content(a,staged.assetId)).status,404);
  assert.ok(!(await (await hit(fixture,a,'')).json()).files.some(file=>file.id===staged.assetId));
  controls.hold=false;
  assert.equal((await (await upload(fixture,a,'image',fixturePng,'pending.png',pending)).json()).state,'pending');
  assert.equal((await content(a,staged.assetId)).status,404);

  controls.lost=true;
  const lost=id();
  assert.equal((await (await upload(fixture,a,'image',fixturePng,'lost.png',lost)).json()).state,'unknown');
  const recovered=await (await check(a,lost)).json();
  assert.equal(recovered.state,'ready');
  assert.equal((await content(a,recovered.assetId)).status,200);
  const settled={files:objects.size,history:alice.history.length,audit:alice.audit.length};
  alice.revoked=true;
  assert.equal((await content(a,recovered.assetId)).status,403);
  assert.equal((await upload(fixture,a,'image',fixturePng,'revoked.png')).status,403);
  assert.equal((await check(a,lost)).status,403);
  alice.revoked=false;
  alice.expires=Date.now()-1;
  assert.equal((await content(a,recovered.assetId)).status,403);
  alice.expires=Infinity;
  const old={jar:new Map(a.jar),scope:a.scope};
  assert.equal((await request({...fixture,jar:a.jar},'logout',{})).status,200);
  assert.equal((await content(old,recovered.assetId)).status,401);
  const next=await login(fixture,'a');
  assert.notEqual(next.scope,a.scope);
  assert.equal((await (await check(next,lost)).json()).state,'unknown');
  assert.equal((await content(next,recovered.assetId)).status,200);
  assert.deepEqual({files:objects.size,history:alice.history.length,audit:alice.audit.length},settled);
  assert.ok(hits.every(hit=>hit.path.startsWith('/api/files')));
});

test('asset routes and aliases remain closed outside an enabled isolated Worker',async t=>{
  const fixture=runtime({
    bindings:{USERS_MODE:'production',USERS_APP_ORIGIN:TEST_ORIGIN,USERS_PRIVATE_ASSETS_MODE:'candidate'},
    serviceBindings:{
      USERS_PRIVATE_ASSETS:()=>assert.fail('Production cannot reach the asset binding'),
      USERS_PRIVATE_ASSET_CONTENT:()=>assert.fail('Production cannot reach the content binding'),
    },
  });
  t.after(()=>fixture.dispose());
  for(const path of ['/api/files','/api/files/'+id()+'/content','/api/files/upload','/api/%66iles','/dashboard/%66iles','/dashboard/files/','/dashboard/FILES','/dashboard//files','/storage/v1/object']){
    const result=await fixture.dispatchFetch(TEST_ORIGIN+path);
    assert.equal(result.status,404,path);
    assert.match(result.headers.get('cache-control'),/no-store/,path);
  }
});

test('the production-shaped owner content binding requires a current workspace and the expected bytes',async t=>{
  const origin='https://admin.example-cv.com',project='makwjnbubmrmopjhzror';
  const supabase='https://'+project+'.supabase.co';
  const auth=await realAuthority({url:supabase});
  const pdf=await fixturePdf(),digest=await sha256(pdf),asset=id(),events=[];
  let readAllowed=true, pinConfirmation={};
  const nativeVersion=id(),objectVersion=id();
  const pin={'x-asset-expected-native-version':nativeVersion,'x-asset-expected-object-version':objectVersion};
  const fixture=runtime({
    bindings:{USERS_MODE:'production',USERS_APP_ORIGIN:origin,USERS_PROJECT_REF:project,
      USERS_SUPABASE_URL:supabase,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_PRIVATE_ASSET_CONTENT_MODE:'owner-version',
      USERS_PRIVATE_ASSETS_MODE:'candidate'},
    outboundService:request=>auth.fetch(request),
    serviceBindings:{
      USERS_PRIVATE_ASSETS:()=>assert.fail('Owner-version reads must never reach the full asset service'),
      USERS_PRIVATE_ASSET_CONTENT(request){
        assert.equal(request.method,'GET');
        assert.equal(request.url,'https://users.assets.example.invalid/api/files/'+asset+'/content');
        assert.equal(request.headers.get('cookie'),null);
        assert.equal(request.headers.get(workspaceScopeHeader),null);
        assert.equal(request.headers.get(expectedAssetSha256Header),digest);
        if(request.headers.has('x-asset-expected-native-version')){
          assert.equal(request.headers.get('x-asset-expected-native-version'),nativeVersion);
          assert.equal(request.headers.get('x-asset-expected-object-version'),objectVersion);
        }
        const actor=auth.principal(request);
        events.push(actor?.id);
        if(!readAllowed||actor?.id!==auth.ids.A)return new Response(null,{status:403});
        return new Response(pdf,{headers:{'Content-Type':'application/pdf','x-asset-sha256':digest,...pinConfirmation}});
      },
    },
  });
  t.after(()=>fixture.dispose());
  async function actor(name){
    const signed=await fixture.dispatchFetch(origin+'/api/account/login',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({
        email:'user-'+name+'@example.invalid',password:TEST_PASSWORD,
      })});
    assert.equal(signed.status,200,await signed.clone().text());
    const cookie=signed.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    const page=await fixture.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{cookie}});
    const scope=page.headers.get(workspaceScopeHeader);
    assert.match(scope,/^[a-f0-9]{64}$/);
    return {cookie,[workspaceScopeHeader]:scope,[expectedAssetSha256Header]:digest};
  }
  const alice=await actor('a'),bob=await actor('b');
  const filesPage=origin+'/dashboard/files';
  for(const user of [alice,bob]){
    const probe=await fixture.dispatchFetch(filesPage,{method:'HEAD',headers:{cookie:user.cookie}});
    assert.equal(probe.status,200);
    assert.equal(probe.headers.get(workspaceScopeHeader),user[workspaceScopeHeader]);
    assert.equal(probe.headers.get('cache-control'),'private, no-store');
    assert.equal(probe.headers.get('content-type'),null,'The local file probe does not render HTML');
    assert.equal(probe.body,null);
  }
  assert.notEqual(alice[workspaceScopeHeader],bob[workspaceScopeHeader]);
  const guest=await fixture.dispatchFetch(filesPage,{method:'HEAD',redirect:'manual'});
  assert.equal(guest.status,303);
  assert.equal(guest.headers.get(workspaceScopeHeader),null);
  assert.equal((await fixture.dispatchFetch(filesPage+'/',{method:'HEAD',headers:alice})).status,404);
  const page=await fixture.dispatchFetch(filesPage,{headers:{cookie:alice.cookie}});
  assert.equal(page.status,200);
  assert.match(await page.text(),/media-workspace/);
  const base='/api/files',path=base+'/'+asset+'/content';
  for(const [suffix,method] of [[base,'GET'],[base+'/upload','POST'],[base+'/reference','POST'],
    [base+'/operations/'+id(),'GET'],[path,'POST'],['/api/sites/history/activity','GET'],
    ['/api/sites/publication/releases','POST']]){
    assert.equal((await fixture.dispatchFetch(origin+suffix,{method,headers:alice})).status,404,suffix);
  }
  assert.equal((await fixture.dispatchFetch(origin+path,{headers:{...alice,[expectedAssetSha256Header]:'not-a-digest'}})).status,400);
  const withoutDigest={...alice};
  delete withoutDigest[expectedAssetSha256Header];
  assert.equal((await fixture.dispatchFetch(origin+path,{headers:withoutDigest})).status,400);
  assert.equal((await fixture.dispatchFetch(origin+path,{headers:{...alice,[workspaceScopeHeader]:bob[workspaceScopeHeader]}})).status,409);
  assert.equal(events.length,0);
  assert.equal((await fixture.dispatchFetch(origin+path,{headers:bob})).status,403);
  const response=await fixture.dispatchFetch(origin+path,{headers:alice});
  assert.equal(response.status,200);
  assert.match(response.headers.get('Cache-Control'),/private, no-store/);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),pdf);
  for(const confirmation of [{},{'x-asset-native-version':nativeVersion,'x-asset-object-version':id()}]){
    pinConfirmation=confirmation;
    const unconfirmed=await fixture.dispatchFetch(origin+path,{headers:{...alice,...pin}});
    assert.equal(unconfirmed.status,404);
    assert.equal(unconfirmed.headers.get('x-asset-native-version'),null);
  }
  pinConfirmation={'x-asset-native-version':nativeVersion,'x-asset-object-version':objectVersion};
  const pinned=await fixture.dispatchFetch(origin+path,{headers:{...alice,...pin}});
  assert.equal(pinned.status,200);
  assert.equal(pinned.headers.get('x-asset-native-version'),nativeVersion);
  assert.equal(pinned.headers.get('x-asset-object-version'),objectVersion);
  assert.deepEqual(new Uint8Array(await pinned.arrayBuffer()),pdf);
  readAllowed=false;
  assert.equal((await fixture.dispatchFetch(origin+path,{headers:alice})).status,403);
  assert.deepEqual(events,[auth.ids.B,...Array(5).fill(auth.ids.A)]);
});

test('native request adapter requires create-only write, version-qualified independent read, current owner and witnesses',async()=>{
  const actor={uid:id(),sid:id(),siteId:id()}, worker={uid:id(),sid:id()};
  const nativeVersion=id(), asset={id:id(), siteId:actor.siteId, objectVersion:id(),kind:'avatar',
    sha256:await sha256(fixturePng),size:fixturePng.length};
  const calls=[], leases=new Map();
  let mismatched=false;
  let cacheStatus;
  let observations=0;
  const expectedRole={sessionUser:'supabase_storage_admin',effectiveRole:'service_role'};
  const service=createNativeAssetStorage({
    nativeRoles:{create:expectedRole,verify:expectedRole,read:expectedRole},
    storageOrigin:'https://storage.example.invalid',publishableKey:'sb_publishable_S49_SYNTHETIC',
    lease({operation,objectKey}){
      const who=operation==='read'?actor:worker;
      const lease={...who,id:id(),operation,objectKey,role:'authenticated',withCredential:fn=>fn('SYNTHETIC')};
      leases.set(lease.id,lease);
      return lease;
    },
    fetcher(url,options){
      calls.push({url,options});
      return new Response(options.method==='GET'?fixturePng:'{}',{status:options.method==='GET'?200:201,
        headers:{'sb-request-id':id(),'content-type':'image/png','content-length':String(fixturePng.length),
          ...(cacheStatus&&options.method==='GET'?{'cf-cache-status':cacheStatus}:{})}});
    },
    observe({requestId,operation,objectKey,leaseId}){
      observations++;
      const {uid,sid,role}=leases.get(leaseId);
      return {...expectedRole,requestId,operation,objectKey,leaseId,uid,sid,role,bucket:'users-site-assets-private',
        nativeVersion:mismatched?id():nativeVersion,noCache:true};
    },
    proof({verify}){return {nativeVersion:verify.nativeVersion};},
  });
  assert.deepEqual(await service.writeAndVerify(actor,asset,{bytes:fixturePng}),{nativeVersion});
  assert.equal(calls[0].options.headers.get('x-upsert'),'false');
  assert.match(calls[0].url,/^https:\/\/storage.example.invalid\/storage\/v1\/object\/users-site-assets-private\//);
  assert.match(calls[1].url,/\/object\/authenticated\//);
  assert.equal(new URL(calls[1].url).searchParams.get('versionId'),nativeVersion);
  assert.equal(calls[1].options.cache,'no-store');
  assert.deepEqual(Buffer.from(await service.readReady(actor,{...asset,nativeVersion})),fixturePng);
  const before=observations;
  for(const status of ['HIT','REVALIDATED','STALE','UPDATING']){
    cacheStatus=status;
    await assert.rejects(()=>service.readReady(actor,{...asset,nativeVersion}),{code:'NATIVE_STORAGE_UNPROVEN'});
  }
  assert.equal(observations,before);
  await assert.rejects(()=>service.writeAndVerify(actor,asset,{bytes:fixturePng}),{code:'NATIVE_STORAGE_UNPROVEN'});
  assert.equal(observations,before+1);
  cacheStatus=undefined;
  mismatched=true;
  await assert.rejects(()=>service.readReady(actor,{...asset,nativeVersion}),{code:'NATIVE_STORAGE_UNPROVEN'});
});

test('standalone Storage binds version-qualified reads and requires independently observed native correlation',async()=>{
  const actor={uid:id(),sid:id(),siteId:id()};
  const asset={id:id(), siteId:actor.siteId, objectVersion:id(), nativeVersion:id(), kind:'image',
    size:fixturePng.length,sha256:await sha256(fixturePng)};
  const role={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
  const leaseId=id();
  let trace, unobserved;
  const options={
    storageOrigin:'http://127.0.0.1:18083',deployment:'standalone-loopback',
    publishableKey:'sb_publishable_S49_SYNTHETIC',
    nativeRoles:{create:role,verify:role,read:role},
    lease({objectKey,traceId}){return {...actor,id:leaseId,objectKey,traceId,role:'authenticated',withCredential:callback=>callback('SYNTHETIC')};},
    fetcher(url,{headers}){
      const target=new URL(url);
      assert.match(target.pathname,/^\/object\/authenticated\/users-site-assets-private\//);
      assert.equal(target.searchParams.get('versionId'),asset.nativeVersion);
      trace=headers.get('sb-request-id');
      assert.match(trace,/^[a-f0-9-]{36}$/);
      return new Response(fixturePng,{headers:{'content-type':'image/png','content-length':String(fixturePng.length)}});
    },
    observe({requestId,operation,objectKey}){
      assert.equal(requestId,trace);
      return unobserved?null:{...actor,...role,requestId,operation,objectKey,leaseId,
        role:'authenticated',bucket:'users-site-assets-private',nativeVersion:asset.nativeVersion,noCache:true};
    },
    proof(){assert.fail('Owner reads must not issue a seal');},
  };
  const service=createNativeAssetStorage(options);
  assert.deepEqual(Buffer.from(await service.readReady(actor,asset)),fixturePng);
  unobserved=true;
  await assert.rejects(()=>service.readReady(actor,asset),{code:'NATIVE_STORAGE_UNPROVEN'});
  assert.throws(()=>createNativeAssetStorage({...options,storageOrigin:'http://storage.example.invalid:18083'}),
    {code:'NATIVE_STORAGE_UNPROVEN'});
});
