import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';
import {emptyDraft} from '../lib/editor/draft.ts';
import {applyTextContent,resumeTextPath,textCommand,textContent} from '../lib/editor/resume-text.ts';
import {reconcileAi,submitAi} from '../lib/ai/browser-client.ts';
import {adoptAiDraft,aiDraftTarget,aiField} from '../lib/ai/draft.ts';
import {aiFingerprint} from '../lib/ai/fingerprint.ts';
import {forgetAiRequests,readAiRequest,rememberAiRequest} from '../lib/ai/pending.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {aiFixture} from './fixtures/ai-assistant.mjs';
import {TEST_PASSWORD} from './auth-fixture.mjs';

const localOrigin='https://localhost:8795';
const productionOrigin='https://admin.example-cv.com';
const cookieFrom=response=>response.headers.getSetCookie().map(cookie=>cookie.split(';')[0]).join('; ');
async function login(app,user,origin=localOrigin){
  const response=await app.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200,await response.clone().text());
  const cookie=cookieFrom(response);
  const page=await app.mf.dispatchFetch(origin+'/dashboard/ai',{method:'HEAD',headers:{Cookie:cookie},redirect:'manual'});
  assert.equal(page.status,200);
  const scope=page.headers.get(scopeKey);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}
function post(app,actor,input,{path='',headers={},origin=localOrigin}={}){
  return app.mf.dispatchFetch(origin+'/api/ai/suggest'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
    ...(actor?{Cookie:actor.cookie,[scopeKey]:actor.scope}:{}),...headers},body:JSON.stringify(input)});
}
const fixture=(binding=null)=>({...exampleInput('translate','projects','zh'),binding,requestId:randomUUID()});

test('production AI workspace requires sign-in and closes API even with mock bindings present',async t=>{
  const app=await aiFixture({production:true,origin:productionOrigin});t.after(()=>app.mf.dispose());
  const guest=await app.mf.dispatchFetch(productionOrigin+'/dashboard/ai',{redirect:'manual'});
  assert.equal(guest.status,303);
  const actor=await login(app,'a',productionOrigin),response=await post(app,actor,fixture(),{origin:productionOrigin});
  assert.equal(response.status,404);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  assert.equal(app.events.length,0);
});

test('Owner AI wire reserves before dispatch and only settles verified Standard usage',async t=>{
  let servedTier='default',dispatches=0;
  const selected=exampleInput('translate','projects','zh');
  const app=await aiFixture({production:true,origin:productionOrigin,async ownerProvider(request){
    dispatches++;
    const body=await request.json();
    assert.equal(body.model,'gpt-6.2-sol');
    assert.equal(body.service_tier,'default');
    assert.deepEqual(body.prompt_cache_options,{mode:'explicit',ttl:'30m'});
    assert.equal(body.store,false);
    assert.deepEqual(JSON.parse(body.input),selected);
    assert.equal(body.tools,undefined);
    assert.equal(app.events.at(-1)?.action,'reserve');
    if(servedTier==='redirect')return Response.redirect('https://other-provider.example.invalid',307);
    return Response.json({status:'completed',model:'gpt-6.2-sol',service_tier:servedTier,
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
        suggestion:'I checked 12 routes using QGIS.',change_notes:[],facts_to_confirm:[],
      })}]}],usage:{input_tokens:1000,output_tokens:50}});
  }});t.after(()=>app.mf.dispose());
  const first=await login(app,'a',productionOrigin),second=await login(app,'b',productionOrigin);
  const input={...selected,binding:null,requestId:randomUUID()};
  const start=(actor,request)=>post(app,actor,request,{origin:productionOrigin});
  app.controls.quota=true;
  assert.equal((await start(first,input)).status,429);
  assert.equal(dispatches,0);
  app.controls.quota=false;
  const result=await start(first,input);
  if(app.providerErrors.length)throw app.providerErrors[0];
  assert.equal(result.status,200,JSON.stringify({reply:await result.clone().json(),dispatches,
    actions:app.events.map(event=>event.action),statuses:[...app.receipts.values()].map(row=>row.state)}));
  assert.equal((await result.json()).synthetic,false);
  assert.deepEqual([...app.receipts.values()].at(-1).usage,{input:1000,output:50});
  assert.equal((await start(first,input)).status,409);
  const receipt={requestId:input.requestId,fingerprint:await aiFingerprint(input)};
  assert.deepEqual(await (await post(app,first,receipt,{origin:productionOrigin,path:'/receipt'})).json(),
    {requestId:input.requestId,state:'complete'});
  assert.equal(app.events.at(-1)?.action,'resolve');
  assert.equal(dispatches,1);
  const observed=bridgeBrowserClient(t,app,()=>first,productionOrigin);
  assert.deepEqual(await submitAi(first.scope,new AbortController().signal,{...input,requestId:randomUUID()},false),
    {state:'ready',data:{suggestion:'I checked 12 routes using QGIS.',change_notes:[],facts_to_confirm:[]}});
  assert.deepEqual(observed.map(({path,method})=>[path,method]),[['/api/ai/suggest','POST'],['/dashboard/ai','HEAD']]);
  assert.equal(dispatches,2);
  servedTier='priority';
  const mismatched=await start(first,{...input,requestId:randomUUID()});
  assert.equal(mismatched.status,502);
  assert.deepEqual(await mismatched.json(),{state:'output-invalid'});
  assert.equal([...app.receipts.values()].at(-1).usage,null);
  assert.equal([...app.receipts.values()].at(-1).state,'failed');
  assert.equal(dispatches,3);
  servedTier='redirect';
  assert.equal((await start(first,{...input,requestId:randomUUID()})).status,502);
  assert.equal([...app.receipts.values()].at(-1).usage,null);
  assert.equal(dispatches,4);
  app.controls.meter='unrecognized-meter';
  assert.equal((await start(second,{...input,requestId:randomUUID()})).status,503);
  assert.equal(dispatches,4);
});

