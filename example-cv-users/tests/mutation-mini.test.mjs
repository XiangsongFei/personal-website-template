import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {runtime} from './runtime.mjs';
import {realAuthority,TEST_PASSWORD,TEST_OTP,TEST_KEY} from './auth-fixture.mjs';
import {outgoingHeaders} from '../scripts/local-https-boundary.mjs';
import {EXECUTOR,ORIGIN,AUTH,PROJECT,LIMITS,CHANGE_PROFILE,RECOVERY_PROFILE,MUTATION_PROFILES,sha,bindings,createExecutor,validateBatch,approvalStateMatches} from '../scripts/controlled-real.mjs';
const manifest={sourceSha256:'a'.repeat(64),artifactSha256:'b'.repeat(64),toolingSha256:'c'.repeat(64)};
const makeBatch=(profile,id)=>{const m=MUTATION_PROFILES[profile];return {executor:EXECUTOR,id:'S2-USERS-REAL-MUTATION-OFFLINE',profile,primaryBrowser:'Chrome',maxEmails:m.emails,identityRequests:m.identityCap,maxUpstreamTotal:m.total,project:PROJECT,origin:ORIGIN,executionBuild:manifest.sourceSha256,artifactSha256:manifest.artifactSha256,toolingSha256:manifest.toolingSha256,maxUpstreamRequests:{...m.limits},expiresAt:Date.now()+20*60000,authorization:'OFFLINE_TRANSPORT_TEST',currentPasswordPolicy:'ON',accounts:{A:{email:'user-a@example.invalid',userIdSha256:sha(id)}}};};
const deadlineMs=19_500;
async function setup({profile=CHANGE_PROFILE,fault,algorithm='ES256',timeoutClock}={}){
 let syntheticNow=Date.now();const auth=await realAuthority({url:AUTH,algorithm,now:()=>syntheticNow}),batch=makeBatch(profile,auth.ids.A),dir=mkdtempSync(resolve('.runtime/session-mini-'));let hits=0,escaped=0;
 const server=createServer(async(q,r)=>{try{hits++;const chunks=[];for await(const c of q)chunks.push(c);const targeted=q.method==='PUT'&&q.url==='/auth/v1/user';
 if(targeted&&fault==='timeout'){
  // The account handler can await logout before replying to the browser.
  // Release the virtual clock before it registers the cleanup deadline.
  try{timeoutClock.tick(deadlineMs);}finally{timeoutClock.reset();}
  return;
 }
 if(targeted&&fault==='limited'){r.writeHead(429,{'content-type':'application/json'});r.end(JSON.stringify({code:'over_request_rate_limit'}));return;}
 const out=await auth.fetch(new Request(AUTH+q.url,{method:q.method,headers:q.headers,...(!['GET','HEAD'].includes(q.method)?{body:Buffer.concat(chunks)}:{})}));
 if(targeted&&fault==='lost'){q.socket.destroy();return;}
 r.writeHead(out.status,{'content-type':'application/json'});r.end(await out.text());}catch{q.socket.destroy();}});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const port=server.address().port;
 const executor=createExecutor({batch,manifest,dir,key:TEST_KEY,offline:true,timeoutMs:deadlineMs,send:async r=>{
 // Enable the fake deadline before the executor registers its timer. The
 // fixture advances it only after observing the targeted request bytes.
 if(fault==='timeout'&&r.method==='PUT')timeoutClock.enable({apis:['setTimeout']});
 assert.equal(new URL(r.url).origin,AUTH);assert.equal(r.headers.get('content-length'),null);assert.equal(r.headers.get('host'),null);if(profile===RECOVERY_PROFILE&&r.method==='PUT'){const store=await mf.unsafeGetDurableObjectStorage('example-cv-users','RecoveryState',{name:'account:v1:'+sha(PROJECT+'\0'+batch.accounts.A.email)});const rows=await store.exec("SELECT value FROM state WHERE key LIKE 'grant:%'");assert.equal(JSON.parse(rows[0].value).status,'attempted');}return fetch(new Request('http://127.0.0.1:'+port+new URL(r.url).pathname+new URL(r.url).search,{method:r.method,headers:r.headers,...(!['GET','HEAD'].includes(r.method)?{body:await r.arrayBuffer()}:{}),signal:r.signal}),{redirect:'manual'});}});
 const mf=runtime({bindings:bindings(batch,TEST_KEY),unsafeInspectDurableObjects:true,resourcePersistencePath:resolve(dir,'state'),serviceBindings:{USERS_CONTROLLED_EGRESS:r=>executor.outbound(r)},outboundService:()=>{escaped++;throw Error('forbidden');}}),jars={Chrome:new Map(),Safari:new Map()};
 async function request(path,data,browser='Chrome',override){const jar=jars[browser]??new Map();
 const req=new Request(ORIGIN+path,{method:data===undefined?'GET':'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json',Cookie:override??[...jar].map(([k,v])=>k+'='+v).join('; ')},...(data===undefined?{}:{body:JSON.stringify(data)})});
 const res=await executor.dispatch(req,async r=>mf.dispatchFetch(r.url,{method:r.method,headers:r.headers,...(r.method==='POST'?{body:await r.arrayBuffer()}:{}),redirect:'manual'}),browser);
 const h=outgoingHeaders(res);for(const line of h['set-cookie']??[]){const p=line.split(';')[0],i=p.indexOf('=');if(/Max-Age=0(?:;|$)/.test(line))jar.delete(p.slice(0,i));else jar.set(p.slice(0,i),p.slice(i+1));}
 return {status:res.status,location:h.location,body:await res.text(),cookieWritten:!!h['set-cookie']?.length};
 }
 return {mf,auth,batch,dir,executor,request,jars,hits:()=>hits,advance:()=>{syntheticNow+=2000;},close:async()=>{await executor.cleanup();await mf.dispose();executor.close();server.closeAllConnections();await new Promise(ok=>server.close(ok));assert.equal(server.listening,false);assert.equal(escaped,0);}};
}

