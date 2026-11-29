import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {browserFlow,acceptedIntroductionZh,projectHistoryFixture} from '../../scripts/s410/history-acceptance.mjs';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {createResumeTextRpc} from '../fixtures/resume-text-rpc.mjs';
import {runtime} from '../runtime.mjs';

const kind = process.argv[2];
assert.ok(['chrome','safari'].includes(kind));
assert.ok(process.env.S410_EVIDENCE);
const evidence = resolve(process.env.S410_EVIDENCE,kind);
mkdirSync(evidence,{recursive:true,mode:0o700});
const root = mkdtempSync(join(tmpdir(),'ecv-s410-driver-'));
const auth = await realAuthority();
const sites = new Map([auth.ids.A,auth.ids.B].map(id=>[id,crypto.randomUUID()]));
const introRecords = new Map([...sites.keys()].map((id,index)=>[id,{
  id:crypto.randomUUID(),position:0,translations:index?{zh:'乙站的合成介绍',en:'Bob synthetic introduction'}:
    {zh:acceptedIntroductionZh,en:'Alice synthetic introduction'},
}]));
const text = createResumeTextRpc(auth,sites);
const {projectRows} = projectHistoryFixture();
const calls = [];
const http = [];
const mutations = [];
let denyBob = false;
let worker,mf,browser,safari,safariPort;

function version(section, number, ordinal) {
  return {id:section+':'+number,number,section,kind:'revision',at:new Date(Date.UTC(2026,10,28,10,ordinal)).toISOString()};
}
const intro = version('introduction',1,9);
const projects = projectRows.map((_,index)=>version('projects',index+1,10+index));
const files = Array.from({length:6},(_,index)=>version('files',index+1,index));
const timeline = [...projects.slice().reverse(),intro,...files.slice().reverse()];
const avatar = {slot:'avatar',name:'alice-after.png',version:crypto.randomUUID()};
const denied = () => Response.json({code:'42501'},{status:403});

async function introduction(request) {
  const actor = auth.principal(request);
  if(!actor)return denied();
  const path = new URL(request.url).pathname;
  const site = sites.get(actor.id);
  if(path==='/rpc/get_my_site')
    return Response.json({schema_version:1,site:{id:site,draft_revision:1},capabilities:{read:true,edit:false,publish:false}});
  assert.equal(path,'/rpc/read_introduction');
  assert.equal((await request.json()).target,site);
  return Response.json({schema_version:1,site_id:site,draft_revision:1,section_revision:1,entries:[introRecords.get(actor.id)]});
}

async function history(request) {
  const actor = auth.principal(request);
  if(!actor)return denied();
  assert.equal(new URL(request.url).href,'https://users.history.example.invalid/rpc/s410_read_history');
  const {view_key:view,args} = await request.json();
  const alice = actor.id===auth.ids.A;
  calls.push({owner:alice?'alice':'bob',view,args});
  if(!alice&&denyBob)return denied();
  const owned = alice?timeline:[intro];
  if(view==='version'){
    const detail = owned.find(item=>item.id===args.id);
    if(!detail)return denied();
    const {section,number} = detail;
    if(section==='introduction'){
      const content = {schema_version:1,entries:[introRecords.get(actor.id)]};
      return Response.json({version:detail,content,current:content});
    }
    if(section==='projects')
      return Response.json({version:detail,content:{entries:projectRows[number-1]},current:{entries:projectRows.at(-1)}});
    return Response.json({version:detail,content:number===6?[]:[avatar],current:[]});
  }
  const rows = owned.filter(item=>(!args.section||args.section===item.section)&&
    (!args.search||args.search==='项目经历'&&item.section==='projects'));
  const offset = args.cursor==='page2'?6:0;
  return Response.json({items:rows.slice(offset,offset+6).map(item=>view==='versions'?item:{
    id:item.id,at:item.at,section:item.section,revision:item.number,versionId:item.id,
    action:item.section==='files'?'assign':'save',
  }),next:rows.length>offset+6?'page2':null});
}

