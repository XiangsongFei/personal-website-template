import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {createShareToken,ownerSharePath,pdfDownloadName,recipientPdfPath,recipientSharePath,shareCommand,shareFingerprint,
  sharePresets,shareStatus,tokenDigest,utcInstant,wallTimeUTC} from '../lib/pdf-share/contract.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {parseHistoryPage} from '../lib/history/projection.ts';
import {pdfShareFixture} from './fixtures/pdf-share.mjs';
import {TEST_PASSWORD} from './auth-fixture.mjs';

test('share credentials and expiry encoding distinguish invalid dates, DST folds, gaps and explicit UTC',async()=>{
  assert.equal(pdfDownloadName('resume.cmd'),'resume.cmd.pdf');
  assert.equal(pdfDownloadName('简历.PDF'),'简历.PDF');
  const keys=Array.from({length:64},createShareToken);
  assert.equal(new Set(keys).size,64);
  assert.equal(await tokenDigest(keys[0]),createHash('sha256').update(keys[0]).digest('hex'));
  await assert.rejects(tokenDigest('short'));
  assert.equal(wallTimeUTC('2027-03-14T02:30','America/New_York'),undefined);
  assert.equal(wallTimeUTC('2027-11-07T01:30','America/New_York'),undefined);
  assert.equal(wallTimeUTC('2027-11-07T01:30','UTC'),'2027-11-07T01:30:00.000Z');
  assert.equal(wallTimeUTC('2027-07-11T09:30','Asia/Shanghai'),'2027-07-11T01:30:00.000Z');
  assert.equal(wallTimeUTC('2027-02-30T09:30','Asia/Shanghai'),undefined);
  assert.equal(wallTimeUTC('2027-11-07T01:30','Not/AZone'),undefined);
  assert.equal(utcInstant('2027-11-07T01:30:00.135478Z'),true);
  const id=randomUUID();
  const input={action:'create',key:id,assetId:id,version:id,digest:await tokenDigest(keys[1]),expiry:{minutes:180},memo:'例'};
  assert.deepEqual(shareCommand(input),input);
  assert.equal(shareCommand({...input,token:keys[1]}),undefined);
  assert.equal(shareCommand({...input,expiry:{at:'2027-11-07T01:30:00-04:00'}}),undefined);
  assert.equal(shareStatus({expiresAt:'2027-11-07T01:30:00Z',revokedAt:null},Date.parse('2027-11-07T01:30:00Z')),'expired');
});