const P1='SYNTHETIC_MUTATION_NEW_PASSWORD';
const login=c=>({email:c.batch.accounts.A.email,password:TEST_PASSWORD});
const change={currentPassword:TEST_PASSWORD,newPassword:P1,confirmNewPassword:P1,operation:'11111111-1111-4111-8111-111111111111'};
const reset={newPassword:P1,confirmNewPassword:P1};
async function armRequest(c,id,path,data){c.executor.arm(id);return c.request('/api/account/'+path,data);}
async function ready(c){if(c.batch.profile===CHANGE_PROFILE){assert.equal((await armRequest(c,'a-login0','login',login(c))).status,200);assert.equal((await c.request('/account')).status,200);assert.equal((await c.request('/change-password')).status,200);}
else{assert.equal((await c.request('/forgot-password')).status,200);assert.equal((await armRequest(c,'a-recover','recovery-otp-send',{email:c.batch.accounts.A.email})).status,200);assert.equal((await c.request('/api/account/recovery-progress')).status,200);assert.equal((await armRequest(c,'a-verify','recovery-otp-verify',{email:c.batch.accounts.A.email,token:TEST_OTP})).status,200);assert.equal((await c.request('/reset-password')).status,200);assert.equal((await c.request('/api/account/recovery-session')).status,200);}}
async function independent(c){assert.equal((await armRequest(c,c.batch.profile===CHANGE_PROFILE?'a-login1':'a-login2','login',{...login(c),password:P1})).status,200);assert.equal((await c.request('/account')).status,200);assert.equal((await armRequest(c,c.batch.profile===CHANGE_PROFILE?'a-logout2':'a-logout3','logout',{})).status,200);assert.equal((await c.request('/account')).status,303);assert.equal(c.executor.snapshot().next,'complete');}
async function grant(c){const store=await c.mf.unsafeGetDurableObjectStorage('example-cv-users','RecoveryState',{name:'account:v1:'+sha(PROJECT+'\0'+c.batch.accounts.A.email)});return (await store.exec("SELECT value FROM state WHERE key LIKE 'grant:%'")).map(r=>JSON.parse(r.value));}