test('removing the Owner provider key blocks new dispatch but preserves original receipt checks',async t=>{
  let dispatched=0;
  const app=await aiFixture({production:true,origin:productionOrigin,ownerProvider(){
    dispatched++;
    return Response.json({status:'completed',model:'gpt-6.2-sol',service_tier:'default',
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
        suggestion:'I checked 12 routes using QGIS.',change_notes:[],facts_to_confirm:[],
      })}]}],usage:{input_tokens:1000,output_tokens:50}});
  }});
  t.after(()=>app.mf.dispose());
  const alice=await login(app,'a',productionOrigin),bob=await login(app,'b',productionOrigin);
  const input=fixture();
  assert.equal((await post(app,alice,input,{origin:productionOrigin})).status,200);
  const receipt={requestId:input.requestId,fingerprint:await aiFingerprint(input)};
  const stopped={mf:app.withoutOwnerProviderKey()};
  t.after(()=>stopped.mf.dispose());
  assert.equal((await post(stopped,alice,fixture(),{origin:productionOrigin})).status,404);
  const receive=(actor,body,headers)=>post(stopped,actor,body,{origin:productionOrigin,path:'/receipt',headers});
  assert.equal((await receive(alice,receipt,{[scopeKey]:bob.scope})).status,409);
  assert.equal((await receive(alice,{...receipt,fingerprint:'b'.repeat(64)})).status,409);
  assert.deepEqual(await (await receive(bob,receipt)).json(),{requestId:input.requestId,state:'unknown'});
  const newSession=await login(stopped,'a',productionOrigin);
  assert.equal((await receive(newSession,receipt)).status,403);

  const observed=bridgeBrowserClient(t,stopped,()=>alice,productionOrigin);
  rememberAiRequest(alice.scope,receipt);
  assert.equal(await reconcileAi(alice.scope,new AbortController().signal,receipt),'result-unavailable');
  assert.equal(readAiRequest(alice.scope),undefined);
  assert.deepEqual(observed.map(({path,method})=>[path,method]),[['/api/ai/suggest/receipt','POST']]);
  assert.equal(dispatched,1);
  assert.deepEqual(app.events.map(row=>row.action),['reserve','finish','resolve','resolve','resolve','resolve']);
  assert.equal(app.receipts.size,1);
});

