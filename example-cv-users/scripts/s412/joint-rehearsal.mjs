import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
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
import {browserJoint,browserManual,browserManualEdit,browserOverlap,createJointScope,overlapCommand} from './native-acceptance.mjs';
import {checkJointPlan,jointRun,targetedRun} from './joint-budget.mjs';
import {aiFingerprint} from '../../lib/ai/fingerprint.ts';
import {aiPath,parseAiCommand} from '../../lib/ai/contract.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {createJ7BrowserProvider} from '../j7/browser-provider.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
assert.ok(process.argv.length===2||process.argv.length===3&&['--overlap-only','--targeted','--mock-wire'].includes(process.argv[2]));
const overlapOnly=process.argv[2]==='--overlap-only';
const targeted=process.argv[2]==='--targeted';
const mockWire=process.argv[2]==='--mock-wire';
const run=targeted?targetedRun:jointRun;
const rehearsalDirectory='.runtime/s4-12';
if(mockWire)mkdirSync(rehearsalDirectory,{recursive:true,mode:0o700});
const output=mockWire
  ? mkdtempSync(join(rehearsalDirectory,'j7-browser-wire.'))
  : join(rehearsalDirectory,targeted?'joint-targeted-rehearsal':overlapOnly?'joint-overlap-rehearsal':'joint-rehearsal');
