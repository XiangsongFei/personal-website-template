import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {TARGET} from '../lib/config.ts';
import {introductionPath,workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';
import {emptyTextContent,resumeTextPath,textCommand,textCommandDigest,textSections} from '../lib/editor/resume-text.ts';
import {siteVersionsPath} from '../lib/editor/site-version-persistence.ts';
import {readOwnerMetadataCall,ownerMetadataOrigin} from '../lib/site/owner-metadata-contract.ts';
import {ownerDraftTextOrigin,ownerTextPolicies} from '../lib/site/owner-text-contract.ts';
import {realAuthority,TEST_PASSWORD,TEST_KEY} from './auth-fixture.mjs';
import {createResumeTextRpc} from './fixtures/resume-text-rpc.mjs';
import {runtime} from './runtime.mjs';

const origin='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';

async function factory(t,enrolled=true){
  const auth=await realAuthority({url:authOrigin});
  const sites=new Map([[auth.ids.A,randomUUID()],[auth.ids.B,randomUUID()]]);
  const names=new Map([[auth.ids.A,'Alice synthetic introduction'],[auth.ids.B,'Bob synthetic introduction']]);
  const introIds=new Map([[auth.ids.A,randomUUID()],[auth.ids.B,randomUUID()]]);
  const text=createResumeTextRpc(auth,sites);
  const calls=[],restores=new Map();
  const basis=siteId=>({siteId,introduction:1,sections:Object.fromEntries(textSections.map(section=>[section,0])),
    appearance:0,methodPairs:0,files:0});
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
      USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
      ...(enrolled?{USERS_INTRODUCTION_MODE:'owner-v1',USERS_RESUME_TEXT_MODE:'owner-v1',
        USERS_J5_METADATA_MODE:'owner-v1',USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private'}:{})},
    outboundService:request=>auth.fetch(request),
    serviceBindings:{
      async USERS_OWNER_DRAFT_TEXT_RPC(request){
        const url=new URL(request.url);
        assert.equal(url.origin,ownerDraftTextOrigin);
        const routine=url.pathname.slice('/rpc/'.length);
        const policy=ownerTextPolicies.find(item=>item.routine===routine);
        assert.ok(policy,routine);
        const input=await request.clone().json();
        const call=policy.readCall(input);
        const actor=auth.principal(request);
        assert.ok(actor);
        calls.push({actor:actor.id,routine});
        const siteId=sites.get(actor.id);
        if(routine==='get_my_site')return Response.json({schema_version:1,site:{id:siteId,draft_revision:1},
          capabilities:{read:true,edit:false,publish:false}});
        if(routine==='read_introduction'){
          if(call.target!==siteId)return Response.json({code:'42501'},{status:403});
          return Response.json({schema_version:1,site_id:siteId,draft_revision:1,section_revision:1,
            entries:[{id:introIds.get(actor.id),position:0,translations:{en:names.get(actor.id)}}]});
        }
        return text.rpc(new Request('https://users.resume.example.invalid'+url.pathname,
          {method:'POST',headers:request.headers,body:await request.arrayBuffer()}));
      },
      async USERS_OWNER_DRAFT_METADATA_RPC(request){
        const url=new URL(request.url);
        assert.equal(url.origin,ownerMetadataOrigin);
        const routine=url.pathname.slice('/rpc/'.length),body=await request.json();
        readOwnerMetadataCall(routine,body);
        const actor=auth.principal(request);
        const siteId=sites.get(actor?.id);
        assert.ok(actor);
        calls.push({actor:actor.id,routine});
        if(body.target!==siteId)return Response.json({code:'42501'},{status:403});
        if(routine==='j5_owner_appearance')return Response.json({siteId,revision:0,appearance:null});
        assert.equal(routine,'j5_owner_private_restore');
        const {requestId,sourceVersionId,expected}=body.command;
        const key=actor.id+requestId;
        if(body.action==='receipt')return Response.json(restores.get(key)??{state:'unknown'});
        const next={...expected,sections:Object.fromEntries(textSections.map(section=>[section,expected.sections[section]+1])),
          introduction:expected.introduction+1,appearance:expected.appearance+1,methodPairs:expected.methodPairs+1};
        const receipt={state:'confirmed',siteId,requestId,sourceVersionId,destination:'private-draft',basis:next};
        restores.set(key,receipt);
        return Response.json(receipt);
      },
    }});
  t.after(()=>mf.dispose());
  return {mf,auth,sites,text,calls,basis};
}

async function login(f,user){
  const response=await f.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const head=await f.mf.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=head.headers.get(scopeKey);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

const call=(f,actor,path,input)=>f.mf.dispatchFetch(origin+path,{method:input?'POST':'GET',
  headers:{Cookie:actor.cookie,[scopeKey]:actor.scope,...(input?{Origin:origin,'Content-Type':'application/json'}:{})},
  ...(input?{body:JSON.stringify(input)}:{})});

test('production defaults keep text and restore closed even with private bindings present',async t=>{
  const f=await factory(t,false),alice=await login(f,'a');
  assert.equal((await call(f,alice,introductionPath)).status,404);
  assert.equal((await call(f,alice,resumeTextPath+'/profile')).status,404);
  assert.equal((await call(f,alice,siteVersionsPath+'/restore',{state:'unconfigured'})).status,404);
  assert.deepEqual(f.calls,[]);
});

test('ordinary Owner draft access scopes reads and writes, and reconciles the same restore key',async t=>{
  const f=await factory(t),alice=await login(f,'a'),bob=await login(f,'b');
  const a=await call(f,alice,introductionPath),b=await call(f,bob,introductionPath);
  assert.equal((await a.json()).record.translations.en,'Alice synthetic introduction');
  assert.equal((await b.json()).record.translations.en,'Bob synthetic introduction');
  const {siteId}=await (await call(f,alice,resumeTextPath+'/profile')).json();
  const content=emptyTextContent('profile');
  content.translations.en.name='Private editable name';
  const command=textCommand({siteId,section:'profile',requestId:randomUUID(),expectedRevision:0,content});
  assert.equal((await call(f,bob,resumeTextPath+'/save',command)).status,403);
  assert.equal((await call(f,alice,resumeTextPath+'/save',command)).status,200);
  const key={siteId,section:'profile',requestId:command.requestId,expectedRevision:0,digest:await textCommandDigest(command)};
  assert.deepEqual((await (await call(f,alice,resumeTextPath+'/operation',key)).json()).snapshot.content,content);
  const preview=await call(f,alice,resumeTextPath+'/preview');
  assert.equal(preview.status,200,await preview.clone().text());
  assert.equal(f.calls.some(({routine})=>routine==='read_resume_text_preview'),false);
  const restore={siteId,requestId:randomUUID(),sourceVersionId:randomUUID(),expected:f.basis(siteId)};
  assert.equal((await call(f,bob,siteVersionsPath+'/restore',restore)).status,403);
  const result=await call(f,alice,siteVersionsPath+'/restore',restore);
  assert.equal(result.status,200,await result.clone().text());
  const value=await result.json();
  assert.equal(value.destination,'private-draft');
  assert.deepEqual(await (await call(f,alice,siteVersionsPath+'/restore/receipt',restore)).json(),value);
  assert.equal(f.calls.filter(({routine})=>routine==='j5_owner_private_restore').length,2);
});

test('private text route catalog excludes creation, grants, release and rehearsal-only transport',()=>{
  const names=ownerTextPolicies.map(policy=>policy.routine);
  for(const name of ['create_site','apply_business_grant','publish_site','read_resume_text_preview'])
    assert.ok(!names.includes(name),name);
  assert.throws(()=>readOwnerMetadataCall('j5_owner_private_restore',{target:randomUUID(),action:'publication',command:{}}),
    {status:400});
});