async function actorCookie(ownOrigin,letter) {
  const response = await mf.dispatchFetch(ownOrigin+'/api/account/login',{method:'POST',
    headers:{Origin:ownOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+letter+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);
  const cookies = response.headers.getSetCookie().filter(line=>line.startsWith('__Host-ecv-users-session')).map(line=>{
    const pair = line.split(';',1)[0];
    const equals = pair.indexOf('=');
    return {name:pair.slice(0,equals),value:pair.slice(equals+1),domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
  });
  assert.ok(cookies.length);
  return {cookies};
}

try {
  worker = await openS49UsersWorker({
    root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordDispatched(){},recordHttp(row){http.push(row);},
    makeRuntime(options){
      mf = runtime({bindings:{...options.bindings,USERS_PRIVATE_ASSETS_MODE:'off',USERS_INTRODUCTION_MODE:'synthetic',
        USERS_RESUME_TEXT_MODE:'synthetic',USERS_HISTORY_MODE:'synthetic'},outboundService:request=>auth.fetch(request),
        serviceBindings:{USERS_INTRODUCTION_RPC:introduction,USERS_RESUME_TEXT_RPC:text.rpc,USERS_HISTORY_RPC:history}});
      return {ready:mf.ready,dispose:()=>mf.dispose(),dispatchFetch(url,init){
        if(!['GET','HEAD'].includes(init.method)){
          const path = new URL(url).pathname;
          mutations.push({method:init.method,path});
          assert.equal(path,'/api/account/logout');
        }
        return mf.dispatchFetch(url,init);
      }};
    },
  });
  let safariDriver;
  if(kind==='safari'){
    safariPort = await freeLocalPort();
    safariDriver = 'http://127.0.0.1:'+safariPort;
    safari = startS49Child('/usr/bin/safaridriver',['-p',String(safariPort)],{
      cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safaridriver.log'),
    });
    let ready = false;
    for(let attempt=0;attempt<50&&!ready;attempt++){
      try {ready = (await fetch(safariDriver+'/status',{signal:AbortSignal.timeout(400)})).ok;}
      catch { /* Wait for the dedicated listener. */ }
      if(!ready)await wait(100);
    }
    assert.equal(ready,true,'SAFARI_DRIVER_UNAVAILABLE');
  }
  const alice = await actorCookie(worker.origin,'a');
  const bob = await actorCookie(worker.origin,'b');
  browser = await openS49Browser({kind,origin:worker.origin,evidence,safariDriver});
  await browserFlow(browser,kind,alice,bob,{evidencePrefix:'synthetic-driver',async withDeniedHistory(check){
    denyBob = true;
    try {await check();}
    finally {denyBob = false;}
  }});
  assert.ok(calls.some(call=>call.args.cursor==='page2'));
  assert.ok(calls.some(call=>call.view==='version'&&call.args.id==='projects:2'));
  assert.ok(calls.some(call=>call.view==='version'&&call.args.id==='files:5'));
  assert.ok(http.filter(row=>row.route==='site_data').every(row=>row.noStore));
  assert.equal(text.writes,0);
  assert.equal(mutations.length,kind==='safari'?1:0);
  if(kind==='safari')assert.ok(http.some(row=>row.route==='site_data'&&row.status===403&&row.noStore));
  writeFileSync(join(evidence,'driver-result.json'),JSON.stringify({synthetic:true,backend:'in-memory',
    browser:browser.native.info,historyCalls:calls,workerResponses:http,mutations,passed:true},null,2)+'\n',{mode:0o600});
} catch(error) {
  const page = await browser?.exec(`return {path:location.pathname,title:document.title,
    heading:document.querySelector('.history-workspace h1')?.textContent,status:document.querySelector('.history-status')?.textContent,
    active:document.activeElement?.getAttribute('href'),readyState:document.readyState,
    field:document.querySelector('.editor-introduction textarea[data-edit-locale="zh"]')?.value};`).catch(()=>undefined);
  await browser?.screenshot('synthetic-driver-failure').catch(()=>undefined);
  writeFileSync(join(evidence,'driver-failure.json'),JSON.stringify({synthetic:true,stack:error.stack,
    page,historyCalls:calls,workerResponses:http,mutations},null,2)+'\n',{mode:0o600});
  throw error;
} finally {
  try {await browser?.close();}
  finally {
    await stopS49Child(safari);
    if(safariPort)assert.equal(await localSocketClosed({host:'127.0.0.1',port:safariPort}),true);
    if(worker)assert.equal(await worker.close(),true);
    rmSync(root,{recursive:true,force:true});
  }
}
