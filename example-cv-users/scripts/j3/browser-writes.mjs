import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';
import {verifyJ3Receipts} from './observe-receipts.mjs';

const section='profile';
const operation=resumeTextPath+'/operation';
const limit=16384;
const session=/^__Host-ecv-users-session(?:[.]\d+)?=/;
const cookies=value=>value.split(';').map(pair=>pair.trim()).filter(pair=>session.test(pair)).sort();

async function readBytes(stream){
  assert.ok(stream,'J3_BROWSER_SAVE_BODY');
  const reader=stream.getReader();
  const chunks=[];
  let size=0,finished=false;
  try{
    while(true){
      const item=await reader.read();
      if(item.done){finished=true;return Buffer.concat(chunks,size);}
      size+=item.value.byteLength;
      assert.ok(size<=limit,'J3_BROWSER_SAVE_BODY_LIMIT');
      chunks.push(Buffer.from(item.value));
    }
  }finally{
    if(!finished)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

function deferred(){
  const {promise,resolve}=Promise.withResolvers();
  return {promise,resolve};
}

async function bounded(pending){
  const controller=new AbortController();
  try{
    return await Promise.race([pending,wait(14_000,null,{signal:controller.signal,ref:false}).then(()=>{
      throw Error('J3_BROWSER_SAVE_BARRIER_TIMEOUT');
    })]);
  }finally{controller.abort();}
}

function receiptMatches(body,key,snapshot){
  if(body?.state!=='saved'||body.requestId!==key.requestId||body.digest!==key.digest)return false;
  try{assert.deepEqual(body.snapshot,snapshot);return true;}
  catch{return false;}
}

// Admit exactly the scripted commands from the original Owner. The browser
// generates each request ID. Before forwarding, journal it with its digest,
// basis, subject and Session so an uncertain write can only be reconciled.
export function createJ3BrowserWrites({origin,actor,baseline,dualTab,charge,freeze,record,observe,lookup}){
  assert.equal(baseline.siteId,actor.site,'J3_BROWSER_SAVE_SITE');
  assert.equal(baseline.section,section,'J3_BROWSER_SAVE_SECTION');
  assert.ok(['alice','bob'].includes(actor.label),'J3_BROWSER_SAVE_SUBJECT');
  const boundCookies=cookies(actor.cookie);
  assert.ok(boundCookies.length,'J3_BROWSER_SAVE_COOKIE');
  const accepted='J3 '+actor.label+' saved';
  const newer='J3 '+actor.label+' still editing';
  const stale='J3 stale tab edit';
  const content=structuredClone(baseline.content);
  content.translations.en.name=accepted;
  const expected=[{name:accepted,outcome:'confirmed'},...(dualTab?[{name:stale,outcome:'rejected'}]:[])];
  const snapshot={...baseline,revision:baseline.revision+1,content};
  const arrived=deferred(),release=deferred();
  const entries=[];
  let active,accepting=true,failure;
  const result={accepted,newer,stale,snapshot};

  async function stopUnknown(entry){
    accepting=false;
    if(failure)throw failure;
    failure=Object.assign(Error('J3_BROWSER_SAVE_UNCONFIRMED'),{status:'UNKNOWN'});
    freeze();
    record({...entry.identity,outcome:'UNKNOWN'});
    // Attempt SQL and the app receipt independently. One failing observation
    // must not keep the other from being made with the original identity.
    const [database,app]=await Promise.allSettled([Promise.resolve().then(()=>observe([entry.identity])),
      Promise.resolve().then(()=>lookup(operation,entry.key))]);
    const confirmed=database.status==='fulfilled'&&database.value.outbox===0&&database.value.published===0&&
      database.value.committed?.includes(entry.key.requestId)&&app.status==='fulfilled'&&app.value.status===200&&
      receiptMatches(app.value.value,entry.key,entry.snapshot);
    record({...entry.identity,outcome:confirmed?'reconciled':'unresolved'});
    arrived.resolve(false);
    throw failure;
  }

  async function dispatch({url,headers,body},forward){
    assert.ok(accepting&&!active&&entries.length<expected.length,'J3_BROWSER_SAVE_ADMISSION');
    const dispatchState={settled:deferred()};
    active=dispatchState;
    try{
      assert.ok(url.origin===origin&&url.pathname===resumeTextPath+'/save'&&!url.search&&
        headers.get('origin')===origin&&headers.get('content-type')==='application/json'&&
        headers.get(workspaceScopeHeader)===actor.scope,'J3_BROWSER_SAVE_CONTEXT');
      assert.deepEqual(cookies(headers.get('cookie')??''),boundCookies,'J3_BROWSER_SAVE_COOKIE');
      const bytes=await bounded(readBytes(body));
      const command=textCommand(JSON.parse(bytes.toString('utf8')));
      const plan=expected[entries.length];
      const planned=structuredClone(baseline.content);
      planned.translations.en.name=plan.name;
      assert.equal(command.siteId,actor.site,'J3_BROWSER_SAVE_TARGET');
      assert.equal(command.section,section,'J3_BROWSER_SAVE_MODULE');
      assert.equal(command.expectedRevision,baseline.revision,'J3_BROWSER_SAVE_BASIS');
      assert.deepEqual(command.content,planned,'J3_BROWSER_SAVE_PAYLOAD');
      assert.ok(entries.every(entry=>entry.key.requestId!==command.requestId),'J3_BROWSER_SAVE_DUPLICATE_ATTEMPT');
      const key={siteId:actor.site,section,requestId:command.requestId,expectedRevision:command.expectedRevision,
        digest:await textCommandDigest(command)};
      const entry={key,identity:{...key,uid:actor.uid,sid:actor.sid},snapshot:{...snapshot,content:planned}};
      assert.ok(accepting,'J3_BROWSER_SAVE_CLOSED_BEFORE_DISPATCH');
      charge({workerWrites:1});
      record({...entry.identity,outcome:'pending'});
      entries.push(entry);
      dispatchState.entry=entry;
      let response,value;
      try{
        response=await forward(bytes);
        value=await response.clone().json();
      }catch{return await stopUnknown(entry);}
      if(failure)throw failure;
      const confirmed=response.status===200&&receiptMatches(value,key,entry.snapshot);
      const rejected=response.status===409&&value?.code==='REQUEST_CONFLICT';
      if(!confirmed&&!rejected)return await stopUnknown(entry);
      entry.outcome=confirmed?'confirmed':'rejected';
      record({...entry.identity,outcome:entry.outcome,status:response.status});
      if(entry.outcome!==plan.outcome){
        accepting=false;
        // The exact key is known even if an unexpected CAS result stops
        // the scenario. Preserve evidence independently before teardown.
        await observe(entries.map(row=>row.identity));
        arrived.resolve(false);
        throw Error('J3_BROWSER_SAVE_CAS_OUTCOME');
      }
      if(entries.length===1){
        arrived.resolve(true);
        await bounded(release.promise);
      }
      return response;
    }finally{
      active=undefined;
      dispatchState.settled.resolve();
    }
  }

  async function stop(){
    accepting=false;
    release.resolve();
    const outstanding=active;
    if(!outstanding)return;
    try{await bounded(outstanding.settled.promise);}
    catch{
      if(outstanding.entry&&!outstanding.entry.outcome)return await stopUnknown(outstanding.entry);
      throw Error('J3_BROWSER_SAVE_DRAIN');
    }
  }

  return {...result,dispatch,stop,failure:()=>failure,
    async waitForFirst(){assert.equal(await bounded(arrived.promise),true,'J3_BROWSER_SAVE_FIRST_RESPONSE');},
    releaseFirst:()=>release.resolve(),
    async verify(){
      assert.ok(!active&&!failure&&entries.length===expected.length&&entries.every((entry,i)=>entry.outcome===expected[i].outcome),
        'J3_BROWSER_SAVE_ATTEMPTS');
      accepting=false;
      const first=entries[0];
      const observation=await observe(entries.map(entry=>entry.identity));
      assert.equal(verifyJ3Receipts([first.identity],observation),true,'J3_BROWSER_SAVE_INDEPENDENT_RECEIPT');
      const receipt=await lookup(operation,first.key);
      assert.ok(receipt.status===200&&receiptMatches(receipt.value,first.key,snapshot),'J3_BROWSER_SAVE_ORIGINAL_RECEIPT');
      return {receipt:first.identity,attempts:entries.map(({identity,outcome})=>({...identity,outcome}))};
    }};
}