test('isolated Worker enforces authenticity, request schema, scope, site, record and current revision before issuing suggestions',async t=>{
  const app=await aiFixture();t.after(()=>app.mf.dispose());
  const alice=await login(app,'a'),bob=await login(app,'b');
  const site=app.sites.get(app.auth.ids.A);
  const request=fixture({field:'description',siteId:site.id,section:'projects',recordId:site.record,revision:1});
  for(const [actor,input,headers] of [
    [null,request,{}],[alice,request,{Origin:'https://unknown.example.invalid'}],[alice,request,{[scopeKey]:bob.scope}],
    [alice,{...request,mode:'response-agent'},{}],
  ])assert.ok([400,401,403,409].includes((await post(app,actor,input,{headers})).status));
  assert.equal(app.events.length,0);
  assert.equal((await post(app,bob,request)).status,403);
  assert.equal((await post(app,alice,{...request,binding:{...request.binding,recordId:randomUUID()}})).status,403);
  assert.equal((await post(app,alice,{...request,binding:{...request.binding,revision:0}})).status,409);
  assert.equal(app.receipts.size,0);
  const result=await post(app,alice,request);
  assert.equal(result.status,200,await result.clone().text());
  assert.match(result.headers.get('Cache-Control'),/private, no-store/);
  assert.equal(result.headers.get(scopeKey),alice.scope);
  const output=await result.json();
  assert.equal(output.requestId,request.requestId);
  assert.equal(output.synthetic,true);
  assert.equal(output.model,'mock-s412-v1');
  const receipt={requestId:request.requestId,fingerprint:await aiFingerprint(request)};
  assert.equal((await post(app,bob,request)).status,403);
  assert.equal((await post(app,alice,request)).status,409);
  assert.deepEqual(await (await post(app,alice,receipt,{path:'/receipt'})).json(),{requestId:request.requestId,state:'complete'});
  assert.equal(app.events.filter(event=>event.action==='finish').length,1);
  for(const [setting,value,expected] of [['revoked',true,403],['eligible',false,403],['quota',true,429],['closed',true,404]]){
    const old=app.controls[setting];app.controls[setting]=value;
    assert.equal((await post(app,alice,fixture())).status,expected);
    app.controls[setting]=old;
  }
  const logout=await app.mf.dispatchFetch(localOrigin+'/api/account/logout',{method:'POST',headers:{Origin:localOrigin,Cookie:alice.cookie,'Content-Type':'application/json'},body:'{}'});
  assert.equal(logout.status,200);
  assert.ok([401,403].includes((await post(app,alice,fixture())).status));
  assert.equal(app.receipts.size,1);
});

test('expired sessions and unverified accounts cannot reach the admission transport',async t=>{
  let stamp=Date.now();
  const app=await aiFixture({now:()=>stamp,sessionLifetime:1_000});
  t.after(()=>app.mf.dispose());
  const alice=await login(app,'a');
  stamp+=2_000;
  const expired=await post(app,alice,fixture());
  assert.ok([401,403].includes(expired.status));
  const signup=await app.mf.dispatchFetch(localOrigin+'/api/account/register',{method:'POST',
    headers:{Origin:localOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'unverified@example.invalid',password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD})});
  assert.equal(signup.status,200);
  const unverified=await app.mf.dispatchFetch(localOrigin+'/api/account/login',{method:'POST',
    headers:{Origin:localOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'unverified@example.invalid',password:TEST_PASSWORD})});
  assert.ok([400,403].includes(unverified.status));
  assert.equal(cookieFrom(unverified).includes('__Host-ecv-users-session='),false);
  assert.equal(app.events.length,0);
});

test('inline project title uses the existing Worker admission and deducts one original-key reservation',async t=>{
  const app=await aiFixture();t.after(()=>app.mf.dispose());
  const actor=await login(app,'a');
  const site=app.sites.get(app.auth.ids.A);
  const binding={field:'title',siteId:site.id,section:'projects',recordId:site.record,revision:1};
  const request={...fixture(binding),text:'社区地图',targetDigest:'a'.repeat(64)};
  const first=await post(app,actor,request);
  assert.equal(first.status,200);
  const result=await first.json();
  assert.equal(result.promptVersion,'translate-title-v2');
  assert.equal(result.data.suggestion,'Community Map');
  assert.equal((await post(app,actor,{...request,targetDigest:'b'.repeat(64)})).status,409);
  const second=await post(app,actor,request);
  assert.equal(second.status,409);
  assert.equal(app.events.filter(row=>row.action==='finish').length,1);
  assert.doesNotMatch(JSON.stringify([...app.receipts.values()]),/社区地图|Community Map/);
});

