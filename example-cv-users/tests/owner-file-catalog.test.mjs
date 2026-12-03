import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ownerCatalogOrigin,ownerCatalogRoutine,readOwnerCatalogCall,readOwnerCatalogReply} from '../lib/assets/owner-catalog-contract.ts';
import {ownerReferenceOrigin,ownerReferenceRoutine,readOwnerReferenceCall,readOwnerReferenceReply} from '../lib/assets/owner-reference-contract.ts';
import {filesPath} from '../lib/assets/contract.ts';
import {TARGET} from '../lib/config.ts';
import {workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';

const origin='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';

function catalog(name){
  const siteId=randomUUID(),fileId=randomUUID();
  return {siteId,projectIds:[],revision:1,capabilities:{png:false,pdf:false,reference:false},references:{'pdf-en':fileId},
    files:[{id:fileId,name,kind:'pdf-en',size:32,state:'ready',sha256:'a'.repeat(64)}]};
}

async function fixture(t,enabled=true,referenceEnabled=false){
  const auth=await realAuthority({url:authOrigin});
  const rows=new Map([[auth.ids.A,catalog('private-first.pdf')],[auth.ids.B,catalog('private-second.pdf')]]);
  const seen=[];
  const actions=[],receipts=new Map();
  const controls={exposeWrite:false,referenceEnabled:false};
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:authOrigin,USERS_APP_ORIGIN:origin,
    USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSET_CONTENT_MODE:'owner-version',
    ...(enabled?{USERS_OWNER_FILE_CATALOG_MODE:'owner-read-v1'}:{}),
    ...(referenceEnabled?{USERS_OWNER_FILE_REFERENCE_MODE:'owner-v1'}:{})},
    serviceBindings:{
      USERS_PRIVATE_ASSET_CONTENT:()=>assert.fail('catalog must not call Storage'),
      USERS_OWNER_FILE_CATALOG_RPC:async request=>{
        assert.equal(request.url,ownerCatalogOrigin+'/rpc/'+ownerCatalogRoutine);
        assert.equal(request.method,'POST');
        assert.equal(request.headers.has('cookie'),false);
        assert.deepEqual(await request.json(),{});
        const who=auth.principal(request);
        assert.ok(who);
        seen.push(who.id);
        const row=rows.get(who.id);
        return Response.json(controls.exposeWrite?{...row,capabilities:{...row.capabilities,pdf:true}}:row);
      },
      USERS_OWNER_FILE_REFERENCE_RPC:async request=>{
        assert.equal(request.url,ownerReferenceOrigin+'/rpc/'+ownerReferenceRoutine);
        assert.equal(request.headers.has('cookie'),false);
        const who=auth.principal(request);
        assert.ok(who);
        const call=readOwnerReferenceCall(await request.json());
        actions.push({uid:who.id,action:call.action});
        if(call.action==='status')return Response.json({enabled:controls.referenceEnabled});
        const key=who.id+call.args.requestId;
        if(call.action==='receipt')return Response.json(receipts.get(key)??{state:'unknown',requestId:call.args.requestId});
        if(!controls.referenceEnabled)return Response.json({code:'PT503'},{status:503});
        const row=rows.get(who.id);
        if(call.args.expectedRevision!==row.revision)return Response.json({code:'PT409'},{status:409});
        if(!row.files.some(item=>item.id===call.args.assetId))return Response.json({code:'PT404'},{status:404});
        const receipt={requestId:call.args.requestId,state:'ready',assetId:call.args.assetId,revision:row.revision+1};
        receipts.set(key,receipt);
        return Response.json(readOwnerReferenceReply(receipt,call));
      },
    },outboundService:request=>auth.fetch(request)});
  t.after(()=>mf.dispose());
  return {mf,auth,seen,controls,rows,actions};
}

