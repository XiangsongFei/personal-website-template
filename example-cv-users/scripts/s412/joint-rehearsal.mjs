import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../s49/browser.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from '../s49/native-services.mjs';
import {previewBuildSHA} from '../s48/binding.mjs';
import {aiFixture} from '../../tests/fixtures/ai-assistant.mjs';
import {TEST_PASSWORD,TEST_KEY} from '../../tests/auth-fixture.mjs';
import {browserJoint,createJointScope} from './native-acceptance.mjs';
import {checkJointPlan} from './joint-budget.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
const output='.runtime/s4-12/joint-rehearsal';
mkdirSync(output,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s412-joint-rehearsal-'));
const scope=createJointScope();
const witness={stage:'rehearsal',checks:[]};
const mark=(label,data={})=>{witness.checks.push({label,...data});console.log('PASS',label);};
const report=()=>writeFileSync(join(output,'observations.json'),JSON.stringify({...witness,budget:scope.meter.evidence()},null,2)+'\n',{mode:0o600});
let local,driver,driverPort,fixture,origin;
try{
  checkJointPlan();
  driverPort=await freeLocalPort();
  driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{
    cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(root,'safari-driver.log'),
  });
  for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    responseAudit:scope.audit,completeResponses:true,makeRuntime(options){
      origin=options.bindings.USERS_APP_ORIGIN;
      const pending=aiFixture({origin,withEditor:true,jointRehearsal:true,withRuntime:{handleStructuredLogs:scope.onRuntimeLog}});
      return {ready:pending.then(f=>{fixture=f;return f.mf.ready;}),dispose:async()=>{await (await pending).mf.dispose();},
        async dispatchFetch(target,init){
          return scope.dispatch(target,init,{origin,mf:(await pending).mf,witness,report});
        }};
    }});
  for(const [kind,u] of [['chrome','A'],['safari','B']]){
    const email='user-'+u.toLowerCase()+'@example.invalid';
    const response=await scope.dispatch(origin+'/api/account/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({email,password:TEST_PASSWORD})},{origin,mf:fixture.mf,witness,report});
    assert.equal(response.status,200);
    const cookies=response.headers.getSetCookie().filter(line=>line.startsWith('__Host-ecv-users-session')).map(line=>{
      const entry=line.split(';',1)[0],eq=entry.indexOf('=');
      return {name:entry.slice(0,eq),value:entry.slice(eq+1),domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
    });
    const site=fixture.sites.get(fixture.auth.ids[u]);
    const readback=()=>{
      const snap=fixture.editor.previewSections(site.id).find(row=>row.section==='projects');
      const fields=snap.content.entries[0].translations;
      const receipts=[...fixture.editor.receipts.values()].filter(row=>row.value.snapshot.siteId===site.id);
      return {projectsRevision:snap.revision,projectReceipts:receipts.length,casBasis:receipts[0]?.basis??null,
        projectId:snap.content.entries[0].id,projectCopyHash:sha(JSON.stringify({zh:fields.zh.title,en:fields.en.title}))};
    };
    const browser=await openS49Browser({kind,origin,evidence:output,networkAudit:scope.audit,safariDriver:'http://127.0.0.1:'+driverPort});
    try{await browserJoint(browser,kind,{cookies,record:site.record},{readback,mark,browserScope:site.id});}
    finally{await browser.close();}
  }
  assert.equal(fixture.editor.writes,2);
  assert.equal(fixture.events.filter(row=>row.action==='reserve').length,4);
  assert.equal(scope.count(),4,'WORKER MOCK LOG CAPTURE PRECONDITION');
  await scope.finishAudit({stageDir:output,mark,witness});
  const receipt={sourceHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),buildSHA256:previewBuildSHA(),
    browsers:['chrome','safari'],syntheticSaves:2,nativeRuns:0,externalCalls:0,complete:true};
  writeFileSync(join(output,'rehearsal.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(receipt));
}finally{
  try{if(local)assert.ok(await local.close());}
  finally{
    await stopS49Child(driver);
    if(driverPort)assert.ok(await localSocketClosed({host:'127.0.0.1',port:driverPort}));
    rmSync(root,{recursive:true,force:true});
    report();
  }
}