test('an aged reservation rejects late finish and stops blocking a new key at the same site',async t=>{
  const app=await aiFixture();
  t.after(()=>app.mf.dispose());
  const actor=await login(app,'a');
  const original=fixture();
  const arrived=Promise.withResolvers(), release=Promise.withResolvers();
  app.controls.holdFinish=requestId=>{
    assert.equal(requestId,original.requestId);
    arrived.resolve();
    return release.promise;
  };
  const outstanding=post(app,actor,original);
  try{
    await Promise.race([arrived.promise,outstanding.then(()=>assert.fail('original finished before the hold'))]);
    app.controls.holdFinish=null;
    app.controls.agedRequests.add(original.requestId);
    const receipt={requestId:original.requestId,fingerprint:await aiFingerprint(original)};
    const checked=await post(app,actor,receipt,{path:'/receipt'});
    assert.deepEqual([checked.status,(await checked.json()).state],[200,'unknown']);
    assert.equal((await post(app,actor,fixture())).status,200);
  }finally{release.resolve();}
  const late=await outstanding;
  assert.deepEqual([late.status,(await late.json()).state],[503,'unknown']);
  const reservations=[...app.receipts.values()];
  assert.deepEqual(reservations.map(({state,units})=>[state,units]),[['pending',31500],['complete',0]]);
});

function jointEditorSeed(sites){
  return [...sites.values()].flatMap(site=>['projects','experience'].map(section=>({
    siteId:site.id,section,revision:site.revision,
    content:{entries:[{id:site.record,position:0,translations:{
      zh:{title:'合成标题',description:exampleInput('refine',section,'zh').text},
      en:{title:'Synthetic title',description:exampleInput('refine',section,'en').text},
    },...(section==='projects'?{methods:{zh:[],en:[]}}:{})}]},
  })));
}

function bridgeBrowserClient(t,app,currentActor,origin=localOrigin){
  const observed=[];
  t.after(()=>forgetAiRequests());
  t.mock.method(globalThis,'fetch',async (path,init)=>{
    assert.ok(['/dashboard/ai','/api/ai/suggest','/api/ai/suggest/receipt'].includes(path),'unexpected browser client destination');
    assert.equal(init.cache,'no-store');
    const actor=currentActor();
    const headers=new Headers(init.headers);
    headers.set('Cookie',actor.cookie);
    if(init.method==='POST'){
      assert.equal(init.credentials,'same-origin');
      headers.set('Origin',origin);
    }
    const response=await app.mf.dispatchFetch(origin+path,{...init,headers});
    const body=init.method==='POST'?await response.clone().json():null;
    observed.push({path,method:init.method,status:response.status,body});
    if(response.ok&&init.method==='POST')assert.match(response.headers.get('cache-control'),/private, no-store/);
    return response;
  });
  return observed;
}

function editorBaseline(app,site,section){
  return app.editor.previewSections(site.id).find(row=>row.section===section);
}

function projectView(app,site){
  const baseline=editorBaseline(app,site,'projects');
  return applyTextContent(emptyDraft,'projects',baseline.content);
}

