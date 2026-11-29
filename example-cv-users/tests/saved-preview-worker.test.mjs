import test from 'node:test';
import assert from 'node:assert/strict';
import {introductionRuntime} from './fixtures/introduction-rpc.mjs';
import {setup,request} from './helpers.mjs';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {savedPreviewPath} from '../lib/editor/saved-preview.ts';
import {resumeTextPath,textSections} from '../lib/editor/resume-text.ts';

async function login(rt, account){
  const connection={...rt,jar:new Map()};
  assert.equal((await request(connection,'login',{email:'user-'+account+'@example.invalid',password:TEST_PASSWORD})).status,200);
  const cookie=[...connection.jar].map(pair=>pair.join('=')).join('; ');
  const check=await rt.mf.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
  assert.equal(check.status,200);
  const scope=check.headers.get('X-Workspace-Draft-Scope');
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope,connection};
}

function read(rt,{cookie,scope},path=savedPreviewPath,method='GET',headers={}){
  return rt.mf.dispatchFetch(TEST_ORIGIN+path,{method,headers:{Cookie:cookie,'X-Workspace-Draft-Scope':scope,...headers}});
}

test('private saved preview is complete, scoped and read-only on the existing Worker transport',async t=>{
  const calls=[];
  const rt=await introductionRuntime({receiptRecovery:true,combinedText:true,onRpc:key=>calls.push(key)});
  t.after(()=>rt.mf.dispose());
  const a=await login(rt,'a'),b=await login(rt,'b');
  const response=await read(rt,a);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('cloudflare-cdn-cache-control'),'no-store');
  assert.equal(response.headers.get('X-Workspace-Draft-Scope'),a.scope);
  assert.equal(response.headers.getSetCookie().length,0);
  const {state,snapshot}=await response.json();
  assert.equal(state,'ready');
  assert.equal(snapshot.siteId,rt.siteIds[0]);
  assert.equal(snapshot.introduction.siteId,snapshot.siteId);
  assert.deepEqual(snapshot.sections.map(row=>row.section),textSections);
  assert.ok(snapshot.sections.every(row=>row.siteId===snapshot.siteId&&row.revision===0));
  assert.equal(calls.length,24);
  assert.ok(calls.every(key=>['get_my_site','read_resume_text','read_introduction'].includes(key)));
  assert.equal(rt.textFixture.writes,0);

  const other=await read(rt,b);
  assert.equal((await other.json()).snapshot.siteId,rt.siteIds[1]);
  assert.equal((await read(rt,{cookie:b.cookie,scope:a.scope})).status,409);
  assert.equal((await read(rt,{cookie:'',scope:a.scope})).status,401);
  assert.equal((await read(rt,a,savedPreviewPath+'?siteId='+rt.siteIds[1])).status,404);
  assert.equal((await read(rt,a,savedPreviewPath,'POST')).status,404);
  assert.equal((await read(rt,a,savedPreviewPath,'GET',{'Sec-Fetch-Site':'cross-site'})).status,403);

  rt.controls.denied.add(rt.auth.ids.A);
  const denied=await read(rt,a);
  assert.equal(denied.status,403);
  assert.equal((await read(rt,a,savedPreviewPath,'HEAD')).status,403);
  rt.controls.denied.clear();
  assert.equal((await request(a.connection,'logout',{})).status,200);
  assert.equal((await read(rt,a,savedPreviewPath,'HEAD')).status,401);
  assert.equal((await read(rt,a,resumeTextPath+'/profile')).status,401);
  assert.equal(rt.textFixture.writes,0);
  assert.ok(calls.every(key=>['get_my_site','read_resume_text','read_introduction'].includes(key)));
});

test('saved preview stays closed without both existing service bindings',async t=>{
  const rt=await setup();
  t.after(()=>rt.mf.dispose());
  const a=await login(rt,'a');
  assert.equal((await read(rt,a)).status,404);
  assert.equal((await read(rt,a,savedPreviewPath,'HEAD')).status,404);
});

test('joint preview rejects incomplete or changed batches and checks current qualification separately',async t=>{
  const calls=[];
  let batches=0;
  let outcome='complete';
  const rt=await introductionRuntime({receiptRecovery:true,combinedText:true,batchedPreview:true,onRpc:key=>calls.push(key),
    async filterRpcResponse(name,args,response){
      if(name!=='read_resume_text_preview'||!response.ok)return response;
      const snapshot=await response.json();
      batches++;
      if(outcome==='missing')snapshot.sections.pop();
      if(outcome==='changed'&&batches%2===0)snapshot.sections.find(row=>row.section==='projects').content={entries:[{
        id:crypto.randomUUID(),position:0,translations:{zh:{title:'changed'}},methods:{zh:[],en:[]},
      }]};
      return Response.json(snapshot);
    },
  });
  t.after(()=>rt.mf.dispose());
  const a=await login(rt,'a');
  const response=await read(rt,a);
  assert.equal(response.status,200);
  const {snapshot}=await response.json();
  assert.equal(snapshot.siteId,rt.siteIds[0]);
  assert.deepEqual(snapshot.sections.map(row=>row.section),textSections);
  assert.deepEqual(calls,['read_resume_text_preview','read_resume_text_preview']);
  const section=await read(rt,a,resumeTextPath+'/projects');
  assert.equal(section.status,200);
  assert.equal(calls.at(-1),'read_my_resume_text');
  outcome='missing';
  assert.equal((await read(rt,a)).status,503);
  outcome='changed';
  batches=0;
  assert.equal((await read(rt,a)).status,409);
  rt.controls.denied.add(rt.auth.ids.A);
  assert.equal((await read(rt,a,savedPreviewPath,'HEAD')).status,403);
  assert.equal(rt.textFixture.writes,0);
});

test('production-shaped Worker keeps private reads closed and the editor entry authenticated',async t=>{
  const app='https://admin.example-cv.com';
  const target='makwjnbubmrmopjhzror';
  let outbound=0;
  const denied=()=>{outbound++;throw Error('Production transport is forbidden by this test');};
  const rt=await setup({runtime:{
    bindings:{USERS_MODE:'production',USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PROJECT_REF:target,
      USERS_SUPABASE_URL:'https://'+target+'.supabase.co',USERS_APP_ORIGIN:app,
      USERS_PUBLISHABLE_KEY:'sb_publishable_SYNTHETIC_REAL_CONTRACT_ONLY',
      USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic'},
    serviceBindings:{USERS_INTRODUCTION_RPC:denied,USERS_RESUME_TEXT_RPC:denied},outboundService:denied,
  }});
  t.after(()=>rt.mf.dispose());
  for(const method of ['GET','HEAD','POST']){
    const response=await rt.mf.dispatchFetch(app+savedPreviewPath,{method});
    assert.equal(response.status,404);
    assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  }
  const page=await rt.mf.dispatchFetch(app+'/dashboard/editor?preview=1',{redirect:'manual'});
  assert.equal(page.status,303);
  assert.equal(page.headers.get('Location'),'/login');
  assert.equal(outbound,0);
});
