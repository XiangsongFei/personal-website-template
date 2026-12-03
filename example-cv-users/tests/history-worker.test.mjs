import assert from 'node:assert/strict';
import test from 'node:test';
import {realAuthority,TEST_KEY,TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';
import {TARGET} from '../lib/config.ts';
import {ownerHistoryOrigin,ownerHistoryRoutine,readOwnerHistoryCall,readOwnerHistoryReply} from '../lib/history/owner-history-contract.ts';

const scopeKey='X-Workspace-Draft-Scope';
const root='/api/sites/history';
const time='2026-11-28T10:15:00+00:00';

test('Users Worker history gates the authenticated workspace and isolates a denied or unavailable result',async t=>{
  const auth=await realAuthority();
  const records=[];
  const state=new Map([[auth.ids.A,'allowed'],[auth.ids.B,'allowed']]);
  const mf=runtime({
    bindings:{USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:TEST_ORIGIN,
      USERS_HISTORY_MODE:'synthetic'},
    outboundService:request=>auth.fetch(request),
    serviceBindings:{USERS_HISTORY_RPC:async request=>{
      assert.equal(request.method,'POST');
      assert.equal(new URL(request.url).pathname,'/rpc/s410_read_history');
      const subject=auth.principal(request);
      assert.ok(subject?.id);
      const input=await request.json();
      records.push({id:subject.id,...input});
      const mode=state.get(subject.id);
      if(mode==='denied')return Response.json({code:'42501'},{status:403});
      if(mode==='unavailable')return Response.json({code:'PT503'},{status:503});
      if(mode==='bad-projection')return Response.json({items:[{kind:'unknown'}],next:null});
      if(mode==='empty')return Response.json({items:[],next:null});
      if(input.view_key==='version'){
        if(subject.id!==auth.ids.A||input.args.id!=='skills:1')return Response.json({code:'42501'},{status:403});
        return Response.json({version:{id:'skills:1',at:time,section:'skills',number:1,kind:'revision'},content:{entries:[]},current:null});
      }
      return Response.json({items:[{id:subject.id===auth.ids.A?'skills:1':'profile:1',at:time,action:'save',
        section:subject.id===auth.ids.A?'skills':'profile',revision:1,internal:'unprojected'}],next:null});
    }},
  });
  t.after(()=>mf.dispose());
  const read=(actor,path='/activity',options={})=>mf.dispatchFetch(TEST_ORIGIN+root+path,{
    method:options.method??'GET',headers:{Cookie:actor?.cookie??'',[scopeKey]:actor?.scope??'',...options.headers},
  });
  async function signIn(name){
    const connection={mf,jar:new Map()};
    assert.equal((await request(connection,'login',{email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})).status,200);
    const cookie=[...connection.jar].map(entry=>entry.join('=')).join('; ');
    const page=await mf.dispatchFetch(TEST_ORIGIN+'/dashboard/history',{method:'HEAD',headers:{Cookie:cookie}});
    assert.equal(page.status,200);
    const scope=page.headers.get(scopeKey);
    assert.match(scope,/^[a-f0-9]{64}$/);
    return {connection,cookie,scope};
  }
  assert.equal((await mf.dispatchFetch(TEST_ORIGIN+'/dashboard/history',{redirect:'manual'})).status,303);
  assert.equal((await read(undefined)).status,401);
  const alice=await signIn('a'),bob=await signIn('b');
  assert.equal((await read({...bob,scope:alice.scope})).status,409);
  assert.equal((await read(alice,'/activity?site='+auth.ids.B)).status,400);
  assert.equal((await read(alice,'/activity',{method:'POST'})).status,404);
  assert.equal((await read(alice,'/activity',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.equal(records.length,0);
  const result=await read(alice,'/activity?section=skills');
  assert.equal(result.status,200);
  assert.equal(result.headers.get(scopeKey),alice.scope);
  for(const header of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])assert.match(result.headers.get(header),/no-store/);
  assert.equal(result.headers.getSetCookie().length,0);
  assert.deepEqual(await result.json(),{items:[{id:'skills:1',at:time,section:'skills',action:'save',revision:1}],next:null});
  assert.equal((await (await read(bob)).json()).items[0].id,'profile:1');
  assert.equal((await read(bob,'/version/skills:1')).status,403);
  assert.equal((await read(alice,'/version/skills:1')).status,200);
  state.set(auth.ids.A,'empty');
  assert.deepEqual(await (await read(alice)).json(),{items:[],next:null});
  for(const [mode,status] of [['denied',403],['unavailable',503],['bad-projection',503]]){
    state.set(auth.ids.A,mode);
    const response=await read(alice);
    assert.equal(response.status,status);
    assert.equal('items' in await response.json(),false);
  }
  assert.equal((await request(alice.connection,'logout',{})).status,200);
  assert.equal((await read(alice)).status,401);
});

test('default Worker does not dispatch a private history request',async t=>{
  const mf=runtime();
  t.after(()=>mf.dispose());
  const response=await mf.dispatchFetch(TEST_ORIGIN+root+'/activity');
  assert.equal(response.status,404);
  assert.match(response.headers.get('cache-control'),/no-store/);
});

test('production-shaped Owner history scopes revision and file data to the current account',async t=>{
  const appOrigin='https://admin.example-cv.com',authOrigin='https://'+TARGET+'.supabase.co';
  const auth=await realAuthority({url:authOrigin});
  const calls=[];
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:appOrigin,
    USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
    USERS_HISTORY_MODE:'owner-read-v1',USERS_PUBLICATION_HISTORY_MODE:'candidate'},
    outboundService:request=>auth.fetch(request),serviceBindings:{async USERS_OWNER_HISTORY_RPC(request){
      assert.equal(request.url,ownerHistoryOrigin+'/rpc/'+ownerHistoryRoutine);
      assert.equal(request.headers.get('Cookie'),null);
      const call=readOwnerHistoryCall(await request.json());
      const actor=auth.principal(request);
      assert.ok(actor);
      const section=actor.id===auth.ids.A?'skills':'files';
      calls.push({owner:actor.id,call});
      if(call.view_key==='version'){
        if(call.args.id!==section+':1')return Response.json({code:'42501'},{status:403});
        return Response.json(readOwnerHistoryReply({version:{id:section+':1',at:time,section,number:1,kind:'revision'},content:{entries:[]},current:null},call));
      }
      return Response.json(readOwnerHistoryReply({items:[{id:section+':1',at:time,section,
        action:section==='files'?'assign':'save',revision:1}],next:null},call));
    }}});
  t.after(()=>mf.dispose());
  async function signIn(name){
    const login=await mf.dispatchFetch(appOrigin+'/api/account/login',{method:'POST',
      headers:{Origin:appOrigin,'Content-Type':'application/json'},
      body:JSON.stringify({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})});
    assert.equal(login.status,200);
    const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    const page=await mf.dispatchFetch(appOrigin+'/dashboard/history',{method:'HEAD',headers:{Cookie:cookie}});
    const scope=page.headers.get(scopeKey);
    assert.match(scope,/^[a-f0-9]{64}$/);
    return {cookie,scope};
  }
  const read=(actor,path='/activity',scope=actor.scope)=>mf.dispatchFetch(appOrigin+root+path,
    {headers:{Cookie:actor.cookie,[scopeKey]:scope}});
  const alice=await signIn('a'),bob=await signIn('b');
  assert.equal((await read(alice,'/activity?section=publication')).status,400);
  assert.equal((await read(alice,'/activity',bob.scope)).status,409);
  assert.equal(calls.length,0);
  const response=await read(alice);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  assert.equal(response.headers.get(scopeKey),alice.scope);
  assert.equal((await response.json()).items[0].id,'skills:1');
  assert.equal((await (await read(bob)).json()).items[0].id,'files:1');
  assert.equal((await read(bob,'/version/skills:1')).status,403);
  assert.equal((await read(alice,'/version/skills:1')).status,200);
  assert.deepEqual(calls.map(({owner})=>owner),[auth.ids.A,auth.ids.B,auth.ids.B,auth.ids.A]);
});

