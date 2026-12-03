import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {bindJ6PublicImage} from '../scripts/j6/public-image-binding.mjs';
import {sampleText} from '../scripts/s47/full-text.mjs';
import {textSections} from '../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {TEST_KEY,TEST_ORIGIN} from './auth-fixture.mjs';
import {fixturePng,fixturePdf} from './fixtures/private-assets.mjs';
import {runtime} from './runtime.mjs';

test('J6 isolated public Worker publishes only projected text and live fixed image versions',async t=>{
  const host='alice.sites.example.test';
  const origin='https://'+host;
  const siteId=randomUUID(),snapshotId=randomUUID(),referenceId=randomUUID();
  const entries=textSections.map(section=>[section,sampleText(section)]);
  const sections=Object.fromEntries(entries);
  sections.profile.translations.zh.name='甲 & <访客>';
  sections.education.entries[0].translations.en.courseTitle='Course from a previous category';
  sections.education.entries[1].category='summerSchool';
  sections.education.entries[1].translations.en.courseTitle='Summer curriculum';
  const projectId=sections.projects.entries[0].id;
  const pdf=Buffer.from(await fixturePdf());
  const ready=(slot,kind,bytes)=>({slot,kind,assetId:randomUUID(),objectVersion:randomUUID(),nativeVersion:randomUUID(),
    size:bytes.length,sha256:sha256(bytes),displayName:kind==='image'?'synthetic.png':'synthetic.pdf'});
  const image=ready('project:'+projectId,'image',fixturePng);
  const privatePdf=ready('pdf-en','pdf-en',pdf);
  const basis={siteId,introduction:1,sections:Object.fromEntries(textSections.map(k=>[k,1])),
    appearance:1,methodPairs:0,files:2};
  const snapshot={basis,material:{introduction:{schema_version:1,entries:[{id:randomUUID(),position:0,
    translations:{zh:'公开简介',en:'Public introduction'}}]},sections,appearance:defaultPreviewAppearance,
    methodPairs:[],files:[image,privatePdf]}};
  const record={origin,siteId,snapshotId,publicationRevision:1,snapshot,references:[{referenceId,slot:image.slot}]};
  let current=record,revokeDuringRead=false;
  const requests=[];
  async function verify(request){
    assert.equal(request.method,'POST');
    assert.equal(request.headers.get('cookie'),null);
    assert.equal(request.headers.get('authorization'),null);
    assert.equal(request.headers.get('if-none-match'),null);
    assert.equal(request.headers.get('range'),null);
    const data=await request.json();
    requests.push({path:new URL(request.url).pathname,data});
    return data;
  }
  let leaseTrace,leaseCount=0,stockReads=0;
  const stockOrigin='http://127.0.0.1:17270';
  const nativePath='/object/authenticated/users-site-assets-private/'+siteId+'/'+image.assetId+'/'+image.objectVersion+'.png';
  const imageBinding=bindJ6PublicImage({stockOrigin,clock:()=>1000,async issueLease(permit){
    assert.equal(permit.hostname,host);
    assert.equal(permit.target,siteId);
    assert.equal(permit.release_id,current.snapshotId);
    assert.equal(permit.published_revision,current.publicationRevision);
    assert.equal(permit.reference_id,referenceId);
    assert.equal(permit.asset_id,image.assetId);
    assert.equal(permit.native_version,image.nativeVersion);
    leaseCount++;
    leaseTrace=permit.trace_id;
    return {traceId:leaseTrace,objectPath:[siteId,image.assetId,image.objectVersion+'.png'].join('/'),
      version:image.nativeVersion,expiresAt:6000};
  },async readStock(request){
    const url=new URL(request.url);
    assert.equal(url.origin,stockOrigin);
    assert.equal(url.pathname,nativePath);
    assert.equal(url.search,'?versionId='+image.nativeVersion);
    assert.equal(request.headers.get('sb-request-id'),leaseTrace);
    assert.equal(request.headers.get('authorization'),null);
    stockReads++;
    if(revokeDuringRead)current=null;
    return new Response(fixturePng,{headers:{'Content-Type':'image/png'}});
  }});
  const mf=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:TEST_ORIGIN,
    USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},serviceBindings:{
    USERS_J6_PUBLIC_RELEASE:async request=>{
      const {hostname}=await verify(request);
      return hostname===host&&current?Response.json(current):new Response(null,{status:404});
    },
    USERS_J6_PUBLIC_FILE:async request=>{
      await verify(request.clone());
      return imageBinding(request);
    },
  }});
  t.after(()=>mf.dispose());
  const get=(path='/',hostname=origin,method='GET',accept)=>mf.dispatchFetch(hostname+path,
    {method,headers:{Cookie:'synthetic=cookie',Authorization:'Bearer synthetic','If-None-Match':'"old"',Range:'bytes=0-9',
      ...(accept?{Accept:accept}:{})}});
  const visit=(path='/',method='GET')=>get(path,origin,method,'text/html,application/xhtml+xml,*/*;q=0.8');
  const home=await get();
  assert.equal(home.status,200,await home.clone().text());
  assert.equal(home.headers.get('Cache-Control'),'no-store');
  const output=await home.json();
  assert.equal(Object.keys(output.sections).length,10);
  assert.deepEqual(output.sections.introduction,{zh:'公开简介',en:'Public introduction'});
  assert.equal(output.sections.education[1].translations.en.courseTitle,'Summer curriculum');
  assert.equal(Object.hasOwn(output.sections.education[0].translations.en,'courseTitle'),false);
  assert.deepEqual(output.files,[{slot:'project',projectIndex:0,url:'/media/'+snapshotId+'/1/'+referenceId}]);
  assert.doesNotMatch(JSON.stringify(output),new RegExp([privatePdf.assetId,image.assetId,image.nativeVersion,projectId].join('|')));
  const imageUrl=output.files[0].url;
  const chinese=await visit();
  assert.equal(chinese.status,200);
  assert.equal(chinese.headers.get('Content-Type'),'text/html; charset=utf-8');
  assert.equal(chinese.headers.get('Content-Language'),'zh');
  assert.equal(chinese.headers.get('Vary'),'Accept');
  assert.equal(chinese.headers.get('Cache-Control'),'no-store');
  const html=await chinese.text();
  assert.match(html,/<h1>甲 &amp; &lt;访客&gt;<\/h1>/);
  assert.ok(html.includes('公开简介')&&html.includes('href="/en"')&&html.includes('src="'+imageUrl+'"'));
  assert.ok(html.includes('href="mailto:public-resume@example.invalid"'));
  assert.doesNotMatch(html,new RegExp([privatePdf.assetId,image.assetId,image.nativeVersion,projectId,siteId].join('|')));
  const nonce=/<style nonce="([^"]+)">/.exec(html)?.[1];
  assert.ok(nonce&&chinese.headers.get('Content-Security-Policy').includes("'nonce-"+nonce+"'")&&html.includes('<script nonce="'+nonce+'">'));
  const english=await visit('/en');
  assert.equal(english.headers.get('Content-Language'),'en');
  const englishHtml=await english.text();
  assert.match(englishHtml,/<h1>Synthetic Alice<\/h1>.*Public introduction/);
  assert.match(englishHtml,/Summer curriculum/);
  assert.doesNotMatch(englishHtml,/Course from a previous category/);
  const head=await visit('/en','HEAD');
  assert.equal(head.headers.get('Content-Type'),'text/html; charset=utf-8');
  assert.equal(await head.text(),'');
  assert.equal((await get('/',origin,'GET','text/html;q=0, application/json')).headers.get('Content-Type'),'application/json');
  assert.equal((await get('/',origin,'GET','text/html;q=0.5, application/json')).headers.get('Content-Type'),'application/json');
  assert.equal((await visit('/en?preview=1')).status,404);
  const media=await get(imageUrl);
  assert.equal(media.status,200);
  assert.equal(media.headers.get('Content-Type'),'image/png');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()),fixturePng);
  assert.equal((await get(imageUrl,origin,'HEAD')).headers.get('Content-Length'),String(fixturePng.length));
  assert.equal((await get(imageUrl,'https://bob.sites.example.test')).status,404);
  assert.equal((await get(imageUrl.replace(referenceId,randomUUID()))).status,404);

  revokeDuringRead=true;
  assert.equal((await get(imageUrl)).status,404);
  assert.equal((await get()).status,404);
  assert.equal((await visit()).status,404);
  assert.equal((await visit('/en')).status,404);
  revokeDuringRead=false;
  current={...record,publicationRevision:3};
  assert.equal((await get(imageUrl)).status,404);
  const republished=await (await get()).json();
  assert.equal(republished.publicationRevision,3);
  assert.equal((await get(republished.files[0].url)).status,200);

  current={...record,snapshot:{...snapshot,material:{...snapshot.material,
    appearance:{...defaultPreviewAppearance,hidden:['projects']}}},references:[]};
  const hidden=await (await get()).json();
  assert.equal(Object.hasOwn(hidden.sections,'projects'),false);
  assert.deepEqual(hidden.files,[]);
  const hiddenPage=await (await visit('/en')).text();
  assert.doesNotMatch(hiddenPage,/id="projects"|href="#projects"|Project details|src="\/media\//);
  assert.ok(requests.some(row=>row.path==='/bytes'));
  assert.equal(leaseCount,4);
  assert.equal(stockReads,4);
});