async function login(mf,origin,account){
  const response=await mf.dispatchFetch(origin+'/api/account/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+account+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200,await response.clone().text());
  const cookie=response.headers.getSetCookie().map(h=>h.split(';')[0]).join('; ');
  const check=await mf.dispatchFetch(origin+'/dashboard/files',{method:'HEAD',headers:{cookie}});
  const scope=check.headers.get(workspaceScopeHeader);
  assert.ok(scope);
  return {cookie,[workspaceScopeHeader]:scope};
}

test('built Worker keeps private sharing partitioned, restores original keys and admits only verified pinned bytes',async t=>{
  let now=Date.now();
  const f=await pdfShareFixture({clock:()=>now,recipientOrigin:'https://localhost:8796'});
  t.after(()=>f.mf.dispose());
  const {mf,origin,recipientOrigin,files,controls,events,calls}=f;
  const alice=await login(mf,origin,'a'), bob=await login(mf,origin,'b');
  const call=(headers=alice,command,path='')=>mf.dispatchFetch(origin+ownerSharePath+path,{method:command?'POST':'GET',
    headers:{...headers,...(command?{origin,'Content-Type':'application/json'}:{})},
    body:command?JSON.stringify(command):undefined});
  const receive=(token,method='GET',extra={})=>mf.dispatchFetch(recipientOrigin+recipientPdfPath,{method,
    headers:{authorization:'Bearer '+token,...extra}});
  const listResponse=await call();
  assert.equal(listResponse.status,200,"catalog status; adapter calls "+JSON.stringify(calls));
  const list=await listResponse.json();
  assert.deepEqual(list.assets.map(f=>f.language),['zh','en']);
  assert.equal(list.recipientOrigin,recipientOrigin);
  assert.equal((await call({})).status,401);
  assert.equal((await call({...bob,[workspaceScopeHeader]:alice[workspaceScopeHeader]})).status,409);
  await t.test('share workspace authenticates and keeps the recipient origin outside the Dashboard',async()=>{
    const path='/dashboard/shares';
    const anonymous=await mf.dispatchFetch(origin+path,{redirect:'manual'});
    assert.equal(anonymous.status,303);
    assert.equal(anonymous.headers.get('location'),'/login');
    assert.match(anonymous.headers.get('cache-control'),/private, no-store/);
    assert.equal((await mf.dispatchFetch(origin+path,{method:'HEAD',headers:alice})).headers.get(workspaceScopeHeader),alice[workspaceScopeHeader]);
    assert.equal((await mf.dispatchFetch(origin+path+'/',{headers:alice})).status,404);
    assert.equal((await mf.dispatchFetch(recipientOrigin+path,{headers:alice})).status,404);
  });
  await t.test('candidate recipient has no Admin escape or query-token mode',async()=>{
    assert.equal((await mf.dispatchFetch(recipientOrigin+'/dashboard/files',{headers:bob})).status,404);
    assert.equal((await mf.dispatchFetch(recipientOrigin+'/api/files')).status,404);
    assert.equal((await mf.dispatchFetch(origin+recipientSharePath)).status,404);
    assert.equal((await mf.dispatchFetch(recipientOrigin+recipientSharePath+'?key=ignored')).status,404);
    const authBefore=f.auth.events.length;
    const page=await mf.dispatchFetch(recipientOrigin+recipientSharePath,{headers:{Cookie:bob.cookie,Authorization:'Bearer should-not-reach-rendering'}});
    assert.equal(page.status,200);
    assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.match(await page.text(),/Example CV/);
    assert.equal(page.headers.getSetCookie().length,0);
    assert.equal(f.auth.events.length,authBefore);
  });
  const token=createShareToken(),intent={action:'create',key:randomUUID(),assetId:list.assets[0].id,version:list.assets[0].version,
    digest:await tokenDigest(token),expiry:{minutes:120},memo:'合成职位'};
  const lookup={key:intent.key,fingerprint:await shareFingerprint(intent)};
  assert.deepEqual(await (await call(alice,lookup,'/receipt')).json(),{key:intent.key,state:'unknown'});
  for(const file of [files.find(f=>f.state==='pending'),files.find(f=>f.state==='failed'),files.at(-1)]){
    assert.equal((await call(alice,{...intent,assetId:file.id,version:file.nativeVersion})).status,404);
  }
  assert.equal((await call(alice,{...intent,version:randomUUID()})).status,404);
  for(const flag of ['qualification','grant','ownerEnabled']){
    controls[flag]=false;
    assert.equal((await call(alice,intent)).status,403);
    controls[flag]=true;
  }
  assert.equal((await call(bob,intent)).status,404);
  controls.lost=true;
  const dropped=await call(alice,intent);
  assert.equal(dropped.status,503);
  assert.deepEqual(await dropped.json(),{key:intent.key,state:'unknown'});
  const settled=await (await call(alice,lookup,'/receipt')).json();
  assert.equal(settled.state,'committed');
  assert.equal(settled.share.version,intent.version);
  assert.equal(await (await call(alice,intent)).text(),JSON.stringify(settled));
  assert.equal((await call(alice,{...intent,memo:'altered'})).status,409);
  assert.equal(f.records.size,1);assert.equal(events.length,1);
  const canceled={...intent,key:randomUUID(),digest:await tokenDigest(createShareToken())};
  const cancel={key:canceled.key,fingerprint:await shareFingerprint(canceled),settle:true};
  assert.deepEqual(await (await call(alice,cancel,'/receipt')).json(),{key:canceled.key,state:'abandoned'});
  assert.deepEqual(await (await call(alice,canceled)).json(),{key:canceled.key,state:'abandoned'});
  assert.equal((await (await call(alice,{...lookup,settle:true},'/receipt')).json()).state,'committed');
  assert.equal(f.records.size,1);assert.equal(events.length,1);
  const original=files.find(f=>f.id===intent.assetId);
  const replacement=files.find(f=>f.siteId===original.siteId&&f.id!==original.id&&f.state==='ready');
  assert.notEqual(replacement.nativeVersion,original.nativeVersion);
  const head=await receive(token,'HEAD',{Cookie:bob.cookie});
  assert.equal(head.status,200);assert.equal(await head.text(),'');
  const pdf=await receive(token,'GET',{Cookie:bob.cookie,'If-None-Match':'old'});
  assert.equal(pdf.status,200);
  assert.deepEqual(new Uint8Array(await pdf.arrayBuffer()),original.bytes);
  assert.equal(pdf.headers.get('cache-control'),'private, no-store');
  assert.equal(pdf.headers.get('referrer-policy'),'no-referrer');
  assert.equal(pdf.headers.get('x-content-type-options'),'nosniff');
  assert.equal(pdf.headers.get('x-asset-sha256'),null);
  assert.match(pdf.headers.get('content-disposition'),/^attachment;/);
  assert.equal((await receive(token,'GET',{Range:'bytes=0-20'})).status,416);
  assert.equal((await receive(token,'POST')).status,405);
  assert.equal((await receive(createShareToken())).status,404);
  assert.equal((await receive(token,'GET',{'Sec-Fetch-Site':'cross-site'})).status,404);
  const before=calls.native;
  controls.nativeCorrupt=true;
  assert.equal((await receive(token)).status,404);
  controls.nativeCorrupt=false;
  assert.equal(calls.native,before+1);
  for(const flag of ['readerEnabled','serviceSession']){
    controls[flag]=false;
    assert.equal((await receive(token,'HEAD')).status,404);
    controls[flag]=true;
  }
  const revoke={action:'revoke',key:randomUUID(),shareId:settled.share.shareId};
  assert.equal((await call(bob,revoke)).status,404);
  controls.qualification=false;
  assert.equal((await call(alice,revoke)).status,403);
  assert.equal((await receive(token,'HEAD')).status,200);
  controls.qualification=true;
  // Revoke in the middle of a native read. Previously verified bytes must
  // still be discarded when the post-read admission sees the commit.
  controls.afterRead=async()=>{assert.equal((await call(alice,revoke)).status,200);controls.afterRead=undefined;};
  assert.equal((await receive(token)).status,410);
  for(const [method,extra] of [['GET',{}],['HEAD',{}],['GET',{Range:'bytes=0-20'}]]){
    assert.equal((await receive(token,method,extra)).status,410);
  }
  assert.equal((await call(alice,revoke)).status,200);
  assert.equal((await call(alice,{...revoke,key:randomUUID()})).status,200);
  assert.deepEqual(events.map(e=>e.action),['create','revoke']);
  assert.ok(files.includes(original));
  const second=createShareToken(),expires=new Date(Math.ceil((now+3600_000)/60_000)*60_000).toISOString();
  const en={...intent,key:randomUUID(),assetId:list.assets[1].id,version:list.assets[1].version,
    digest:await tokenDigest(second),expiry:{at:expires},memo:''};
  assert.equal((await call(alice,en)).status,200);
  now=Date.parse(expires);
  assert.equal((await receive(second,'HEAD')).status,410);
  assert.equal((await receive(second,'GET',{Range:'bytes=0-10'})).status,410);
  assert.ok(!JSON.stringify([...f.receipts]).includes(token));
  assert.ok(!JSON.stringify(events).includes(intent.digest));
});

test('J6 sharing presets and custom expiry stay independent of the public publication pointer',async t=>{
  const minute=60_000,day=1440*minute;
  const began=Math.ceil(Date.now()/minute)*minute;
  let now=began, publicExists=true;
  const published={zh:{name:'公开名称',introduction:'公开简介'},en:{name:'Public name',introduction:'Public introduction'}};
  const publicRequests=[];
  const f=await pdfShareFixture({clock:()=>now,recipientOrigin:'https://localhost:8796',async routePublicPublication(request){
    assert.equal(new URL(request.url).href,'https://users.public-projection.example.invalid/rpc/s411_public_snapshot');
    assert.equal(request.method,'POST');
    for(const header of ['cookie','authorization','referer'])assert.equal(request.headers.has(header),false);
    const {hostname}=await request.json();
    publicRequests.push(hostname);
    return hostname==='alice.sites.example.test'&&publicExists?Response.json(published):new Response(null,{status:404});
  }});
  t.after(()=>f.mf.dispose());
  const {mf,origin,recipientOrigin,siteIds,auth,records,receipts,events,calls}=f;
  const alice=await login(mf,origin,'a'),bob=await login(mf,origin,'b');
  const call=(actor,command)=>mf.dispatchFetch(origin+ownerSharePath,{method:command?'POST':'GET',
    headers:{...actor,...(command?{origin,'Content-Type':'application/json'}:{})},
    body:command?JSON.stringify(command):undefined});
  const receive=(token,method='GET')=>mf.dispatchFetch(recipientOrigin+recipientPdfPath,
    {method,headers:{authorization:'Bearer '+token}});
  const publicOrigin='https://alice.sites.example.test';
  const publicRead=()=>mf.dispatchFetch(publicOrigin+'/',{headers:{cookie:bob.cookie}});
  const readPublished=async()=>{
    const response=await publicRead();
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),published);
  };
  await readPublished();
  const catalogResponse=await call(alice);
  assert.equal(catalogResponse.status,200);
  const catalog=await catalogResponse.json();
  assert.deepEqual(sharePresets,[1,7,30]);
  const customAt=wallTimeUTC(new Date(began+150*minute).toISOString().slice(0,16),'UTC');
  const durations=[
    ...sharePresets.map(days=>({expiry:{minutes:days*1440},expected:began+days*day})),
    {expiry:{minutes:180},expected:began+180*minute,revoked:true},
    {expiry:{at:customAt},expected:began+150*minute},
  ];
  const created=[];
  for(const [index,duration] of durations.entries()){
    const asset=catalog.assets[index%2],token=createShareToken();
    const command={action:'create',key:randomUUID(),assetId:asset.id,version:asset.version,
      digest:await tokenDigest(token),expiry:duration.expiry,memo:'合成收件人'};
    if(index===0){
      assert.equal((await call(bob,command)).status,404);
      assert.equal(records.size,0);
      assert.equal(receipts.size,0);
    }
    const response=await call(alice,command);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const receipt=await response.json();
    assert.deepEqual([receipt.state,receipt.changed,receipt.action],['committed',true,'create']);
    assert.equal(receipt.share.id,asset.id);
    assert.equal(receipt.share.version,asset.version);
    assert.equal(Date.parse(receipt.share.createdAt),began);
    assert.equal(Date.parse(receipt.share.expiresAt),duration.expected);
    const download=await receive(token);
    assert.equal(download.status,200);
    assert.equal(download.headers.get('cache-control'),'private, no-store');
    const file=f.files.find(file=>file.id===asset.id&&file.nativeVersion===asset.version);
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()),file.bytes);
    created.push({...duration,token,receipt});
  }
  assert.equal(records.size,durations.length);
  assert.equal(events.length,durations.length);
  assert.deepEqual((await (await call(bob)).json()).shares,[]);

  publicExists=false;
  const withdrawn=await publicRead();
  assert.equal(withdrawn.status,404);
  assert.equal((await receive(created[0].token,'HEAD')).status,200);
  publicExists=true;
  const short=created.find(row=>row.revoked);
  const revoke={action:'revoke',key:randomUUID(),shareId:short.receipt.share.shareId};
  assert.equal((await call(bob,revoke)).status,404);
  assert.equal((await receive(short.token,'HEAD')).status,200);
  const revoked=await call(alice,revoke);
  assert.equal(revoked.status,200);
  assert.equal((await revoked.json()).changed,true);
  const afterRevocation=await receive(short.token);
  assert.equal(afterRevocation.status,410);
  assert.equal((await afterRevocation.arrayBuffer()).byteLength,0);
  await readPublished();

  for(const item of created.filter(row=>!row.revoked).sort((a,b)=>a.expected-b.expected)){
    now=item.expected-1;
    assert.equal((await receive(item.token,'HEAD')).status,200);
    now=item.expected;
    const nativeBefore=calls.native;
    const denied=await receive(item.token);
    assert.equal(denied.status,410);
    assert.equal((await denied.arrayBuffer()).byteLength,0);
    assert.equal(calls.native,nativeBefore);
  }
  const persisted=JSON.stringify([...receipts]);
  const audit=JSON.stringify(events);
  assert.ok(created.every(({token})=>!persisted.includes(token)&&!audit.includes(token)));
  assert.equal(receipts.size,durations.length+1);
  assert.deepEqual(events.map(row=>row.action),[...durations.map(()=>'create'),'revoke']);
  assert.ok(events.every(row=>row.siteId===siteIds.get(auth.ids.A)));
  await readPublished();
  assert.deepEqual(publicRequests,Array(4).fill('alice.sites.example.test'));
});