test('two mutation profiles require exact caps, account UID, one Chrome and independent approval; no network',()=>{
for(const profile of [CHANGE_PROFILE,RECOVERY_PROFILE]){const b=makeBatch(profile,'fake-id');assert.equal(validateBatch(b,manifest,{offline:true}),b);for(const patch of [{maxUpstreamRequests:LIMITS},{maxEmails:4},{identityRequests:99},{maxUpstreamTotal:84},{primaryBrowser:'Safari'},{accounts:{...b.accounts,R:b.accounts.A}}])assert.throws(()=>validateBatch({...b,...patch},manifest,{offline:true}));const m=MUTATION_PROFILES[profile];const live={...b,authorization:'APPROVED',executable:true,approvalReference:'pure-validation-only',configurationLiveRead:'VERIFIED',accountStatus:'EXISTING_CONFIRMED_UID_BOUND',accounts:{A:{email: b.accounts.A.email,userIdSha256:m.uid}}};assert.equal(approvalStateMatches(live),true);assert.throws(()=>validateBatch(live,manifest),/approval_policy_denied/);for(const patch of [{executable:false},{authorization:'NOT_GRANTED'},{accounts:{A:{email: b.accounts.A.email,userIdSha256:'0'.repeat(64)}}}])assert.throws(()=>validateBatch({...live,...patch},manifest));}
});
test('ordinary change stays signed in; one PUT under concurrency, then scoped logout and new-password login',async t=>{
for(const algorithm of ['ES256','HS256']){const c=await setup({algorithm});try{await ready(c);const before=c.hits();for(const path of ['register','verify-email','recovery-otp-send','recovery-otp-verify','reset-password','refresh'])assert.equal((await c.request('/api/account/'+path,{})).status,403);assert.equal(c.hits(),before);c.executor.arm('a-change');assert.equal((await c.request('/api/account/change-password',change,'Safari')).status,403);const res=await Promise.all([1,2,3].map(()=>c.request('/api/account/change-password',change)));assert.deepEqual(res.map(x=>x.status).sort(),[200,403,403]);assert.equal(c.executor.snapshot().counts.passwordUpdate,1);assert.equal((await c.request('/account')).status,200);assert.equal(c.executor.snapshot().openSessions,1);assert.equal((await armRequest(c,'a-logout1','logout',{})).status,200);await independent(c);assert.ok(c.executor.snapshot().total<=21);t.diagnostic(JSON.stringify({profile:c.batch.profile,algorithm,counts:c.executor.snapshot().counts,hits:c.hits()}));}finally{await c.close();}}
});
test('recovery through real API and SQLite DO consumes one grant before PUT and logs out; no ordinary change or resend',async t=>{
for(const algorithm of ['ES256','HS256']){const c=await setup({profile:RECOVERY_PROFILE,algorithm});try{await ready(c);const rows=await grant(c);assert.equal(rows.length,1);assert.ok(rows[0].expires>Date.now()+590000);const before=c.hits();for(const path of ['register','verify-email','change-password','refresh'])assert.equal((await c.request('/api/account/'+path,{})).status,403);assert.equal(c.hits(),before);c.executor.arm('a-reset');const res=await Promise.all([1,2,3].map(()=>c.request('/api/account/reset-password',reset)));assert.deepEqual(res.map(x=>x.status).sort(),[200,403,403]);assert.equal(c.executor.snapshot().openSessions,0);assert.equal((await grant(c))[0].status,'updated');assert.equal((await c.request('/api/account/reset-password',reset)).status,403);assert.equal(c.executor.snapshot().counts.passwordUpdate,1);await independent(c);assert.ok(c.executor.snapshot().total<=16);t.diagnostic(JSON.stringify({profile:c.batch.profile,algorithm,counts:c.executor.snapshot().counts,hits:c.hits()}));}finally{await c.close();}}
});
test('lost update response keeps UNKNOWN and only allows predefined new-password check after confirmed cleanup',async()=>{
for(const profile of [CHANGE_PROFILE,RECOVERY_PROFILE]){const c=await setup({profile,fault:'lost'});try{await ready(c);const action=profile===CHANGE_PROFILE?'change-password':'reset-password';c.executor.arm(profile===CHANGE_PROFILE?'a-change':'a-reset');const res=await c.request('/api/account/'+action,profile===CHANGE_PROFILE?change:reset);assert.equal(res.status,503);assert.equal(JSON.parse(res.body).code,'updateUnknown');assert.equal(c.executor.snapshot().openSessions,0);const hits=c.hits();assert.equal((await c.request('/api/account/'+action,profile===CHANGE_PROFILE?change:reset)).status,403);assert.equal(c.hits(),hits);assert.equal(c.executor.snapshot().counts.passwordUpdate,1);if(profile===RECOVERY_PROFILE)assert.equal((await grant(c))[0].status,'unknown');c.executor.permitUnknownCheck();await independent(c);assert.equal(c.executor.snapshot().unknownStep,profile===CHANGE_PROFILE?'a-change':'a-reset');assert.throws(()=>c.executor.permitUnknownCheck());}finally{await c.close();}}
});
test('update 429 and timeout never release write budget, never open status-login branch on explicit rejection',async t=>{
  for(const profile of [CHANGE_PROFILE,RECOVERY_PROFILE]){
    for(const fault of ['limited','timeout']){
      const c=await setup({profile,fault,timeoutClock:t.mock.timers});
      try{
        await ready(c);
        const action=profile===CHANGE_PROFILE?'change-password':'reset-password';
        const id=profile===CHANGE_PROFILE?'a-change':'a-reset';
        c.executor.arm(id);
        let res;
        try{res=await c.request('/api/account/'+action,profile===CHANGE_PROFILE?change:reset);}
        finally{if(fault==='timeout')t.mock.timers.reset();}
        assert.ok(res.status>=400);
        const hits=c.hits();
        assert.equal((await c.request('/api/account/'+action,profile===CHANGE_PROFILE?change:reset)).status,403);
        assert.equal(c.hits(),hits);
        assert.equal(c.executor.snapshot().counts.passwordUpdate,1);
        assert.throws(()=>c.executor.arm(id));
        if(fault==='limited')assert.throws(()=>c.executor.permitUnknownCheck());
        assert.equal(await c.executor.cleanup(),true);
        if(fault==='timeout'){
          const events=readFileSync(resolve(c.dir,'events.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
          assert.equal(events.filter(e=>e.kind==='transport_failure'&&e.category==='passwordUpdate'&&
            e.cancelReason==='executor_deadline'&&e.networkEntered).length,1);
          assert.equal(events.some(e=>e.kind==='transport_failure'&&e.category==='localLogout'),false);
        }
      }finally{await c.close();}
    }
  }
});
test('wrong account or identity blocks write; shared identity exhaustion leaves cleanup quota',async()=>{
for(const profile of [CHANGE_PROFILE,RECOVERY_PROFILE]){const c=await setup({profile});try{const first=profile===CHANGE_PROFILE?'a-login0':'a-recover',action=profile===CHANGE_PROFILE?'login':'recovery-otp-send';c.executor.arm(first);assert.equal((await c.request('/api/account/'+action,{...login(c),email:'other@example.invalid'})).status,403);assert.equal(c.hits(),0);}finally{await c.close();}}
const c=await setup();try{await ready(c);while(c.executor.snapshot().counts.getUser+c.executor.snapshot().counts.jwks<16)assert.equal((await c.request('/api/account/session')).status,200);const before=c.hits();assert.equal((await c.request('/api/account/session')).status,503);assert.equal(c.hits(),before);assert.equal(await c.executor.cleanup(),true);assert.equal(c.executor.snapshot().counts.localLogout,1);}finally{await c.close();}
});

test('mixed identity never reaches password PUT and leaves only scoped cleanup',async()=>{for(const profile of [CHANGE_PROFILE,RECOVERY_PROFILE]){const c=await setup({profile});try{await ready(c);c.auth.controls.user='mixed';c.executor.arm(profile===CHANGE_PROFILE?'a-change':'a-reset');const res=await c.request('/api/account/'+(profile===CHANGE_PROFILE?'change-password':'reset-password'),profile===CHANGE_PROFILE?change:reset);assert.ok(res.status>=400);assert.equal(c.executor.snapshot().counts.passwordUpdate,0);c.auth.controls.user='ok';assert.equal(await c.executor.cleanup(),true);}finally{await c.close();}}});