async function login(f,user){
  const response=await f.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const head=await f.mf.dispatchFetch(origin+'/dashboard/files',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=head.headers.get(scopeKey);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

const request=(f,actor,path=filesPath,method='GET',scope=actor?.scope)=>f.mf.dispatchFetch(origin+path,{
  method,headers:actor?{Cookie:actor.cookie,[scopeKey]:scope}:{},
});

test('catalog remains closed by default even when both production bindings exist',async t=>{
  const f=await fixture(t,false),actor=await login(f,'a');
  assert.equal((await request(f,actor)).status,404);
  assert.deepEqual(f.seen,[]);
});

test('the enrolled catalog returns only the current Owner’s ready metadata with mutation capabilities closed',async t=>{
  const f=await fixture(t),first=await login(f,'a'),second=await login(f,'b');
  assert.equal((await request(f,null)).status,401);
  assert.equal((await request(f,first,filesPath,'GET',second.scope)).status,409);
  assert.equal((await request(f,first,filesPath+'?siteId='+f.rows.get(f.auth.ids.B).siteId)).status,404);
  assert.equal((await request(f,first,filesPath+'/upload','POST')).status,404);
  assert.equal((await request(f,first,filesPath+'/reference','POST')).status,404);
  assert.equal((await request(f,first,filesPath+'/operations/'+randomUUID())).status,404);
  assert.deepEqual(f.seen,[]);
  for(const [who,id] of [[first,f.auth.ids.A],[second,f.auth.ids.B]]){
    const response=await request(f,who);
    assert.equal(response.status,200,await response.clone().text());
    assert.match(response.headers.get('Cache-Control'),/no-store/);
    assert.equal(response.headers.get(scopeKey),who.scope);
    assert.deepEqual(await response.json(),f.rows.get(id));
  }
  f.controls.exposeWrite=true;
  assert.equal((await request(f,first)).status,503);
  assert.deepEqual(f.seen,[f.auth.ids.A,f.auth.ids.B,f.auth.ids.A]);
});

test('the catalog wire contract accepts only an empty request and safe references to ready metadata',()=>{
  const ready=catalog('synthetic.pdf');
  assert.deepEqual(readOwnerCatalogCall({}),{});
  assert.throws(()=>readOwnerCatalogCall({siteId:randomUUID()}),{status:400});
  assert.deepEqual(readOwnerCatalogReply(ready),ready);
  assert.throws(()=>readOwnerCatalogReply({...ready,references:{'pdf-en':randomUUID()}}),{status:503});
});

test('the live catalog only enables reference mutation when the Owner reference RPC authorizes it',async t=>{
  const f=await fixture(t,true,true),first=await login(f,'a'),second=await login(f,'b');
  const id=f.rows.get(f.auth.ids.A).files[0].id;
  const command={requestId:randomUUID(),expectedRevision:1,slot:'pdf-en',assetId:id};
  const write=(actor,input,requestOrigin=origin)=>f.mf.dispatchFetch(origin+filesPath+'/reference',{
    method:'POST',headers:{Cookie:actor.cookie,[scopeKey]:actor.scope,Origin:requestOrigin,'Content-Type':'application/json'},
    body:JSON.stringify(input),
  });
  assert.equal((await (await request(f,first)).json()).capabilities.reference,false);
  assert.equal((await write(first,command)).status,503);
  f.controls.referenceEnabled=true;
  assert.equal((await (await request(f,first)).json()).capabilities.reference,true);
  assert.equal((await write(first,command,'https://other-origin.example.invalid')).status,403);
  assert.equal((await write(second,command)).status,404);
  assert.equal((await write(first,{...command,expectedRevision:9})).status,409);
  const sent=await write(first,command);
  assert.equal(sent.status,200,await sent.clone().text());
  assert.equal((await sent.json()).revision,2);
  f.controls.referenceEnabled=false;
  const receiptPath=filesPath+'/operations/'+command.requestId;
  assert.equal((await (await request(f,first,receiptPath)).json()).state,'ready');
  assert.equal((await (await request(f,second,receiptPath)).json()).state,'unknown');
  assert.equal((await request(f,first,filesPath+'/upload','POST')).status,404);
  assert.equal(f.actions.filter(({action})=>action==='reference').length,4);
});