test('production mode denies every share capability regardless of supplied bindings',async t=>{
  const f=await pdfShareFixture({productionShape:true});
  t.after(()=>f.mf.dispose());
  for(const path of [ownerSharePath,ownerSharePath+'/receipt',recipientPdfPath,recipientSharePath]){
    const response=await f.mf.dispatchFetch('https://admin.example-cv.com'+path);
    assert.equal(response.status,404,path);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
  }
  assert.deepEqual(f.calls,{owner:0,reader:0,native:0});
});

test('share audit is activity-only and tied to the closed, hash-checked SQL inputs',()=>{
  const at=new Date().toISOString();
  const event={id:'share-event:'+randomUUID(),at,section:'files',action:'create-share'};
  assert.deepEqual(parseHistoryPage({items:[event],next:null},'activity').items,[event]);
  assert.throws(()=>parseHistoryPage({items:[{...event,versionId:'files:1'}],next:null},'activity'));
  assert.throws(()=>parseHistoryPage({items:[event],next:null},'versions'));
  const sql=path=>readFileSync('supabase/candidates/'+path,'utf8');
  const history=sql('s410/01-owner-history-read.sql').split('CREATE FUNCTION site_api.s410_read_history(view_key text,args jsonb) RETURNS jsonb')[1]
    .split('AS $fn$')[1].split('$fn$;')[0];
  assert.ok(sql('s411-share/03-closed-history-events.sql').includes(createHash('sha256').update(history).digest('hex')));
  const base=sql('s411-share/01-closed-share.sql'),storage=sql('s411-share/02-closed-storage-read.sql');
  assert.match(base,/FORCE ROW LEVEL SECURITY/);
  assert.match(base,/REFERENCES site_private\.s49_ready_files\(site_id,asset_id,object_version,native_version\) ON DELETE RESTRICT/);
  assert.match(base,/owner_enabled boolean NOT NULL DEFAULT false/);
  assert.match(base,/reader_enabled boolean NOT NULL DEFAULT false/);
  assert.match(storage,/FOR SELECT TO authenticated/);
  assert.doesNotMatch(storage,/FOR SELECT TO anon|INSERT ON storage|public=true/);
});