test('J6 visitor HTML stays closed in a production-shaped Worker even with candidate bindings',async t=>{
  const mf=runtime({
    bindings:{USERS_MODE:'production',USERS_APP_ORIGIN:'https://admin.example-cv.com',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
    serviceBindings:{USERS_J6_PUBLIC_RELEASE:()=>assert.fail('Production must not reach the candidate projection')},
  });
  t.after(()=>mf.dispose());
  for(const path of ['/','/en']){
    const response=await mf.dispatchFetch('https://visitor.sites.example.test'+path,{headers:{Accept:'text/html'}});
    assert.equal(response.status,421);
    assert.equal(await response.text(),'');
  }
});

test('J6 Owner Worker keeps the publication receipt tied to the original operation and workspace',async t=>{
  const {publicationFixture}=await import('./fixtures/publication-rpc.mjs');
  const {request}=await import('./helpers.mjs');
  const {TEST_PASSWORD}=await import('./auth-fixture.mjs');
  const revisions=new Map(),receipts=new Map();
  let fixture;
  fixture=await publicationFixture({makeRuntime:options=>runtime({...options,
    bindings:{...options.bindings,USERS_J6_OWNER_MODE:'candidate'},
    serviceBindings:{...options.serviceBindings,USERS_J6_OWNER_RPC:async request=>{
      const path=new URL(request.url).pathname;
      assert.equal(path,'/rpc/j6_owner_release');
      const actor=fixture.auth.principal(request);
      const {target,view_key:view,command}=await request.json();
      if(target!==(actor?.id===fixture.auth.ids.A?fixture.siteA:fixture.siteB))return Response.json({code:'42501'},{status:403});
      const state=revisions.get(target)??{revision:0,snapshotId:null,sourceVersionId:null};
      if(view==='status')return Response.json({siteId:target,...state,verifiedOrigin:'https://alice.sites.example.test'});
      const key=target+command.requestId;
      const original=receipts.get(key);
      if(original){
        if(original.sid!==actor.sid||original.body!==JSON.stringify(command))
          return Response.json({code:'PT409'},{status:409});
        return Response.json(original.reply);
      }
      if(view==='receipt')return Response.json({state:'unknown'});
      if(state.revision!==command.publicationRevision)return Response.json({code:'PT409'},{status:409});
      const snapshotId=command.action==='withdraw'?null:randomUUID();
      const pointer={snapshotId,revision:state.revision+1};
      const reply={state:'confirmed',receipt:{site_id:target,requestId:command.requestId,
        pointer,changed:true,digest:sha256(JSON.stringify(command))}};
      receipts.set(key,{sid:actor.sid,body:JSON.stringify(command),reply});
      revisions.set(target,{...pointer,sourceVersionId:command.sourceVersionId});
      return Response.json(reply);
    }},
  })});
  t.after(()=>fixture.miniflare.dispose());
  const {miniflare:mf,siteA}=fixture;
  async function login(user){
    const context={mf,jar:new Map()};
    assert.equal((await request(context,'login',{email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})).status,200);
    const cookie=[...context.jar].map(pair=>pair.join('=')).join('; ');
    const head=await mf.dispatchFetch(TEST_ORIGIN+'/dashboard/history',{method:'HEAD',headers:{Cookie:cookie}});
    return {cookie,scope:head.headers.get('x-workspace-draft-scope')};
  }
  const [alice,bob]=await Promise.all([login('a'),login('b')]);
  const base=TEST_ORIGIN+'/api/sites/publication/releases';
  const send=(actor,path='',command)=>mf.dispatchFetch(base+path,{method:command?'POST':'GET',headers:{
    ...(actor?{Cookie:actor.cookie,'X-Workspace-Draft-Scope':actor.scope}:{}),
    ...(command?{Origin:TEST_ORIGIN,'Content-Type':'application/json'}:{})},...(command?{body:JSON.stringify(command)}:{})});
  assert.equal((await send(null)).status,401);
  assert.equal((await send({...bob,scope:alice.scope})).status,409);
  const command={siteId:siteA,action:'publish',publicationRevision:0,requestId:randomUUID(),sourceVersionId:randomUUID()};
  assert.equal((await send(bob,'',command)).status,403);
  assert.deepEqual(await (await send(alice,'/receipt',command)).json(),{state:'unknown'});
  const created=await send(alice,'',command);
  assert.equal(created.status,200,await created.clone().text());
  assert.match(created.headers.get('Cache-Control'),/private, no-store/);
  const result=await created.json();
  assert.deepEqual(await (await send(alice,'/receipt',command)).json(),result);
  assert.deepEqual(await (await send(alice,'',command)).json(),result);
  assert.equal((await send(alice,'',{...command,requestId:randomUUID()})).status,409);
  const state=await (await send(alice)).json();
  assert.equal(state.snapshotId,result.receipt.pointer.snapshotId);
  assert.equal(state.sourceVersionId,command.sourceVersionId);
  const withdraw={...command,action:'withdraw',sourceVersionId:null,publicationRevision:1,requestId:randomUUID()};
  const withdrawn=await (await send(alice,'',withdraw)).json();
  assert.deepEqual(withdrawn.receipt.pointer,{snapshotId:null,revision:2});
  assert.equal(receipts.size,2);
});

test('J6 public withdrawal and private PDF revocation remain independent on one Users Worker',async t=>{
  const {pdfShareFixture}=await import('./fixtures/pdf-share.mjs');
  const {TEST_PASSWORD}=await import('./auth-fixture.mjs');
  const {createShareToken,ownerSharePath,recipientPdfPath,tokenDigest}=await import('../lib/pdf-share/contract.ts');
  const originPublic='https://alice.sites.example.test';
  const snapshotId=randomUUID();
  let active=true;
  let fixture;
  fixture=await pdfShareFixture({recipientOrigin:'https://localhost:8796',
    async routeFullPublication(request){
      const {hostname}=await request.json();
      if(!active||hostname!=='alice.sites.example.test')return new Response(null,{status:404});
      const siteId=fixture.siteIds.get(fixture.auth.ids.A);
      const basis={siteId,introduction:0,sections:Object.fromEntries(textSections.map(key=>[key,0])),
        appearance:0,methodPairs:0,files:0};
      const material={introduction:{schema_version:1,entries:[]},sections:Object.fromEntries(textSections.map(key=>[key,null])),
        appearance:null,methodPairs:[],files:[]};
      return Response.json({origin:originPublic,siteId,snapshotId,publicationRevision:1,snapshot:{basis,material},references:[]});
    },
  });
  const {mf,origin,recipientOrigin,files}=fixture;
  t.after(()=>mf.dispose());
  const logged=await mf.dispatchFetch(origin+'/api/account/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
  assert.equal(logged.status,200);
  const cookie=logged.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const dashboard=await mf.dispatchFetch(origin+'/dashboard/files',{method:'HEAD',headers:{cookie}});
  const scope=dashboard.headers.get('x-workspace-draft-scope');
  assert.ok(scope);
  const submit=command=>mf.dispatchFetch(origin+ownerSharePath,{method:'POST',
    headers:{cookie,origin,'X-Workspace-Draft-Scope':scope,'Content-Type':'application/json'},body:JSON.stringify(command)});
  const token=createShareToken();
  const asset=files.find(row=>row.owner===fixture.auth.ids.A&&row.kind==='pdf-zh'&&row.state==='ready');
  const key=randomUUID();
  const create=await submit({action:'create',key,digest:await tokenDigest(token),assetId:asset.id,version:asset.nativeVersion,
    expiry:{minutes:120},memo:'Synthetic J6 proof'});
  assert.equal(create.status,200);
  const {share}=await create.json();
  const receive=(method='GET',extra={})=>mf.dispatchFetch(recipientOrigin+recipientPdfPath,{method,
    headers:{authorization:'Bearer '+token,...extra}});
  const projection=await mf.dispatchFetch(originPublic);
  assert.equal(projection.status,200);
  assert.equal((await projection.text()).includes(token),false);
  active=false;
  assert.equal((await mf.dispatchFetch(originPublic)).status,404);
  const pdf=await receive();
  assert.equal(pdf.status,200);
  assert.deepEqual(new Uint8Array(await pdf.arrayBuffer()),asset.bytes);
  assert.equal((await receive('HEAD')).status,200);
  assert.equal((await receive('GET',{Range:'bytes=0-19'})).status,416);
  active=true;
  const revoke=await submit({action:'revoke',key:randomUUID(),shareId:share.shareId});
  assert.equal(revoke.status,200);
  assert.equal((await receive('HEAD')).status,410);
  assert.equal((await mf.dispatchFetch(originPublic)).status,200);
});