test('J7 Worker and browser client rehearse refinement, grounded experience and translation in both directions',async t=>{
  const app=await aiFixture({withEditor:true,textSeed:jointEditorSeed});
  t.after(()=>app.mf.dispose());
  const alice=await login(app,'a'),bob=await login(app,'b');
  const site=app.sites.get(app.auth.ids.A),otherSite=app.sites.get(app.auth.ids.B);
  assert.notEqual(alice.scope,bob.scope);
  const observed=bridgeBrowserClient(t,app,()=>alice);
  const before=structuredClone(app.editor.previewSections(site.id));
  const otherBefore=structuredClone(app.editor.previewSections(otherSite.id));
  const cases=[
    {mode:'refine',section:'projects',source:'en',expected:'I organized the community map in QGIS and checked 12 routes.'},
    {mode:'generate',section:'experience',source:'en',
      expected:'I used SQL to organize 12 survey records. The team reviewed the results.'},
    {mode:'translate',section:'projects',source:'zh',
      expected:'I used QGIS to organize a community map and checked 12 routes.'},
    {mode:'translate',section:'projects',source:'en',expected:'我用 QGIS 整理社区地图，核对了 12 条路线。'},
  ];
  let explicitSave;
  for(const {mode,section,source,expected} of cases){
    const baseline=editorBaseline(app,site,section);
    const location={section,item:'local-'+site.record,field:'description'};
    let draft=applyTextContent(emptyDraft,section,baseline.content);
    const input=exampleInput(mode,section,source);
    if(mode==='translate'){
      draft=adoptAiDraft(draft,location,aiField(draft,location),input.target,'Existing target pending replacement');
    }
    const snapshot=aiField(draft,location), untouched=structuredClone(draft);
    const command={...input,binding:aiDraftTarget(location,baseline),requestId:randomUUID()};
    assert.deepEqual(command.binding,{siteId:site.id,recordId:site.record,section,field:'description',revision:1});
    if(mode!=='generate')assert.equal(snapshot[source],input.text);
    const result=await submitAi(alice.scope,new AbortController().signal,command);
    assert.equal(result.state,'ready',mode+' '+source);
    assert.equal(result.data.suggestion,expected);
    if(mode==='generate'){
      assert.equal(input.facts.outcomes,'');
      assert.ok(result.data.facts_to_confirm.some(note=>/outcomes/i.test(note)));
    }
    assert.deepEqual(draft,untouched);
    assert.equal(readAiRequest(alice.scope),undefined);

    const confirmed=adoptAiDraft(draft,location,snapshot,input.target,result.data.suggestion);
    assert.deepEqual(aiField(confirmed,location),{...snapshot,[input.target]:expected});
    for(const language of ['zh','en']){
      assert.equal(confirmed[section][0].translations[language].title,untouched[section][0].translations[language].title);
    }
    assert.equal(confirmed[section][0].clientId,location.item);
    assert.equal(app.editor.writes,0);
    assert.equal(app.editor.receipts.size,0);
    assert.deepEqual(app.editor.previewSections(site.id),before);
    assert.deepEqual(app.editor.previewSections(otherSite.id),otherBefore);
    if(mode==='refine')explicitSave=textCommand({siteId:site.id,section,content:textContent(section,confirmed),
      expectedRevision:baseline.revision,requestId:randomUUID()});
  }
  assert.deepEqual(observed.map(({method})=>method),cases.flatMap(()=>['POST','HEAD']));
  const mockReplies=observed.filter(row=>row.method==='POST');
  assert.ok(mockReplies.every(({body,status})=>status===200&&body.synthetic===true&&body.model==='mock-s412-v1'&&
    body.usage.input===0&&body.usage.output===0));
  assert.deepEqual([...app.receipts.values()].map(({state,units})=>[state,units]),cases.map(()=>['complete',0]));
  assert.equal(app.events.filter(row=>row.action==='finish').length,cases.length);

  const headers={Origin:localOrigin,'Content-Type':'application/json',Cookie:alice.cookie,[scopeKey]:alice.scope};
  const save=await app.mf.dispatchFetch(localOrigin+resumeTextPath+'/save',{method:'POST',headers,
    body:JSON.stringify(explicitSave)});
  assert.equal(save.status,200);
  assert.deepEqual((await save.json()).snapshot,{siteId:site.id,section:'projects',revision:2,content:explicitSave.content});
  const preview=app.editor.previewSections(site.id).find(row=>row.section==='projects');
  assert.equal(preview.revision,2);
  assert.deepEqual(preview.content,explicitSave.content);
  assert.equal(app.editor.writes,1);
  assert.equal(app.editor.receipts.size,1);
  assert.deepEqual(app.editor.previewSections(otherSite.id),otherBefore);
});