test('ordinary history release mode shows the same saved public version and keeps share events private',async t=>{
  const appOrigin='https://admin.example-cv.com',authOrigin='https://'+TARGET+'.supabase.co';
  const auth=await realAuthority({url:authOrigin});
  const calls=[];
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:appOrigin,
    USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
    USERS_HISTORY_MODE:'owner-read-v1',USERS_PUBLICATION_HISTORY_MODE:'owner-release-v1'},
  outboundService:request=>auth.fetch(request),serviceBindings:{async USERS_OWNER_HISTORY_RPC(request){
    assert.equal(request.url,ownerHistoryOrigin+'/rpc/'+ownerHistoryRoutine);
    const actor=auth.principal(request);
    const call=readOwnerHistoryCall(await request.json());
    calls.push({id:actor.id,call});
    assert.equal(call.args.include_publication,'yes');
    if(actor.id!==auth.ids.A)return Response.json({code:'42501'},{status:403});
    if(call.view_key==='version')return Response.json(readOwnerHistoryReply({
      version:{id:'publication:1',at:time,section:'publication',number:1,kind:'published'},
      content:{zh:{name:'公开姓名',introduction:'公开介绍'},en:{name:'Public fixture',introduction:'Published introduction'}},
      current:null,
    },call));
    return Response.json(readOwnerHistoryReply({items:[
      {id:'publication-event:2',at:time,section:'publication',action:'republish',revision:2,versionId:'publication:1'},
      {id:'share-event:4e098acd-488b-445a-b389-f2a2b2f873f5',at:time,section:'files',action:'revoke-share'},
    ],next:null},call));
  }}});
  t.after(()=>mf.dispose());
  async function signIn(name){
    const login=await mf.dispatchFetch(appOrigin+'/api/account/login',{method:'POST',
      headers:{Origin:appOrigin,'Content-Type':'application/json'},
      body:JSON.stringify({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})});
    assert.equal(login.status,200);
    const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    const page=await mf.dispatchFetch(appOrigin+'/dashboard/history',{method:'HEAD',headers:{Cookie:cookie}});
    return {cookie,scope:page.headers.get(scopeKey)};
  }
  const [alice,bob]=await Promise.all([signIn('a'),signIn('b')]);
  const read=(actor,path)=>mf.dispatchFetch(appOrigin+root+path,{headers:{Cookie:actor.cookie,[scopeKey]:actor.scope}});
  const activity=await (await read(alice,'/activity')).json();
  assert.deepEqual(activity.items.map(row=>row.action),['republish','revoke-share']);
  assert.equal(activity.items[0].versionId,'publication:1');
  const version=await (await read(alice,'/version/publication:1')).json();
  assert.equal(version.version.kind,'published');
  assert.equal(version.current,null);
  assert.deepEqual(version.content.fields.find(row=>row.key==='name'&&row.locale==='en'),
    {key:'name',locale:'en',value:'Public fixture'});
  assert.equal((await read(bob,'/version/publication:1')).status,403);
  assert.equal((await read(alice,'/activity?include_publication=yes')).status,400);
  assert.equal(calls.length,3);
});
