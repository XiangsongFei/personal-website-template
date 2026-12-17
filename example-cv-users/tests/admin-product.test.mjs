import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {digest,TARGET,usesOwnerText} from '../lib/config.ts';
import {ownerSetupOrigin,ownerWorkspaceSetupRoutine} from '../lib/site/owner-setup-contract.ts';
import {ownerQualificationOrigin} from '../lib/business/owner-qualification-contract.mjs';
import {realAuthority,TEST_PASSWORD,TEST_OTP,TEST_KEY} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';

const origin='https://admin.example-cv.com',url='https://'+TARGET+'.supabase.co';
const pin=uid=>digest('admin-text:'+TARGET+':'+uid);

async function fixture(t,{optional=false}={}) {
  const auth=await realAuthority({url}), calls=[],siteId=randomUUID();
  const mf=runtime({
    compatibilityFlags:['nodejs_compat','enable_request_signal'],
    bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
      USERS_SUPABASE_URL:url,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
      ...(optional?{USERS_TEXT_RECOVERY_KEY:await digest(randomUUID()),USERS_OWNER_QUALIFICATION_ACTIVITY_MODE:'owner-r3-v1'}:{}),
      USERS_OWNER_TEXT_AUDIENCE:await pin(auth.ids.A),USERS_OWNER_QUALIFICATION_HANDOFF_MODE:'owner-r3-v1',
      USERS_OWNER_SITE_SETUP_MODE:'owner-workspace-v1',USERS_INTRODUCTION_MODE:'owner-v1',USERS_RESUME_TEXT_MODE:'owner-v1'},
    outboundService:r=>auth.fetch(r),
    serviceBindings:{
      USERS_OWNER_QUALIFICATION_HANDOFF(r){
        calls.push([auth.principal(r)?.id,r.url]);
        return new Response(null,{status:204});
      },
      USERS_OWNER_SITE_SETUP_RPC:async r=>{
        calls.push([auth.principal(r)?.id,r.url,await r.json()]);
        return Response.json({state:'private',siteId,creationEnabled:false});
      },
      USERS_OWNER_DRAFT_TEXT_RPC(){calls.push(['unexpected']);return new Response(null,{status:503});},
    },
  });
  t.after(()=>mf.dispose());
  const jar=new Map();
  async function visit(path,data,headers={}){
    const reply=await mf.dispatchFetch(origin+path,{method:data?'POST':'GET',redirect:'manual',
      headers:{...headers,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...(data?{Origin:origin,'Content-Type':'application/json'}:{})},
      ...(data?{body:JSON.stringify(data)}:{})});
    for(const line of reply.headers.getSetCookie()){
      const [pair]=line.split(';'),i=pair.indexOf('=');
      if(/Max-Age=0(;|$)/.test(line))jar.delete(pair.slice(0,i));
      else jar.set(pair.slice(0,i),pair.slice(i+1));
    }
    assert.equal(reply.status,200,path);
    return reply;
  }
  return {visit,calls,id:auth.ids.A};
}

test('verified Owner gets a private saved shortcut after status, while the existing preview remains',async t=>{
  const {visit,calls,id}=await fixture(t);
  await visit('/api/account/login',{email:'user-a@example.invalid',password:TEST_PASSWORD});
  const dash=await visit('/dashboard');
  assert.match(dash.headers.get('cache-control'),/no-store/);
  const html=await dash.text();
  for(const path of ['1','saved','publication'])assert.ok(html.includes('href="/dashboard/editor?preview='+path+'"'));
  assert.deepEqual(calls,[[id,ownerQualificationOrigin+'/after-password-login'],
    [id,ownerSetupOrigin+'/rpc/'+ownerWorkspaceSetupRoutine,{action:'status',args:{}}]]);
});

test('other accounts retain normal sign-in, local editing, account navigation and logout with all bindings present',async t=>{
  const {visit,calls}=await fixture(t,{optional:true});
  await visit('/api/account/login',{email:'user-b@example.invalid',password:TEST_PASSWORD});
  const html=await (await visit('/dashboard')).text();
  assert.ok(html.includes('href="/dashboard/editor?preview=1"')&&html.includes('href="/account"'));
  assert.ok(!html.includes('href="/dashboard/editor?preview=saved"'));
  await visit('/dashboard/editor');
  const editor=await (await visit('/dashboard/editor?_rsc',undefined,{RSC:'1'})).text();
  assert.ok(editor.includes('"introduction":false'));
  assert.ok(editor.includes('"introductionEnabled":false'));
  assert.ok(editor.includes('"resumeTextEnabled":false'));
  assert.ok(editor.includes('"textRecovery":false'));
  assert.ok(editor.includes('"ownerQualificationActivity":false'));
  await visit('/api/account/refresh',{});
  await visit('/api/account/logout',{});
  assert.deepEqual(calls,[]);
});

test('new account confirmation keeps its existing destination and never requests text qualification',async t=>{
  const {visit,calls}=await fixture(t);
  const email='new-person@example.invalid';
  await visit('/api/account/register',{email,password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD});
  const result=await (await visit('/api/account/verify-email',{email,token:TEST_OTP})).json();
  assert.deepEqual([result.code,result.next],['confirmed','/account']);
  await visit('/account');
  assert.deepEqual(calls,[]);
});

test('rollout accepts only exact pins of verified IDs without changing existing modes',async()=>{
  const a=randomUUID(),b=randomUUID(),p=await pin(a),q=await pin(b);
  const enabled=list=>usesOwnerText({USERS_MODE:'production',USERS_OWNER_TEXT_AUDIENCE:list},a);
  for(const list of [q,'',a,p+','+p,p+',',p+' '+q,p+','+q+','+p,'*'])assert.equal(await enabled(list),false);
  assert.equal(await usesOwnerText({USERS_MODE:'production',USERS_OWNER_SITE_SETUP_MODE:'owner-workspace-v1',
    USERS_OWNER_QUALIFICATION_HANDOFF_MODE:'owner-r3-v1',USERS_INTRODUCTION_MODE:'owner-v1',
    USERS_RESUME_TEXT_MODE:'owner-v1'},a),false);
  assert.equal(await enabled(q+','+p),true);
  assert.equal(await usesOwnerText({USERS_MODE:'isolated'},a),true);
});
