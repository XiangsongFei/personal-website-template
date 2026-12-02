import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyTextContent,textSections} from '../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {publicationFixture} from './fixtures/publication-rpc.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';

const path='/api/appearance';
const scopeHeader='X-Workspace-Draft-Scope';

test('J5 Worker keeps metadata private and reconciles the same appearance key after a lost response',async t=>{
  let authority,loseResponse=false,malformed=false,restoreCode='PT404';
  const storedVersions=new Map();
  let wireCalls=0;
  const data=new Map();
  const {miniflare,auth,siteA,siteB}=await publicationFixture({
    makeRuntime(options){
      return runtime({
        ...options,bindings:{...options.bindings,USERS_J5_METADATA_MODE:'candidate'},
        serviceBindings:{...options.serviceBindings,USERS_J5_METADATA_RPC:async request=>{
          const url=new URL(request.url);
          assert.equal(url.origin,'https://users.appearance.example.invalid');
          assert.ok(['/rpc/j5_owner_appearance','/rpc/j5_owner_method_pairs','/rpc/j5_owner_site_version',
            '/rpc/j5_owner_private_restore'].includes(url.pathname));
          const pairs=url.pathname.endsWith('j5_owner_method_pairs');
          const principal=authority.principal(request);
          const {target,action,command}=await request.json();
          wireCalls++;
          if(principal?.id!==(target===siteA?auth.ids.A:auth.ids.B))
            return Response.json({code:'42501'},{status:403});
          if(url.pathname.endsWith('/j5_owner_private_restore')){
            assert.equal(action,'restore');
            return Response.json({code:restoreCode},{status:404});
          }
          if(url.pathname.endsWith('/j5_owner_site_version')){
            const basis={siteId:target,introduction:0,sections:Object.fromEntries(textSections.map(key=>[key,0])),
              appearance:0,methodPairs:0,files:0};
            const material={introduction:{schema_version:1,entries:[]},sections:Object.fromEntries(textSections.map(key=>[key,null])),
              appearance:null,methodPairs:[],files:[]};
            if(action==='list')return Response.json({items:[...storedVersions.values()].filter(row=>row.siteId===target)
              .map(({id,name,createdAt})=>({id,name,createdAt})),next:null});
            if(action==='current')return Response.json({basis,material});
            if(action==='version'){
              const version=[...storedVersions.values()].find(row=>row.siteId===target&&row.id===command.id);
              return Response.json(version??{state:'missing'});
            }
            const key=target+command.requestId;
            if(action==='create'&&!storedVersions.has(key))storedVersions.set(key,{siteId:target,id:crypto.randomUUID(),
              name:command.name,createdAt:new Date().toISOString(),basis,material});
            const entry=storedVersions.get(key);
            return Response.json(entry?{state:'confirmed',siteId:target,versionId:entry.id,requestId:command.requestId,basis}:
              {state:'unknown'});
          }
          if(malformed)return Response.json({siteId:siteB,revision:1,appearance:{}});
          const mapKey=url.pathname+':'+target;
          const row=data.get(mapKey);
          if(action==='read')return Response.json(row?.snapshot??{siteId:target,revision:0,
            ...(pairs?{projectRevision:1,pairs:[]}:{appearance:null})});
          if(action==='receipt')return Response.json(row?.requestId===command.requestId?row:{state:'unknown'});
          const snapshot={siteId:target,revision:command.expectedRevision+1,
            ...(pairs?{projectRevision:command.projectRevision,pairs:command.pairs}:{appearance:command.appearance})};
          const receipt={state:'saved',requestId:command.requestId,snapshot};
          data.set(mapKey,receipt);
          return loseResponse?new Response(null,{status:503}):Response.json(receipt);
        }},
      });
    },
  });
  authority=auth;
  t.after(()=>miniflare.dispose());
  async function signIn(name) {
    const context={mf:miniflare,jar:new Map()};
    assert.equal((await request(context,'login',{email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})).status,200);
    const cookie=[...context.jar].map(pair=>pair.join('=')).join('; ');
    const page=await miniflare.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
    return {cookie,scope:page.headers.get(scopeHeader)};
  }
  const call=(actor,suffix='',body,override={},resource=path)=>miniflare.dispatchFetch(TEST_ORIGIN+resource+suffix,{
    method:body?'POST':'GET',headers:{Cookie:actor?.cookie??'',[scopeHeader]:actor?.scope??'',
      ...(body?{Origin:TEST_ORIGIN,'Content-Type':'application/json'}:{}),...override},
    ...(body?{body:JSON.stringify(body)}:{}),
  });
  const alice=await signIn('a'),bob=await signIn('b');
  assert.equal((await call(null)).status,401);
  assert.equal((await call({...bob,scope:alice.scope})).status,409);
  assert.equal(wireCalls,0);
  const empty=await call(alice);
  assert.match(empty.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(await empty.json(),{siteId:siteA,revision:0,appearance:null});
  const command={siteId:siteA,requestId:crypto.randomUUID(),expectedRevision:0,
    appearance:{...defaultPreviewAppearance,palette:'indigo',hidden:['awards','introduction']}};
  assert.equal((await call(bob,'',command)).status,403);
  assert.equal((await call(alice,'',command,{Origin:'https://foreign.example.invalid'})).status,403);
  assert.deepEqual(await (await call(alice,'/receipt',command)).json(),{state:'unknown'});
  loseResponse=true;
  assert.equal((await call(alice,'',command)).status,503);
  const reconciled=await call(alice,'/receipt',command);
  assert.equal(reconciled.status,200);
  assert.deepEqual((await reconciled.json()).snapshot.appearance.hidden,['introduction','awards']);
  assert.deepEqual(await (await call(bob)).json(),{siteId:siteB,revision:0,appearance:null});
  malformed=true;
  assert.equal((await call(alice)).status,503);
  malformed=false;
  loseResponse=false;
  const pairPath='/api/project-method-pairs';
  const pairCall=(actor,suffix='',body)=>call(actor,suffix,body,{},pairPath);
  const [id,projectId,zhMethodId,enMethodId]=Array.from({length:4},()=>crypto.randomUUID());
  const pairs=[{id,projectId,zhMethodId,enMethodId}];
  const pairCommand={siteId:siteA,requestId:crypto.randomUUID(),expectedRevision:0,projectRevision:1,pairs};
  assert.equal((await pairCall(bob,'',pairCommand)).status,403);
  assert.equal((await pairCall(alice,'',{...pairCommand,pairs:[...pairs,...pairs]})).status,400);
  const saved=await pairCall(alice,'',pairCommand);
  assert.equal(saved.status,200);
  assert.deepEqual((await saved.json()).snapshot,{siteId:siteA,revision:1,projectRevision:1,pairs});
  assert.deepEqual(await (await pairCall(bob)).json(),{siteId:siteB,revision:0,projectRevision:1,pairs:[]});

  const versions='/api/site-versions';
  const current=await call(alice,'/current',null,{},versions);
  assert.equal(current.status,200);
  assert.match(current.headers.get('Cache-Control'),/no-store/);
  const currentValue=await current.json();
  assert.equal(currentValue.text.sections.length,9);
  assert.deepEqual(currentValue.text.sections.find(row=>row.section==='projects').content,emptyTextContent('projects'));
  assert.equal(currentValue.text.introduction.record,null);
  const create={siteId:siteA,requestId:crypto.randomUUID(),name:'中英 Release note',expected:currentValue.basis};
  assert.equal((await call(bob,'',create,{},versions)).status,403);
  assert.equal((await call(alice,'',{...create,expected:{...create.expected,files:'4'}},{},versions)).status,400);
  assert.deepEqual(await (await call(alice,'/receipt',create,{},versions)).json(),{state:'unknown'});
  const created=await call(alice,'',create,{},versions);
  assert.equal(created.status,200);
  const confirmed=await created.json();
  assert.deepEqual(await (await call(alice,'/receipt',create,{},versions)).json(),confirmed);
  const detail=await (await call(alice,'/'+confirmed.versionId,null,{},versions)).json();
  assert.equal(detail.name,create.name);
  assert.deepEqual(detail.text,currentValue.text);
  assert.equal((await call(bob,'/'+confirmed.versionId,null,{},versions)).status,404);
  const restore={siteId:siteA,requestId:crypto.randomUUID(),sourceVersionId:crypto.randomUUID(),expected:currentValue.basis};
  const missing=await call(alice,'/restore',restore,{},versions);
  assert.equal(missing.headers.get(scopeHeader),alice.scope);
  assert.deepEqual([missing.status,(await missing.json()).code],[404,'NOT_FOUND']);
  restoreCode='PGRST202';
  const unavailable=await call(alice,'/restore',{...restore,requestId:crypto.randomUUID()},{},versions);
  assert.deepEqual([unavailable.status,(await unavailable.json()).code],[503,'COMMIT_UNKNOWN']);
});