test('J7 late Worker suggestions after an edit, deletion, or account switch do not overwrite the draft',async t=>{
  const app=await aiFixture({withEditor:true,textSeed:jointEditorSeed});
  t.after(()=>app.mf.dispose());
  const alice=await login(app,'a'),bob=await login(app,'b');
  const aliceSite=app.sites.get(app.auth.ids.A),bobSite=app.sites.get(app.auth.ids.B);
  const before=structuredClone(app.editor.previewSections(aliceSite.id));
  const bobBefore=structuredClone(app.editor.previewSections(bobSite.id));
  let actor=alice;
  const observed=bridgeBrowserClient(t,app,()=>actor);
  const location={section:'projects',item:'local-'+aliceSite.record,field:'description'};
  const original=projectView(app,aliceSite),snapshot=aiField(original,location);
  const binding=aiDraftTarget(location,editorBaseline(app,aliceSite,'projects'));
  const command=()=>({...exampleInput('translate','projects','zh'),requestId:randomUUID(),binding});

  async function held(input,whileHeld){
    const arrived=Promise.withResolvers(),release=Promise.withResolvers();
    app.controls.holdFinish=requestId=>{
      assert.equal(requestId,input.requestId);
      arrived.resolve();
      return release.promise;
    };
    const submitted=submitAi(alice.scope,new AbortController().signal,input);
    try{
      await Promise.race([arrived.promise,submitted.then(()=>assert.fail('request was not held in Mock Provider settlement'))]);
      assert.equal(readAiRequest(alice.scope).requestId,input.requestId);
      await whileHeld();
    }finally{
      app.controls.holdFinish=null;
      release.resolve();
    }
    return await submitted;
  }

  let edited,deleted;
  const ready=await held(command(),async()=>{
    edited=adoptAiDraft(original,location,snapshot,'en','Current unsaved edit');
    deleted={...original,projects:[]};
    assert.deepEqual(await submitAi(alice.scope,new AbortController().signal,command()),{state:'pending'});
  });
  assert.equal(ready.state,'ready');
  assert.equal(adoptAiDraft(edited,location,snapshot,'en',ready.data.suggestion),undefined);
  assert.equal(adoptAiDraft(deleted,location,snapshot,'en',ready.data.suggestion),undefined);
  assert.equal(aiField(edited,location).en,'Current unsaved edit');
  assert.deepEqual(await held(command(),()=>{
    actor=bob;
    forgetAiRequests(bob.scope);
  }),{state:'workspace-changed'});
  assert.equal(readAiRequest(alice.scope),undefined);
  assert.equal(readAiRequest(bob.scope),undefined);
  assert.deepEqual(observed.map(row=>row.method),['POST','HEAD','POST','HEAD']);
  assert.equal(app.events.filter(row=>row.action==='reserve').length,2);
  assert.equal(app.editor.writes,0);
  assert.equal(app.editor.receipts.size,0);
  assert.deepEqual(app.editor.previewSections(aliceSite.id),before);
  assert.deepEqual(app.editor.previewSections(bobSite.id),bobBefore);
});

test('isolated Worker rehearses the Responses wire after reservation with only the local provider binding',async t=>{
  const wire=[];
  const app=await aiFixture({providerRehearsal:async request=>{
    assert.equal(request.url,'https://users.ai-provider.example.invalid/v1/responses');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.get('authorization'),null);
    assert.equal(request.headers.get('cookie'),null);
    wire.push(await request.json());
    assert.equal(app.events.at(-1).action,'reserve');
    return Response.json({status:'completed',model:'gpt-6.2-sol',usage:{input_tokens:600,output_tokens:100},
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion:'Community Map',change_notes:[],facts_to_confirm:[]})}]}]});
  }});
  t.after(()=>app.mf.dispose());
  const actor=await login(app,'a');
  const site=app.sites.get(app.auth.ids.A);
  const input={...fixture({siteId:site.id,section:'projects',recordId:site.record,field:'title',revision:1}),
    text:'社区地图',targetDigest:'a'.repeat(64)};
  const reply=await post(app,actor,input);
  assert.equal(reply.status,200,await reply.clone().text());
  const result=await reply.json();
  assert.equal(result.synthetic,true);
  assert.equal(result.data.suggestion,'Community Map');
  assert.equal(wire.length,1);
  const [body]=wire;
  assert.equal(body.model,'gpt-6.2-sol');
  assert.equal(body.store,false);
  assert.deepEqual(body.reasoning,{effort:'low'});
  assert.equal(JSON.parse(body.input).text,'社区地图');
  assert.doesNotMatch(body.input,new RegExp(site.id+'|'+input.requestId));
  assert.equal((await post(app,actor,input)).status,409);
  assert.equal(wire.length,1);
  app.controls.revoked=true;
  assert.equal((await post(app,actor,{...input,requestId:randomUUID()})).status,403);
  assert.equal(wire.length,1);
});
