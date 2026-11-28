import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {TEST_PASSWORD} from '../../tests/auth-fixture.mjs';
import {introductionRuntime} from '../../tests/fixtures/introduction-rpc.mjs';
import {openDelegatedBrowser,writeScreenshotIndex} from '../s47/delegated.mjs';
import {previewBuildSHA} from './binding.mjs';
import {nativePreviewSafari,previewTransportProbe,runPreviewAcceptance,verifyClosedPreview} from './acceptance.mjs';

async function unusedPort(){
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const {port}=server.address();
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}

assert.ok(process.env.S48_EVIDENCE);
const directory=process.env.S48_EVIDENCE;
mkdirSync(directory,{mode:0o700});
const port=await unusedPort(),safariPort=await unusedPort();
assert.notEqual(port,safariPort);
const origin='https://localhost:'+port;
const driver='http://127.0.0.1:'+safariPort;
const transportProbe=previewTransportProbe();
const counts={textHTTP:0,workerSaves:0,nativeSaves:0,allSaveEntrances:0,lookups:0};
const witness={counts,cases:[],mode:'SYNTHETIC',buildSHA256:previewBuildSHA()};
const report=()=>writeFileSync(join(directory,'rehearsal.json'),JSON.stringify(witness,null,2)+'\n',{mode:0o600});
const checkBudget=(planned=1)=>assert.ok(counts.textHTTP+planned<=336,'REHEARSAL_HTTP_RESERVE');
const take=(...keys)=>{
  if(keys.includes('textHTTP'))checkBudget();
  for(const key of keys)counts[key]++;
  assert.ok(counts.allSaveEntrances<=8);
};
let closedNative=null,gateClosed=false;
const fixture=await introductionRuntime({port,origin,receiptRecovery:true,combinedText:true,
  onRpc:name=>take('textHTTP',...(name==='save_resume_text'?['nativeSaves','allSaveEntrances']:[])),
  filterRpcResponse(name,args,response){
    if(gateClosed&&name==='get_my_site'){
      closedNative={rpc:name,status:503,code:'PT503'};
      return Response.json({code:closedNative.code},{status:closedNative.status});
    }
    return transportProbe.forward(name,args,response);
  },
});
const safari=spawn('/usr/bin/safaridriver',['-p',String(safariPort)],{stdio:'ignore'});
let browser;
try {
  for(let attempt=0;attempt<30;attempt++){
    try {assert.equal((await fetch(driver+'/status',{signal:AbortSignal.timeout(500)})).status,200);break;}
    catch(error){if(attempt===29)throw error;await wait(75);}
  }
  await fixture.mf.ready;
  browser=await openDelegatedBrowser({origin,stageDir:directory,take,witness,checkBudget});
  const [a,b]=['a','b'].map((name,index)=>({name,email:'user-'+name+'@example.invalid',password:TEST_PASSWORD,
    site:fixture.siteIds[index],uid:fixture.auth.ids[name.toUpperCase()]}));
  await browser.signIn(b);
  const bobCookies=await browser.context.cookies(origin);
  await browser.context.clearCookies();
  await browser.signIn(a);
  const Cookie=(await browser.context.cookies(origin)).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'))
    .map(({name,value})=>name+'='+value).join('; ');
  const head=await fixture.mf.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie}});
  const scope=head.headers.get('X-Workspace-Draft-Scope');
  assert.match(scope,/^[a-f0-9]{64}$/);
  gateClosed=true;
  take('textHTTP');
  const closed=await fixture.mf.dispatchFetch(origin+savedPreviewPath,{method:'HEAD',
    headers:{Cookie,'X-Workspace-Draft-Scope':scope}});
  witness.closedGate=verifyClosedPreview(closed,closedNative);
  assert.throws(()=>verifyClosedPreview(closed,{rpc:'get_my_site',status:404,code:'PGRST202'}));
  gateClosed=false;
  console.log('PASS SYNTHETIC closed gate maps native PT503');
  const result=await runPreviewAcceptance({a,b,origin,mf:fixture.mf,browser,bobCookies,transportProbe,
    take,checkBudget,counts,witness,
    adoptBrowserSession:owner=>({...owner,scope:undefined}),
    phase:name=>{witness.stage=name;report();console.log('STAGE',name);},
    mark:(name,details)=>{witness.cases.push({name,...details});report();console.log('PASS',name);},
    observe:(_a,_b,saves,expectedBob)=>{
      assert.equal(saves.filter(row=>row.owner==='b').length,expectedBob);
      assert.equal(fixture.textFixture.writes,saves.length);
    },
    syntheticAuthority:async(type,owner)=>{
      if(type==='revoke')fixture.controls.denied.add(owner.uid);
      else {
        const response=await fixture.mf.dispatchFetch(origin+'/api/account/logout',{method:'POST',
          headers:{Origin:origin,Cookie:owner.cookie,'Content-Type':'application/json'},body:'{}'});
        assert.equal(response.status,200);
      }
    },
    runSafari:options=>nativePreviewSafari({driver,origin,browser,...options}),
  });
  assert.equal(result.failed,false,JSON.stringify(witness.previewFailures));
  witness.outcome='SYNTHETIC_REHEARSAL_PASS';
  console.log(witness.outcome,JSON.stringify(counts));
} catch(error){
  witness.outcome='SYNTHETIC_REHEARSAL_FAIL';
  throw error;
} finally {
  report();
  if(browser)writeScreenshotIndex(directory,browser.index,'S4.8 Chrome 和原生 Safari 合成预演截图');
  await browser?.close();
  await fixture.mf.dispose();
  if(safari.exitCode===null&&safari.signalCode===null){
    const exited=once(safari,'exit');
    safari.kill('SIGTERM');
    await exited;
  }
}