const browsers=overlapOnly?[['chrome','A']]:[['chrome','A'],['safari','B']];
mkdirSync(output,{recursive:true,mode:0o700});
const receiptPath=join(output,'rehearsal.json');
if(targeted)rmSync(receiptPath,{force:true});
const root=mkdtempSync(join(tmpdir(),'s412-joint-rehearsal-'));
const scope=createJointScope({run});
const witness={stage:'rehearsal',checks:[]};
const wire=mockWire?createJ7BrowserProvider():null;
const mark=(label,data={})=>{witness.checks.push({label,...data});console.log('PASS',label);};
const report=()=>writeFileSync(join(output,'observations.json'),JSON.stringify({...witness,budget:scope.meter.evidence()},null,2)+'\n',{mode:0o600});
let local,driver,driverPort,fixture,origin,receipt;
const send=(path,init)=>scope.dispatch(origin+path,init,{origin,mf:fixture.mf,witness,report});
const manual=()=>({requestId:randomUUID(),mode:'refine',section:'introduction',source:'en',target:'en',binding:null,text:'I reviewed the route map.'});
try{
  checkJointPlan(run);
  if(!overlapOnly){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{
      cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(root,'safari-driver.log'),
    });
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    responseAudit:scope.audit,completeResponses:true,makeRuntime(options){
      origin=options.bindings.USERS_APP_ORIGIN;
      const pending=aiFixture({origin,withEditor:true,jointRehearsal:true,targetedRehearsal:targeted,
        providerRehearsal:wire?.fetch,withRuntime:{handleStructuredLogs:scope.onRuntimeLog}});
      return {ready:pending.then(f=>{fixture=f;return f.mf.ready;}),dispose:async()=>{await (await pending).mf.dispose();},
        async dispatchFetch(target,init){
          return scope.dispatch(target,init,{origin,mf:(await pending).mf,witness,report});
        }};
    }});
  for(const [kind,u] of browsers){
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
    const browser=await openS49Browser({kind,origin,evidence:output,networkAudit:scope.audit,
      safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
    try{
      const actor={cookies,record:site.record,sibling:site.sibling,site:site.id};
      const headers={Origin:origin,'Content-Type':'application/json',Cookie:cookies.map(({name,value})=>name+'='+value).join('; ')};
      if(targeted){
        const head=await send('/dashboard/ai',{method:'HEAD',headers});
        headers[workspaceScopeHeader]=head.headers.get(workspaceScopeHeader);
        assert.equal(head.status,200);
        assert.match(headers[workspaceScopeHeader],/^[a-f0-9]{64}$/);
      }
      const post=(path,body)=>send(path,{method:'POST',headers,body:JSON.stringify(body)});
      const ownReceipt=id=>fixture.receipts.get(site.id+id);
      if(overlapOnly||targeted&&kind==='chrome')await browserOverlap(browser,actor,{readback,mark,dispatchCount:()=>scope.count(),holdFinish(){
        const arrived=Promise.withResolvers(),released=Promise.withResolvers();
        fixture.controls.holdFinish=requestId=>{
          arrived.resolve(requestId);
          return released.promise;
        };
        return {arrived:arrived.promise,release(){fixture.controls.holdFinish=null;released.resolve();}};
      },...(targeted?{
        async onHeld(item,before){
          const command=overlapCommand(actor,item.requestId,before.projectsRevision);
          assert.equal(await aiFingerprint(parseAiCommand(command)),item.fingerprint);
          assert.deepEqual([ownReceipt(item.requestId).state,ownReceipt(item.requestId).units],['pending',31500]);
          const reply=await post(aiPath,command);
          assert.deepEqual([reply.status,(await reply.json()).state],[409,'pending']);
        },
        async onSettled(item){
          const original=await post(aiPath+'/receipt',item);
          assert.deepEqual([original.status,(await original.json()).state],[200,'complete']);
          assert.equal(ownReceipt(item.requestId).units,0);
        },
      }:{} )});
      else if(targeted){
        witness.stage='ai-emergency';
        await browser.native.navigate('/login');
        await browser.native.setCookies(actor.cookies);
        await browserManual(browser,kind,'ready');
        const unknown=manual();
        fixture.controls.unknown='before';
        const outcome=await post(aiPath,unknown);
        assert.deepEqual([outcome.status,(await outcome.json()).state],[503,'unknown']);
        fixture.controls.unknown=false;
        fixture.controls.agedRequests.add(unknown.requestId);
        const item={requestId:unknown.requestId,fingerprint:await aiFingerprint(parseAiCommand(unknown))};
        assert.equal((await (await post(aiPath+'/receipt',item)).json()).state,'unknown');
        const prior=structuredClone(ownReceipt(unknown.requestId)),dispatched=scope.count();
        fixture.controls.closed=true;
        for(const [path,body] of [[aiPath,manual()],[aiPath+'/receipt',item]]){
          const reply=await post(path,body);
          assert.deepEqual([reply.status,(await reply.json()).state],[404,'closed']);
        }
        assert.equal((await send('/dashboard/ai',{method:'HEAD',headers})).status,200);
        await browserManual(browser,kind,'Live AI is unavailable.');
        await browserManualEdit(browser,kind);
        assert.equal(scope.count(),dispatched);
        assert.deepEqual(ownReceipt(unknown.requestId),prior);
        mark('Safari rehearsed active and emergency responses, original key and ordinary editing');
      }
      else await browserJoint(browser,kind,actor,{readback,mark,browserScope:site.id});
      if(targeted&&kind==='chrome'){
        witness.stage='ai-session';
        const before=await post(aiPath,manual());
        assert.deepEqual([before.status,(await before.json()).state],[200,'ready']);
        fixture.controls.expiredSites.add(site.id);
        const dispatched=scope.count(),key=manual();
        const after=await post(aiPath,key);
        assert.deepEqual([after.status,(await after.json()).state],[403,'denied']);
        assert.equal(ownReceipt(key.requestId),undefined);
        assert.equal(scope.count(),dispatched);
        mark('Worker rehearsed expired native-session classification with original credential and no dispatch');
      }
    }
    finally{await browser.close();}
  }
  assert.equal(fixture.editor.writes,overlapOnly||targeted?0:2);
  if(!targeted)assert.equal(fixture.events.filter(row=>row.action==='reserve').length,overlapOnly?2:4);
  assert.equal(scope.count(),overlapOnly?1:4,'WORKER MOCK LOG CAPTURE PRECONDITION');
  const providerWire=wire?.verify();
  if(overlapOnly){
    const responses=witness.aiHttp.filter(row=>row.path==='/api/ai/suggest'&&row.method==='POST');
    assert.deepEqual(responses.map(row=>[row.status,row.noStore]),[[409,true],[200,true]]);
    const {manual,automatic,suggest}=scope.meter.evidence().counts;
    assert.deepEqual([manual,automatic,suggest],[1,1,2]);
    const [first,second]=fixture.events.filter(row=>row.action==='reserve');
    assert.notEqual(first.requestId,second.requestId);
    assert.deepEqual([...fixture.receipts.values()].map(row=>row.state),['complete']);
    mark('Chrome POST responses identify a rejected overlapping request and one complete original');
  }
  await scope.finishAudit({stageDir:output,mark,witness});
  receipt={sourceHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),buildSHA256:previewBuildSHA(),
    browsers:browsers.map(([kind])=>kind),syntheticSaves:fixture.editor.writes,nativeRuns:0,externalCalls:0,complete:true,
    ...(targeted?{targeted:true}:{}),...(providerWire?{providerWire}:{})};
}catch(error){
  console.error('REHEARSAL_FAILED',error);
  throw error;
}finally{
  try{if(local)assert.ok(await local.close());}
  finally{
    try{
      await stopS49Child(driver);
      if(driverPort)await assertClosedSafariPort(driverPort);
    }finally{
      rmSync(root,{recursive:true,force:true});
      report();
    }
  }
}
writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify(receipt));

async function assertClosedSafariPort(port){
  for(let attempt=0;attempt<20;attempt++){
    if(await localSocketClosed({host:'127.0.0.1',port}))return;
    await wait(75);
  }
  throw Error('S412_REHEARSAL_SAFARI_PORT_STILL_OPEN');
}
