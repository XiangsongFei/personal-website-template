import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createAcceptanceMeter,j3BrowserLimits} from '../../scripts/j3-j4/plan.mjs';
import {j3BrowserRoute,j3SessionCookie,verifyJ3BrowserFlow,withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {runJ3Persistence} from '../../scripts/j3/persistence.mjs';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {freeLocalPort,localSocketClosed} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {runtime} from '../runtime.mjs';

const [kind,artifact,path,playwright]=process.argv.slice(2);
assert.ok(['chrome','safari'].includes(kind)&&artifact&&path&&playwright);
const evidence=resolve(path);
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'j3-preview-session-'));
let gateway,fixture,fixtureRuntime,safariPort,result;
const routes=[];
const counts={};
const failures=[];
const emails=['user-a@example.invalid','user-b@example.invalid'];
const profile=resumeTextPath+'/profile';
const meter=createAcceptanceMeter('J3');

try{
  const listenPort=await freeLocalPort();
  const origin='https://localhost:'+listenPort;
  const loginByEmail=new Map();
  fixture=await introductionRuntime({origin,receiptRecovery:true,combinedText:true,
    passwordSession(email,reply){loginByEmail.set(email,JSON.parse(Buffer.from(reply.access_token.split('.')[1],'base64url')));},
    makeRuntime(options){fixtureRuntime=runtime(options,artifact);return fixtureRuntime;}});
  gateway=await openS49UsersWorker({root,listenPort,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordDispatched(){},
    recordHttp(item){if(item.route==='local_failure')failures.push(item);},makeRuntime:()=>fixture.mf,
    async dispatch({url,method},send){
      const label=j3BrowserRoute(url,method);
      if(!label){routes.push({label:'unexpected',path:url.pathname,method});throw Error('J3_FIXTURE_ROUTE');}
      meter.take({worker:1});
      counts[label]=(counts[label]??0)+1;
      assert.ok(counts[label]<=j3BrowserLimits[label],'J3_FIXTURE_BROWSER_BUDGET_'+label);
      const response=await send();
      if(label!=='asset')routes.push({label,method,path:url.pathname,status:response.status});
      return response;
    }});
  const direct=(target,{method='GET',actor,body}={})=>fixture.mf.dispatchFetch(origin+target,{method,redirect:'manual',headers:{
    ...(actor?{Cookie:actor.cookie,[workspaceScopeHeader]:actor.scope}:{}),
    ...(body?{Origin:origin,'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const owners=[];
  for(const [index,email] of emails.entries()){
    const signed=await direct('/api/account/login',{method:'POST',body:{email,password:TEST_PASSWORD}});
    assert.equal(signed.status,200);
    const cookie=signed.headers.getSetCookie().filter(x=>x.startsWith('__Host-ecv-users-session')).map(x=>x.split(';',1)[0]).join('; ');
    const page=await direct('/dashboard/editor',{method:'HEAD',actor:{cookie,scope:''}});
    assert.equal(page.status,200);
    const {sub:uid,session_id:sid}=loginByEmail.get(email);
    owners.push({uid,sid,site:fixture.siteIds[index],cookie,scope:page.headers.get(workspaceScopeHeader)});
  }
  await runJ3Persistence({owners,freeze(){throw Error('J3_FIXTURE_UNCERTAIN');},async transport(_route,actor,path,body){
    const res=await direct(path,{actor,method:body?'POST':'GET',body});
    return {status:res.status,value:await res.json()};
  }});
  const first=sampleText('profile');
  const names=[{zh:first.translations.zh.name,en:first.translations.en.name},{zh:'乙 个人资料',en:'Synthetic Bob'}];
  const start=kind==='chrome'?0:1;
  const stop=1-start;
  const active=owners[start];
  const other=owners[stop];
  const before=await (await direct(profile,{actor:active})).json();
  if(kind==='safari')safariPort=await freeLocalPort();
  result=await withJ3Browser({kind,origin,evidence,port:safariPort,root,
    tools:{safari:{path:'/usr/bin/safaridriver'},playwright:{path:playwright}}},async browser=>{
    const checks=await verifyJ3BrowserFlow({browser,origin,initialCookie:active.cookie,first:names[start],second:names[stop],
      async checkUnchanged(){
        assert.deepEqual(await (await direct(profile,{actor:active})).json(),before);
        assert.equal(fixture.textFixture.writes,23);
      },
      async confirmLogout(){
        assert.equal((await direct(profile,{actor:active})).status,401);
      },
      async login(browser){
        await browser.login({email:emails[stop],password:TEST_PASSWORD});
        const current=loginByEmail.get(emails[stop]);
        assert.equal(current.sub,other.uid);
        assert.notEqual(current.session_id,other.sid);
        const cookie=j3SessionCookie(await browser.native.cookies(),origin);
        const page=await direct('/dashboard/editor',{method:'HEAD',actor:{cookie,scope:''}});
        const scope=page.headers.get(workspaceScopeHeader);
        assert.ok(scope);
        assert.notEqual(scope,other.scope);
        const crossed=await direct(profile,{actor:{cookie,scope:active.scope}});
        assert.equal(crossed.status,409);
        assert.equal((await crossed.json()).code,'WORKSPACE_CHANGED');
      },
    });
    assert.equal(checks,true);
    return {browser:browser.native.info,checks};
  });
  assert.deepEqual(failures.filter(event=>!event.clientClosed),[]);
  for(const label of ['preview','preview-head'])assert.equal(routes.filter(row=>row.label===label&&row.status===200).length,2);
  assert.equal(routes.filter(row=>row.label==='login'&&row.status===200).length,1);
  assert.equal(routes.filter(row=>row.label==='logout'&&row.status===200).length,1);
}finally{
  let closed=false;
  try{
    if(gateway)closed=await gateway.close();
    else if(!fixtureRuntime)closed=true;
    else {await fixtureRuntime.dispose();closed=true;}
    assert.ok(closed);
    if(safariPort)assert.ok(await localSocketClosed({host:'127.0.0.1',port:safariPort}));
  }finally{
    writeFileSync(join(evidence,kind+'-receipt.json'),JSON.stringify({synthetic:true,kind,result,counts,routes,failures,meter:meter.snapshot(),closed},null,2)+'\n');
    if(closed)rmSync(root,{recursive:true});
  }
}
