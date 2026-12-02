import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {aiPath,parseAiCommand} from '../../lib/ai/contract.ts';
import {aiFingerprint} from '../../lib/ai/fingerprint.ts';
import {inlineExample} from '../../lib/ai/mock.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {uuid} from '../../lib/business/protocol.mjs';
import {openS49Browser} from '../s49/browser.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';
import {createShareResponseAudit,tokenHits} from '../s411-share/response-audit.mjs';
import {checkJointPlan,jointBudget,jointRun,targetedRun} from './joint-budget.mjs';

export {jointRun,targetedRun};
export const sqlPath='supabase/candidates/s412/01-closed-ai-admission.sql';
const rpcName='s412_ai_admission',rpcSignature='site_api.'+rpcName+'(text,jsonb)';
const receiptPath=aiPath+'/receipt';
const marker='ECVAI412'+randomBytes(14).toString('hex');
const privateMarkers=new Set([marker]);
const sha=value=>createHash('sha256').update(value).digest('hex');
const q=value=>{assert.ok(uuid(value));return "'"+value+"'::uuid";};
const nameHash=value=>typeof value==='string'&&value?sha(value):null;
const fixedHeaders={'Cache-Control':'no-store','Content-Type':'application/json'};

export function verifyJointPreflight(stageDir,sourceHead,buildSHA256,run=jointRun){
  const bound=JSON.parse(readFileSync(join(stageDir,'preflight.json'),'utf8'));
  const replay=JSON.parse(readFileSync(join(stageDir,'rehearsal.json'),'utf8'));
  assert.equal(bound.run,run);
  assert.equal(bound.sourceHead,sourceHead);
  assert.equal(bound.buildSHA256,buildSHA256);
  assert.deepEqual(bound.budget,checkJointPlan(run));
  for(const [path,digest] of Object.entries(bound.files))assert.equal(sha(readFileSync(path)),digest,path);
  assert.equal(replay.sourceHead,sourceHead);
  assert.equal(replay.buildSHA256,buildSHA256);
  assert.deepEqual(replay.browsers,['chrome','safari']);
  if(run===targetedRun)assert.equal(replay.targeted,true);
  assert.equal(replay.complete,true);
  assert.equal(replay.nativeRuns,0);
  assert.equal(replay.externalCalls,0);
}

async function readCommand(body){
  const raw=Buffer.from(typeof body==='string'?body:await new Response(body).arrayBuffer());
  assert.ok(raw.length<=16_000,'JOINT_HTTP_BODY_LIMIT');
  return {raw,value:JSON.parse(raw.toString('utf8'))};
}
function requestBudget(path,method,value){
  if(path===aiPath&&method==='POST'){
    const automatic=typeof value?.targetDigest==='string';
    return {suggest:1,[automatic?'automatic':'manual']:1};
  }
  if(path===receiptPath&&method==='POST')return {receiptHttp:1};
  if(method==='HEAD')return {head:1};
  if(method==='POST'&&['/api/sites/resume-text/save','/api/sites/introduction'].includes(path))return {save:1};
  return {};
}

export function createJointScope({run=jointRun,meter=jointBudget({run})}={}){
  const captured=[],dispatches=[],calls=[];
  const audit=createShareResponseAudit({recordCapture:row=>captured.push(row)});
  audit.registerToken(marker);
  const markerProbe=[marker,Buffer.from(marker).toString('base64'),[...marker].map(x=>'%'+x.charCodeAt(0).toString(16)).join('')];
  assert.ok(markerProbe.every(item=>tokenHits(Buffer.from(item),privateMarkers)===1));
  let installed=false,hold,failNextReserve=false,lose;
  let logMatches=0;
  function onRuntimeLog({message}){
    logMatches+=tokenHits(Buffer.from(message),privateMarkers);
    const match=message.match(/"event":"users_ai_mock_dispatch","requestId":"([0-9a-f-]+)"/);
    if(match&&uuid(match[1]))dispatches.push(match[1]);
  }
  function count(id){return dispatches.filter(key=>!id||key===id).length;}
  function dispatchObservation(){return {total:dispatches.length,keys:dispatches.map(nameHash)};}
  function install({sql,obs,mark}){
    sql(readFileSync(sqlPath,'utf8'));
    installed=true;
    const result=obs(`SELECT json_build_object(
      'closed',(SELECT NOT enabled FROM site_private.s412_ai_runtime WHERE singleton),
      'forcedRls',(SELECT count(*) FROM pg_class WHERE oid IN ('site_private.s412_ai_runtime'::regclass,
        'site_private.s412_ai_grants'::regclass,'site_private.s412_ai_receipts'::regclass) AND relrowsecurity AND relforcerowsecurity),
      'owner',(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='${rpcSignature}'::regprocedure),
      'callable',(SELECT bool_or(has_function_privilege(role,'${rpcSignature}','EXECUTE'))
        FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role),
      'guardedExecutor',(SELECT NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolinherit)
        FROM pg_roles WHERE rolname='ecv_s412_executor'));`);
    assert.deepEqual(result,{closed:true,forcedRls:3,owner:'ecv_s412_executor',callable:false,guardedExecutor:true});
    mark('AI closed SQL, forced RLS and least-privilege RPC',result);
    sql(`GRANT EXECUTE ON FUNCTION ${rpcSignature} TO authenticated;`);
  }
  async function closedProbe({a,dbRequest,stage,mark}){
    meter.step(stage(),{http:1,receiptRpc:1});
    const result=await dbRequest(rpcName,{action:'receipt',args:{requestId:randomUUID(),fingerprint:'0'.repeat(64)}},a.token);
    assert.deepEqual([result.status,result.value.code],[503,'PT503']);
    mark('PostgREST loaded AI RPC while business remains closed',{status:result.status,code:result.value.code});
  }
  function addGrant(sql,actor,stage){
    meter.step(stage,{aiGrant:1});
    sql(`INSERT INTO site_private.s412_ai_grants(grant_id,site_id,uid,sid,starts_at,expires_at)
      SELECT g.id,${q(actor.site)},g.auth_user_id,g.auth_session_id,clock_timestamp()-interval '1 second',
        least(g.expires_at,clock_timestamp()+interval '23 minutes')
      FROM site_private.business_session_grants g WHERE g.id=${q(actor.grant)}
        AND (g.auth_user_id,g.auth_session_id)=(${q(actor.uid)},${q(actor.sid)}) AND g.revoked_at IS NULL;`);
  }
  function enable({sql,actors,stage}){
    for(const actor of actors)addGrant(sql,actor,stage());
    sql('UPDATE site_private.s412_ai_runtime SET enabled=true WHERE singleton;');
  }
  function emergency(sql){
    sql("BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('s412-ai-admission-v1',0)); UPDATE site_private.s412_ai_runtime SET enabled=false WHERE singleton; COMMIT;");
  }
  function close({sql,obs,mark,witness}){
    if(!installed)return;
    emergency(sql);
    sql(`UPDATE site_private.s412_ai_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      REVOKE EXECUTE ON FUNCTION ${rpcSignature} FROM authenticated;`);
    const result=obs(`SELECT json_build_object('enabled',(SELECT enabled FROM site_private.s412_ai_runtime WHERE singleton),
      'activeAiGrants',(SELECT count(*) FROM site_private.s412_ai_grants WHERE revoked_at IS NULL),
      'aiCallable',(SELECT bool_or(has_function_privilege(role,'${rpcSignature}','EXECUTE'))
        FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role),
      'uncertainChargesRetained',(SELECT count(*) FROM site_private.s412_ai_receipts
        WHERE state IN ('pending','unknown') AND units=31500),
      'uncertainChargesReleased',(SELECT count(*) FROM site_private.s412_ai_receipts
        WHERE state IN ('pending','unknown') AND units<>31500));`);
    witness.aiClosed=result;
    assert.equal(result.enabled,false);
    assert.equal(result.activeAiGrants,0);
    assert.equal(result.aiCallable,false);
    assert.equal(result.uncertainChargesReleased,0);
    mark('independent AI gate, qualification, execute revoke and UNKNOWN accounting',result);
  }
  async function fromWorker(request,{dbRequest,trustedTokens,stage,report}){
    assert.equal(request.url,'https://users.ai-admission.example.invalid/rpc/'+rpcName);
    assert.equal(request.method,'POST');
    const token=request.headers.get('authorization')?.slice('Bearer '.length);
    assert.ok(token&&trustedTokens.has(token));
    const {action,args}=await request.json();
    assert.ok(['reserve','receipt','finish'].includes(action)&&uuid(args.requestId));
    if(action==='finish')meter.assertFinish(args.requestId);
    meter.step(stage(),{http:1,[action==='receipt'?'receiptRpc':action]:1});
    const entry={action,requestHash:nameHash(args.requestId)};
    calls.push(entry);
    if(action==='reserve'&&failNextReserve){
      failNextReserve=false;entry.status=503;entry.testWithheld=true;report();
      return Response.json({code:'LOCAL_BUDGET_UNAVAILABLE'},{status:503});
    }
    if(action==='finish'&&hold){
      const gate=hold;
      hold=undefined;
      gate.arrive(args.requestId);
      await gate.release;
    }
    if(action==='finish'&&lose?.id===args.requestId&&lose.when==='before'){
      lose=undefined;entry.status=503;entry.testWithheld=true;report();
      return Response.json({code:'LOCAL_FINISH_UNCONFIRMED'},{status:503});
    }
    const result=await dbRequest(rpcName,{action,args},token);
    Object.assign(entry,{status:result.status,state:result.value.state,
      code:typeof result.value.code==='string'&&/^(?:PGRST[0-9]+|[A-Z0-9]{5})$/.test(result.value.code)?result.value.code:undefined,
      reusedSocket:!!result.reusedSocket});
    if(action==='reserve'&&result.status===200&&result.value.state==='reserved')meter.whenReserved(args.requestId);
    if(action==='finish'&&result.status===200&&result.value.state==='settled')meter.removePending(args.requestId);
    report();
    if(action==='finish'&&lose?.id===args.requestId&&lose.when==='after'){
      lose=undefined;entry.testWithheld=true;report();
      return Response.json({code:'LOCAL_FINISH_RESPONSE_LOST'},{status:503});
    }
    return Response.json(result.value,{status:result.status});
  }
  async function dispatch(target,init,{origin,mf,witness,report}){
    const url=new URL(target),method=init.method??'GET';
    assert.equal(url.origin,origin);
    const allowedPost=new Set([aiPath,receiptPath,'/api/account/login','/api/account/logout',
      '/api/sites/resume-text/save','/api/sites/resume-text/operation','/api/sites/introduction','/api/sites/introduction/receipt']);
    assert.ok(['GET','HEAD'].includes(method)||method==='POST'&&allowedPost.has(url.pathname),'S412_WORKER_ROUTE_OUT_OF_SCOPE');
    let forwarded=init,data;
    if(method==='POST'&&(url.pathname===aiPath||url.pathname===receiptPath)){
      const command=await readCommand(init.body);
      data=command.value;
      forwarded={...init,body:command.raw};
    }
    meter.step(witness.stage,{http:1,...requestBudget(url.pathname,method,data)});
    const response=await mf.dispatchFetch(target,forwarded);
    (witness.aiHttp??=[]).push({method,path:url.pathname,stage:witness.stage,status:response.status,
      noStore:/\bno-store\b/.test(response.headers.get('cache-control')??'')});
    report();
    return response;
  }
  function holdNextFinish(){
    assert.equal(hold,undefined);
    const arrived=Promise.withResolvers(),release=Promise.withResolvers();
    hold={arrive:arrived.resolve,release:release.promise};
    return {arrived:arrived.promise,release:release.resolve};
  }
  async function finishAudit({stageDir,mark,witness,credentials=[],postgresLog}){
    const auditTokens=new Set([...privateMarkers,...credentials]);
    const result=await audit.scan(auditTokens);
    const files=[['gotrue',join(stageDir,'gotrue.log')],['postgrest',join(stageDir,'postgrest.log')],['postgres',postgresLog]];
    const logScans=files.filter(([,path])=>path&&existsSync(path))
      .map(([service,path])=>({service,marked:tokenHits(readFileSync(path),auditTokens)}));
    const summary={...result,positiveControl:markerProbe.length,logScans,workerLogMatches:logMatches,dispatch:dispatchObservation(),
      nativeCalls:calls,captureRows:captured.length};
    writeFileSync(join(stageDir,'response-audit.json'),JSON.stringify(summary,null,2)+'\n',{mode:0o600});
    witness.aiPrivacy={requests:result.requests,browsers:result.browsers,scanned:result.scanned,missing:result.missing,
      interrupted:result.interrupted,unreadable:result.unreadable,leaks:result.matches.length+logMatches+logScans.reduce((sum,row)=>sum+row.marked,0)};
    assert.equal(witness.aiPrivacy.leaks,0,'S412_PRIVACY_MATCH');
    assert.deepEqual([result.missing,result.duplicate,result.uncorrelated,result.unreadable,result.interrupted],[0,0,0,0,0]);
    if(result.requests)mark('AI complete response capture and positive encoded leak controls',witness.aiPrivacy);
  }
  return {audit,onRuntimeLog,meter,install,enable,addGrant,closedProbe,close,emergency,fromWorker,dispatch,calls,count,
    holdNextFinish,finishAudit,loseFinish(id,when){assert.ok(!lose&&uuid(id));lose={id,when};},
    denyBudget(){assert.ok(!failNextReserve);failNextReserve=true;}};
}

const introText='我用 Figma 整理社区导航设计方案。';
const introTranslation='I used Figma to put together community navigation designs.';
const scopeCheck='.translation-settings [role=switch]';
const projectZh='.editor-pane [data-edit-field="title"][data-edit-locale="zh"]';
const projectEn='.editor-pane [data-edit-field="title"][data-edit-locale="en"]';
const inputValue=(browser,selector)=>browser.exec('return document.querySelector(arguments[0])?.value;',selector);
async function fill(browser,selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await editField(browser,selector,value);
}
async function editField(browser,selector,value){
  await browser.exec(`const element=document.querySelector(arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set.call(element,arguments[1]);
    element.dispatchEvent(new Event('input',{bubbles:true}));
    element.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}
async function click(browser,kind,selector){
  if(kind==='chrome')return browser.native.pointerClick(selector);
  const locate=`const element=document.querySelector(arguments[0]);if(!element||element.disabled)return false;
    element.scrollIntoView({block:'center',inline:'nearest'});
    const box=element.getBoundingClientRect(),x=Math.round(box.left+box.width/2),y=Math.round(box.top+box.height/2);
    return element.contains(document.elementFromPoint(x,y))?[x,y]:false;`;
  await browser.ready(locate,selector);
  await browser.native.clickAt(...await browser.exec(locate,selector));
}
async function locale(browser,kind){
  await browser.ready('return !!document.querySelector(".dashboard[data-settings-ready]");');
  const english='.dashboard .ui-locale-switch button:last-child';
  const isEnglish='return document.documentElement.lang==="en";';
  if(await browser.exec(isEnglish))return;
  await browser.ready('return document.querySelector(arguments[0])?.textContent.trim()==="English";',english);
  for(let retry=0;retry<(kind==='safari'?3:1);retry++){
    await browser.native.pointerClick(english);
    for(let check=0;check<8;check++){
      if(await browser.exec(isEnglish))return;
      await wait(50);
    }
  }
  await browser.ready(isEnglish);
}
async function translationSetting(browser,kind,enabled){
  await browser.native.navigate('/dashboard/ai');
  await browser.ready('return !!document.querySelector(arguments[0]);',scopeCheck);
  await locale(browser,kind);
  const state=await browser.exec('return document.querySelector(arguments[0]).getAttribute("aria-checked")==="true";',scopeCheck);
  if(state!==enabled){
    await click(browser,kind,'.s412-ai-settings .media-menu-trigger');
    await click(browser,kind,scopeCheck);
    if(enabled)await click(browser,kind,'.translation-confirm .media-button-primary');
    await browser.ready('return document.querySelector(arguments[0])?.getAttribute("aria-checked")===String(arguments[1]);',scopeCheck,enabled);
  }
}
async function editor(browser,kind,section){
  await browser.native.navigate('/dashboard/editor#'+section);
  await browser.ready('return !!document.querySelector(".resume-editor")&&location.hash===arguments[0];','#'+section);
  await locale(browser,kind);
}
async function undo(browser,kind){
  const button='.editor-action-buttons button:first-child';
  if(await browser.exec('return document.querySelector(arguments[0])?.disabled===false;',button))await click(browser,kind,button);
}
export async function browserManual(browser,kind,expected){
  await browser.native.navigate('/dashboard/ai');
  const action='.s412-ai-submit .media-button-primary';
  await locale(browser,kind);
  await fill(browser,'.s412-ai-controls label:nth-of-type(2) select','en');
  await fill(browser,'.s412-ai-main-field textarea',inlineExample('introduction','en'));
  await click(browser,kind,'.s412-ai-check input');
  await click(browser,kind,action);
  await browser.ready('return !!document.querySelector(".s412-ai-result textarea, .s412-ai-error");');
  if(expected==='ready')assert.equal(await browser.exec('return document.querySelector(".s412-ai-result textarea")?.value;'),
    'I used Figma to organize community navigation designs.');
  else assert.equal(await browser.exec('return document.querySelector(".s412-ai-error")?.textContent;'),expected);
}
export async function browserManualEdit(browser,kind){
  await editor(browser,kind,'projects');
  await click(browser,kind,'.record-title');
  await fill(browser,projectEn,'Temporary manual edit');
  assert.equal(await inputValue(browser,projectEn),'Temporary manual edit');
  await undo(browser,kind);
}
async function typeComposition(browser,selector,value){
  await browser.exec('document.querySelector(arguments[0]).dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));',selector);
  await fill(browser,selector,value);
  await wait(1650);
  assert.equal(await browser.exec('return document.querySelectorAll("[data-translation-ghost]").length;'),0);
  await browser.exec('document.querySelector(arguments[0]).dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:arguments[1]}));',selector,value);
}
async function ghost(browser,selector,text){
  await browser.ready(`const field=document.querySelector(arguments[0]);
    return field?.hasAttribute('data-translation-ghost')&&field.placeholder===arguments[1]&&field.value==='';`,selector,text);
}
async function selectTab(browser,selector){
  await browser.exec('document.querySelector(arguments[0]).focus();',selector);
  await browser.native.tab();
}
function fingerprint(context){return nameHash(JSON.stringify(context));}
export function overlapCommand(actor,requestId,revision){
  return {requestId,mode:'translate',section:'projects',source:'zh',target:'en',text:'社区地图',
    targetDigest:sha(''),binding:{siteId:actor.site,section:'projects',field:'title',recordId:actor.record,revision}};
}

export async function browserOverlap(browser,actor,{holdFinish,readback,dispatchCount,mark,onHeld,onSettled,evidence=false}){
  await browser.native.navigate('/login');
  await browser.native.setCookies(actor.cookies);
  await translationSetting(browser,'chrome',true);
  await editor(browser,'chrome','projects');
  const entry='[data-entry-id="local-'+actor.record+'"]';
  assert.ok(uuid(actor.record));
  await click(browser,'chrome',entry+' .record-title');
  const before=await readback(actor);
  const dispatchedBefore=dispatchCount();
  const other=await browser.native.openTab('/dashboard/ai');
  const pendingItems=`return Object.keys(sessionStorage).filter(key=>key.startsWith('ecv:ai-pending:'))
    .map(key=>JSON.parse(sessionStorage.getItem(key)));`;
  const gate=holdFinish();
  const deadline=new AbortController();
  try{
    await fill(browser,projectZh,'社区地图');
    const requestId=await Promise.race([gate.arrived,wait(8500,undefined,{signal:deadline.signal,ref:false}).then(()=>{
      throw Error('S412_CHROME_OVERLAP_FINISH_NOT_REACHED');
    })]);
    assert.equal(dispatchCount(),dispatchedBefore+1);
    const originalItems=await browser.exec(pendingItems);
    assert.equal(originalItems.length,1);
    assert.equal(originalItems[0].requestId,requestId);
    await onHeld?.(originalItems[0],before);
    assert.deepEqual(await other.exec(pendingItems),[]);
    const source='.s412-ai-main-field textarea';
    await other.waitFor(source);
    await editField(other,source,'I reviewed the map.');
    await other.click('.s412-ai-check input');
    await other.click('.s412-ai-actions button.media-button-primary');
    await other.waitFor('.s412-ai-error[role=alert]');
    assert.equal(await other.exec('return document.querySelector(".s412-ai-error").textContent;'),
      'There is already a pending request for this site.');
    assert.equal(await other.exec('return !!document.querySelector(".s412-ai-result");'),false);
    assert.deepEqual(await other.exec(pendingItems),[]);
    assert.deepEqual(await browser.exec(pendingItems),originalItems);
    assert.equal(dispatchCount(),dispatchedBefore+1);
    mark('Chrome tabs share admission, while pending metadata stays in its originating tab');

    await click(browser,'chrome',entry+' .record-actions .record-delete');
    await click(browser,'chrome','.record-confirm .record-delete');
    await browser.ready('return !document.querySelector(arguments[0]);',entry);
    gate.release();
    await browser.ready('return !Object.keys(sessionStorage).some(key=>key.startsWith("ecv:ai-pending:"));');
    await browser.ready('return !document.querySelector(arguments[0]);',entry);
    if(actor.sibling){
      const sibling='[data-entry-id="local-'+actor.sibling+'"]';
      await click(browser,'chrome',sibling+' .record-title');
      assert.deepEqual([await inputValue(browser,projectZh),await inputValue(browser,projectEn)],['路线目录','Route index']);
    }
    assert.equal(await browser.exec('return document.querySelectorAll("[data-translation-ghost], .inline-translation-chip").length;'),0);
    if(evidence){
      await browser.screenshot('native-r02-deleted-after-reply');
      await other.screenshot('native-r02-overlap-rejection');
    }
    await undo(browser,'chrome');
    await click(browser,'chrome',entry+' .record-title');
    await browser.ready('return !!document.querySelector(arguments[0]);',projectEn);
    assert.equal(await inputValue(browser,projectEn),'');
    assert.equal(await browser.exec('return document.querySelectorAll("[data-translation-ghost], .inline-translation-chip").length;'),0);
    assert.deepEqual(await readback(actor),before);
    assert.equal(dispatchCount(),dispatchedBefore+1);
    await onSettled?.(originalItems[0],before);
    mark('Chrome discards a completed suggestion after deletion, with no persisted draft changes');
  }finally{
    deadline.abort();
    gate.release();
    await other.close();
  }
}

export async function browserJoint(browser,kind,actor,{readback,mark,browserScope,fixedKeys}){
  await browser.native.navigate('/login');
  await browser.native.setCookies(actor.cookies);
  await translationSetting(browser,kind,true);
  await editor(browser,kind,'projects');
  await browser.ready('return !!document.querySelector(".record-title");');
  await click(browser,kind,'.record-title');
  const source=kind==='chrome'?projectZh:projectEn,target=kind==='chrome'?projectEn:projectZh;
  const sample=kind==='chrome'?'社区地图':'Community Map',translated=kind==='chrome'?'Community Map':'社区地图';
  const pin=key=>key?browser.exec(`
    const fixed=arguments[0];
    Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>{
      delete crypto.randomUUID;
      return fixed;
    }});`,key):undefined;
  const before=await readback(actor);
  assert.equal(before.projectsRevision,1);
  assert.equal(before.projectReceipts,0);
  assert.equal(await inputValue(browser,target),'');
  await pin(fixedKeys?.project);
  if(kind==='chrome')await typeComposition(browser,source,sample);
  else{
    await fill(browser,source,'Temporary title');await wait(150);await fill(browser,source,sample);
  }
  await ghost(browser,target,translated);
  assert.deepEqual(await readback(actor),before);
  await browser.screenshot('native-project-ghost');
  await selectTab(browser,source);
  await browser.ready('return document.querySelector(arguments[0])?.value===arguments[1];',target,translated);
  assert.deepEqual(await readback(actor),before);
  const preview='.editor-preview .public-nav-language';
  const probe=await browser.exec('return document.querySelector(".editor-preview")?.textContent.includes(arguments[0]);',translated);
  if(!probe){
    const split=await browser.exec('return document.querySelector(".editor-columns")?.dataset.mode==="split";');
    if(!split)await click(browser,kind,'.editor-view-switch button:last-child');
    await click(browser,kind,preview);
    await browser.ready('return document.querySelector(".editor-preview")?.textContent.includes(arguments[0]);',translated);
    if(!split)await click(browser,kind,'.editor-view-switch button:first-child');
  }
  await browser.screenshot('native-project-adopted');
  const saveButton='.editor-pane .editor-action-buttons button.editor-save';
  await browser.ready('const button=document.querySelector(arguments[0]);return button?.getClientRects().length&&!button.disabled;',saveButton);
  await browser.exec(`
    const selector=arguments[0],button=document.querySelector(selector);
    window.j7SaveClick=false;
    document.addEventListener('click',function observe(event){
      if(!event.target.closest?.(selector))return;
      window.j7SaveClick=event.isTrusted;
      document.removeEventListener('click',observe,true);
    },true);
    if(arguments[1])button.focus();`,saveButton,kind==='safari');
  if(kind==='safari'){
    assert.equal(await browser.exec('return document.activeElement?.matches(arguments[0]);',saveButton),true,
      'J7_NATIVE_PROJECT_SAVE_FOCUS');
  }
  await pin(fixedKeys?.save);
  try{
    if(kind==='safari')await browser.native.pressKey('Enter');
    else await browser.native.pointerClick(saveButton);
  }catch{
    throw Error('J7_NATIVE_PROJECT_SAVE_ACTIVATION');
  }
  assert.equal(await browser.exec('return window.j7SaveClick;'),true,'J7_NATIVE_PROJECT_SAVE_TRUSTED_EVENT');
  mark(kind+' trusted project save click');
  try{
    await browser.ready('return document.querySelector(".editor-pane")?.textContent.includes("Draft saved.");');
  }catch{
    throw Error('J7_NATIVE_PROJECT_SAVE_STATUS');
  }
  const saved=await readback(actor);
  assert.equal(saved.projectsRevision,2);
  assert.equal(saved.projectReceipts,1);
  assert.equal(saved.casBasis,1);
  assert.equal(saved.projectId,actor.record);
  assert.deepEqual(saved.projectCopyHash,fingerprint({zh:'社区地图',en:'Community Map'}));
  await browser.screenshot('native-project-saved');
  mark(kind+' DB-backed project Tab, preview and one explicit S4.7 commit',{
    version:browser.native.info,scopeHash:nameHash(browserScope),before:before.projectsRevision,after:saved.projectsRevision,
    receiptCount:saved.projectReceipts,recordHash:nameHash(saved.projectId),
  });

  await editor(browser,kind,'profile');
  const nameZh='.editor-pane [data-edit-field="name"][data-edit-locale="zh"]';
  const nameEn='.editor-pane [data-edit-field="name"][data-edit-locale="en"]';
  const original=await inputValue(browser,nameEn);
  await pin(fixedKeys?.profile);
  await fill(browser,nameZh,inlineExample('profile','zh','name'));
  await browser.ready('return !!document.querySelector(".inline-translation-chip");');
  assert.equal(await inputValue(browser,nameEn),original);
  await selectTab(browser,nameZh);
  await browser.ready('return !!document.querySelector("dialog[open]")?.textContent.match(/To verify|unverified/i);');
  await browser.screenshot('native-name-review');
  await browser.native.escape();
  if(await browser.exec('return !!document.querySelector("dialog[open]");'))await click(browser,kind,'dialog[open] [data-dialog-focus]');
  assert.equal(await inputValue(browser,nameEn),original);
  await undo(browser,kind);
  mark(kind+' unverified name goes to comparison and remains excluded after cancel');
}

function buildCommand(actor,options={}){
  const command={requestId:randomUUID(),mode:'translate',section:'introduction',source:'zh',target:'en',
    binding:{siteId:actor.site,section:'introduction',field:'description',recordId:actor.introRecord,revision:0},
    text:introText,targetDigest:'1'.repeat(64)};
  return {...command,...options};
}
function buildManual(){
  return {requestId:randomUUID(),mode:'refine',section:'introduction',source:'zh',target:'zh',binding:null,text:introText};
}
const intervalWait=(milliseconds)=>wait(milliseconds);
function beforeIfPresent(path){return existsSync(path)?readFileSync(path):null;}

async function runTargetedJoint({a,b,origin,stageDir,sql,obs,dbRequest,phase,mark,report,witness,scope,
  availablePort,start,stop,seed,readback,request,submit,receipt,ledger,counts,noDispatch}){
  function sessionState(actor){
    return obs("SELECT json_build_object('dbMicros',floor(extract(epoch FROM clock_timestamp())*1000000)::bigint,"
      +"'deadlineMicros',floor(extract(epoch FROM s.not_after)*1000000)::bigint,"
      +"'grantLive',g.expires_at>clock_timestamp() AND g.revoked_at IS NULL,"
      +"'aiQualified',ai.expires_at>clock_timestamp() AND ai.revoked_at IS NULL,"
      +"'aiOpen',(SELECT enabled FROM site_private.s412_ai_runtime WHERE singleton))"
      +" FROM auth.sessions s JOIN site_private.business_session_grants g ON g.auth_session_id=s.id"
      +" JOIN site_private.s412_ai_grants ai ON ai.grant_id=g.id WHERE s.id="+q(actor.sid)+" AND g.id="+q(actor.grant)+";");
  }
  function assertQualified(state,open=true){
    assert.deepEqual([state.grantLive,state.aiQualified,state.aiOpen],[true,true,open]);
    assert.ok(Number.isSafeInteger(state.dbMicros)&&Number.isSafeInteger(state.deadlineMicros));
  }
  async function storage(browser,kind){
    const state=await browser.exec(`return {session:Object.entries(sessionStorage),local:Object.entries(localStorage),
      cookies:document.cookie};`);
    const databases=await browser.exec('return typeof indexedDB.databases==="function"?indexedDB.databases().then(rows=>rows.map(row=>row.name)):null;');
    assert.ok(databases===null||Array.isArray(databases)&&databases.length===0,'S412_UNEXPECTED_BROWSER_DATABASE');
    assert.equal(tokenHits(Buffer.from(JSON.stringify(state)),new Set([...privateMarkers,a.token,b.token])),0);
    assert.ok(!JSON.stringify(state).includes('__Host-ecv-users-session'));
    mark(kind+' browser storage is free of prohibited credentials and marker',{indexedDBEnumerable:databases!==null});
  }
  phase('ai-fixtures');
  seed(a,'chrome');seed(b,'safari');
  assert.deepEqual(counts(),{ai:0,saved:0,files:0,published:0,snapshots:0});
  const qualified=buildManual();
  const anonymous=await noDispatch('r02 anonymous baseline',qualified,()=>submit(undefined,qualified),[401,403]);
  assert.equal(anonymous.value.state,'denied');

  phase('ai-browser');
  const chrome=await openS49Browser({kind:'chrome',origin,evidence:stageDir,networkAudit:scope.audit});
  try{
    const siblingBefore=obs("SELECT to_json(content#>'{entries,1}') FROM site_private.resume_text_revisions WHERE site_id="+q(a.site)+" AND section='projects' AND revision=1;");
    let baseCalls;
    await browserOverlap(chrome,a,{readback,mark,evidence:true,dispatchCount:()=>scope.count(),holdFinish:()=>scope.holdNextFinish(),
      async onHeld(item,before){
        const command=overlapCommand(a,item.requestId,before.projectsRevision);
        assert.equal(await aiFingerprint(parseAiCommand(command)),item.fingerprint);
        const pending=ledger(item.requestId);
        assert.deepEqual([pending.state,pending.units,pending.site],['pending',31500,a.site]);
        baseCalls=scope.calls.slice();
        const replay=await submit(a,command);
        assert.deepEqual([replay.status,replay.value.state],[409,'pending']);
        assert.equal(scope.count(item.requestId),1);
        mark('actual original key replay observes the held PostgreSQL reservation',
          {requestHash:nameHash(item.requestId),status:409,state:'pending',units:pending.units});
      },
      async onSettled(item){
        const settled=ledger(item.requestId);
        assert.deepEqual([settled.state,settled.units,settled.site],['complete',0,a.site]);
        const original=await request(a,receiptPath,item);
        assert.deepEqual([original.status,original.value.state],[200,'complete']);
        const rowAfter=obs("SELECT to_json(content#>'{entries,1}') FROM site_private.resume_text_revisions WHERE site_id="+q(a.site)+" AND section='projects' AND revision=1;");
        assert.deepEqual(rowAfter,siblingBefore);
        const changes=scope.calls.slice(baseCalls.length);
        assert.deepEqual(changes.filter(row=>row.action==='reserve').map(row=>row.state),['pending','concurrent']);
        assert.deepEqual(scope.calls.filter(row=>row.action==='finish').map(row=>row.state),['settled']);
        assert.equal(counts().ai,1);
        mark('independent native overlap and delayed-reply receipts',
          {requestHash:nameHash(item.requestId),reserve:['reserved','pending','concurrent'],finish:1,replay:original.value.state,
            settledUnits:0,siblingUnchanged:true});
      }});
    await storage(chrome,'Chrome');
  }finally{await chrome.close();witness.aiChromeClosed=true;report();}

  phase('ai-session');
  // Set the isolated session's short deadline before the positive control.
  // Neither clock, JWT, grant, nor session row is changed as it elapses.
  sql("UPDATE auth.sessions SET not_after=clock_timestamp()+interval '8 seconds' WHERE id="+q(a.sid)+" AND user_id="+q(a.uid)+";");
  const positive=buildManual();
  const before=sessionState(a);
  assertQualified(before);
  assert.ok(before.dbMicros<before.deadlineMicros&&before.deadlineMicros<a.jwtExpires*1000000);
  const live=await submit(a,positive);
  assert.deepEqual([live.status,live.value.state,ledger(positive.requestId).state,scope.count(positive.requestId)],[200,'ready','complete',1]);
  mark('live short native Session positive control',{dbMicros:before.dbMicros,deadlineMicros:before.deadlineMicros,status:200});
  const unchanged=counts();
  const now=sessionState(a).dbMicros;
  await wait(Math.max(0,Math.ceil((before.deadlineMicros-now)/1000))+150);
  const after=sessionState(a);
  assertQualified(after);
  assert.equal(after.deadlineMicros,before.deadlineMicros);
  assert.ok(after.dbMicros>after.deadlineMicros&&after.dbMicros<a.jwtExpires*1000000);
  const expired=buildManual(),rpcBefore=scope.calls.length;
  const denied=await noDispatch('expired native Session denies a new actual Worker request with the original cookie',expired,
    ()=>submit(a,expired),[401,403]);
  assert.equal(denied.value.state,'denied');
  const native = scope.calls.slice(rpcBefore).filter(row=>row.requestHash===nameHash(expired.requestId));
  if(native.length)assert.deepEqual(native.map(({action,status,code})=>[action,status,code]),[['reserve',403,'42501']]);
  assert.equal(ledger(expired.requestId),null);
  assert.deepEqual(counts(),unchanged);
  assert.equal(witness.aiAuth.filter(row=>row.stage==='ai-session'&&row.path.includes('refresh_token')).length,0);
  mark('native deadline independently crossed while both Grants and JWT remain live',
    {beforeMicros:before.dbMicros,deadlineMicros:after.deadlineMicros,afterMicros:after.dbMicros,
      jwtExpires:a.jwtExpires,status:denied.status,admissionReached:native.length===1,refreshes:0,sideEffects:0});

  phase('ai-emergency');
  const safariPort=await availablePort();
  const driver=start('/usr/bin/safaridriver',['-p',String(safariPort)],{});
  let safari;
  try{
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:safariPort});i++)await wait(100);
    safari=await openS49Browser({kind:'safari',origin,evidence:stageDir,networkAudit:scope.audit,safariDriver:'http://127.0.0.1:'+safariPort});
    await safari.native.navigate('/login');
    await safari.native.setCookies(b.cookies);
    const successes=scope.count();
    const beforeSafari=readback(b);
    await browserManual(safari,'safari','ready');
    assert.equal(scope.count(),successes+1);
    await safari.screenshot('native-r02-before-close');
    const unresolved=buildManual();
    unresolved.text='Factual draft private-marker '+marker;
    scope.loseFinish(unresolved.requestId,'before');
    const lost=await submit(b,unresolved);
    assert.deepEqual([lost.status,lost.value.state],[503,'unknown']);
    const budget=ledger(unresolved.requestId);
    assert.deepEqual([budget.state,budget.units],['pending',31500]);
    mark('uncertain settlement retained its actual native reservation',{requestHash:nameHash(unresolved.requestId),units:budget.units});
    const ageMs=obs("SELECT ceil(extract(epoch FROM (started_at+interval '2 minutes'-clock_timestamp()))*1000)::bigint FROM site_private.s412_ai_receipts WHERE request_id="+q(unresolved.requestId)+";");
    assert.ok(ageMs>0&&ageMs<=120000);
    await wait(ageMs+150);
    assert.equal((await receipt(b,unresolved)).value.state,'unknown');
    const durableBefore=counts();
    const scopeBefore=sessionState(b);
    assertQualified(scopeBefore);
    assert.ok(scopeBefore.dbMicros<scopeBefore.deadlineMicros&&scopeBefore.dbMicros<b.jwtExpires*1000000);
    const apiReceipt={action:'receipt',args:{requestId:unresolved.requestId,fingerprint:await aiFingerprint(parseAiCommand(unresolved))}};
    scope.meter.step(witness.stage,{http:1,receiptRpc:1});
    assert.equal((await dbRequest(rpcName,apiReceipt,b.token)).value.state,'unknown');
    scope.emergency(sql);
    const scopeAfter=sessionState(b);
    assertQualified(scopeAfter,false);
    assert.ok(scopeAfter.dbMicros<scopeAfter.deadlineMicros&&scopeAfter.dbMicros<b.jwtExpires*1000000);
    const closed=buildManual(),dispatched=scope.count();
    const rejected=await noDispatch('new qualified Worker suggestion after emergency stop',closed,()=>submit(b,closed),[404]);
    assert.equal(rejected.value.state,'closed');
    const original=await receipt(b,unresolved);
    assert.deepEqual([original.status,original.value.state],[404,'closed']);
    const head=await request(b,'/dashboard/ai',null,{method:'HEAD'});
    assert.deepEqual([head.status,head.workspace,head.noStore],[200,b.scope,true]);
    scope.meter.step(witness.stage,{http:2,receiptRpc:2});
    for(let i=0;i<2;i++){
      const warm=await dbRequest(rpcName,apiReceipt,b.token);
      assert.deepEqual([warm.status,warm.value.state,warm.reusedSocket],[200,'closed',true]);
    }
    await browserManual(safari,'safari','Live AI is unavailable.');
    await safari.screenshot('native-r02-after-close');
    await browserManualEdit(safari,'safari');
    assert.deepEqual(readback(b),beforeSafari);
    await storage(safari,'Safari');
    assert.equal(ledger(closed.requestId),null);
    assert.deepEqual(ledger(unresolved.requestId),budget);
    assert.deepEqual(counts(),durableBefore);
    assert.equal(scope.count(),dispatched);
    mark('native emergency closed with valid identity, warm RPC and Safari refusal',
      {suggest:404,receipt:404,head:200,warmRpc:200,unknownUnits:budget.units,sideEffects:0,manualEditing:true});
  }finally{
    try{await safari?.close();}
    finally{
      await stop(driver);
      assert.ok(await localSocketClosed({host:'127.0.0.1',port:safariPort}));
      witness.aiSafariDriverClosed=true;report();
    }
  }
}

export async function runJointAcceptance(context){
  const {a,b,origin,stageDir,mf,sql,obs,rest,dbRequest,checkDenial,witness,phase,mark,report,scope,
    adoptSession,availablePort,start,stop,targeted}=context;
  let actorA=a,actorB=b;
  function ledger(id){
    return obs(`SELECT coalesce((SELECT json_build_object('state',state,'units',units,'site',site_id,
      'beforeUTC',to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      FROM site_private.s412_ai_receipts WHERE request_id=${q(id)}),'null'::json);`);
  }
  function counts(){
    return obs(`SELECT json_build_object('ai',(SELECT count(*) FROM site_private.s412_ai_receipts),
      'saved',(SELECT count(*) FROM site_private.resume_text_receipts),
      'files',(SELECT count(*) FROM site_private.s49_file_revisions),
      'published',(SELECT count(*) FROM site_data.site_publications WHERE state<>'unpublished'),
      'snapshots',(SELECT count(*) FROM site_data.published_snapshots));`);
  }
  function latest(actor){
    return obs(`WITH project AS (SELECT revision,content FROM site_private.resume_text_revisions
      WHERE site_id=${q(actor.site)} AND section='projects' ORDER BY revision DESC LIMIT 1)
      SELECT json_build_object('projectsRevision',revision,
      'projectId',content#>>'{entries,0,id}',
      'projectReceipts',(SELECT count(*) FROM site_private.resume_text_receipts WHERE site_id=${q(actor.site)} AND section='projects'),
      'casBasis',(SELECT max(basis_revision) FROM site_private.resume_text_receipts WHERE site_id=${q(actor.site)} AND section='projects'),
      'copy',json_build_object('zh',content#>>'{entries,0,translations,zh,title}','en',content#>>'{entries,0,translations,en,title}'))
      FROM project;`);
  }
  function readback(actor){
    const row=latest(actor);
    const {copy,...shape}=row;
    return {...shape,projectCopyHash:fingerprint(copy)};
  }
  function seed(actor,kind){
    const record=randomUUID(),focus=randomUUID(),status=randomUUID();
    const projectCopy=kind==='chrome'?{zh:'初始项目',en:''}:{zh:'',en:'Original project'};
    const sectionRows={
      projects:{entries:[{id:record,position:0,translations:{zh:{title:projectCopy.zh,subtitle:'',period:'',description:'',href:''},en:{title:projectCopy.en,subtitle:'',period:'',description:'',href:''}},methods:{zh:[],en:[]}}]},
      experience:{entries:[{id:randomUUID(),position:0,translations:{zh:{organization:'团队',title:'',period:'',description:'',location:null},en:{organization:'Team',title:'',period:'',description:'',location:null}}}]},
      contact:{translations:{zh:{contactLabel:'',availability:''},en:{contactLabel:'',availability:''}},focus:[{id:focus,position:0,translations:{zh:{title:'',detail:''},en:{title:'',detail:''}}}],
        status:[{id:status,position:0,statusType:'open',translations:{zh:{title:'',detail:''},en:{title:'',detail:''}}}]},
    };
    actor.record=record;actor.focus=focus;actor.status=status;actor.experience=sectionRows.experience.entries[0].id;
    if(targeted&&kind==='chrome'){
      actor.sibling=randomUUID();
      sectionRows.projects.entries.push({id:actor.sibling,position:1,
        translations:{zh:{title:'路线目录',subtitle:'',period:'',description:'',href:''},
          en:{title:'Route index',subtitle:'',period:'',description:'',href:''}},methods:{zh:[],en:[]}});
    }
    const snapshot=obs(`SELECT json_build_object('record',payload#>>'{entries,0,id}') FROM site_data.draft_revisions
      WHERE site_id=${q(actor.site)} AND section_key='introduction' AND section_revision=0;`);
    actor.introRecord=uuid(snapshot?.record)?snapshot.record:null;
    if(actor.sibling)sql("INSERT INTO site_private.resume_text_record_ids(record_id,site_id,section,record_scope) VALUES ("+
      [q(actor.sibling),q(actor.site),"'projects'","'row'"].join(',')+");");
    const values=Object.entries(sectionRows).map(([section,content])=>
      `(${q(actor.site)},'${section}',1,'${JSON.stringify(content)}'::jsonb,${q(actor.uid)},${q(randomUUID())})`);
    sql(`INSERT INTO site_private.resume_text_revisions(site_id,section,revision,content,actor_uid,request_id) VALUES ${values.join(',')};
      INSERT INTO site_private.resume_text_record_ids(record_id,site_id,section,record_scope) VALUES
      (${q(record)},${q(actor.site)},'projects','row'),(${q(actor.experience)},${q(actor.site)},'experience','row'),
      (${q(focus)},${q(actor.site)},'contact','focus'),(${q(status)},${q(actor.site)},'contact','status');`);
  }
  async function request(actor,path,data,{scopeHeader=actor?.scope,method='POST'}={}){
    const response=await scope.dispatch(origin+path,{method,redirect:'manual',
      headers:{...fixedHeaders,Origin:origin,...(actor?{Cookie:actor.cookie}:{}),...(scopeHeader?{[workspaceScopeHeader]:scopeHeader}:{})},
      ...(method==='POST'?{body:JSON.stringify(data)}:{})},{origin,mf,witness,report});
    const bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(tokenHits(bytes,privateMarkers)+tokenHits(Buffer.from(JSON.stringify([...response.headers])),privateMarkers),0);
    if(path.startsWith(aiPath))assert.match(response.headers.get('cache-control'),/\bno-store\b/i);
    let value;
    try{value=bytes.length?JSON.parse(bytes):null;}catch{value=null;}
    const cookie=path==='/api/account/login'?response.headers.getSetCookie().map(item=>item.split(';',1)[0]).join('; '):undefined;
    return {status:response.status,value,cookie,workspace:response.headers.get(workspaceScopeHeader),
      noStore:/\bno-store\b/.test(response.headers.get('cache-control')??'')};
  }
  async function submit(actor,command){return request(actor,aiPath,command);}
  async function receipt(actor,command){
    const parsed=parseAiCommand(command);
    assert.ok(parsed);
    return request(actor,receiptPath,{requestId:command.requestId,fingerprint:await aiFingerprint(parsed)});
  }
  async function noDispatch(label,command,operation,expected){
    const before=scope.count();
    const result=await operation();
    assert.ok(expected.includes(result.status),JSON.stringify({label,status:result.status,state:result.value?.state}));
    await wait(25);
    assert.equal(scope.count(),before,'REJECTED_REQUEST_DISPATCHED_MOCK');
    if(command)assert.equal(scope.count(command.requestId),0);
    mark(label,{status:result.status,state:result.value?.state??null,mock:0});
    return result;
  }
  async function actorRate(actor){
    const rate=obs(`SELECT json_build_object('attempts',count(*),'waitMs',coalesce(ceil(extract(epoch FROM
      min(started_at+interval '1 minute'-clock_timestamp()))*1000),0))
      FROM site_private.s412_ai_receipts WHERE uid=${q(actor.uid)} AND started_at>clock_timestamp()-interval '1 minute';`);
    if(rate.attempts>=3)await intervalWait(Math.max(0,rate.waitMs)+125);
  }
  if(targeted)return runTargetedJoint({...context,seed,readback,request,submit,receipt,ledger,counts,noDispatch});
  phase('ai-fixtures');
  seed(a,'chrome');seed(b,'safari');
  const independentBefore=counts();
  assert.deepEqual(independentBefore,{ai:0,saved:0,files:0,published:0,snapshots:0});
  const noUser=buildManual();
  await noDispatch('anonymous AI request',noUser,()=>submit(undefined,noUser),[401,403]);
  const badScope=buildManual();
  await noDispatch('workspace scope mismatch',badScope,()=>request(a,aiPath,badScope,{scopeHeader:b.scope}),[409]);
  const nonField=buildCommand(a,{section:'projects',binding:{siteId:a.site,recordId:a.record,section:'projects',field:'href',revision:1}});
  await noDispatch('non-whitelisted field is not admitted',nonField,()=>submit(a,nonField),[400]);
  const cross=buildCommand(a,{section:'projects',binding:{siteId:b.site,recordId:b.record,section:'projects',field:'title',revision:1}});
  await noDispatch('Alice cannot bind Bob site',cross,()=>submit(a,cross),[403]);
  const wrongRecord=buildCommand(a,{section:'projects',binding:{...cross.binding,siteId:a.site}});
  await noDispatch('Alice cannot bind Bob record UUID',wrongRecord,()=>submit(a,wrongRecord),[403]);
  const invalidGroup=buildCommand(a,{section:'contact',binding:{siteId:a.site,recordId:a.status,section:'contact',field:'focus.title',revision:1}});
  await noDispatch('Contact group and UUID are checked together',invalidGroup,()=>submit(a,invalidGroup),[403]);
  const unverified=buildManual();
  await noDispatch('unverified GoTrue email rejected',unverified,async()=>{
    const previous=obs(`SELECT to_json(email_confirmed_at) FROM auth.users WHERE id=${q(b.uid)};`);
    assert.ok(Date.parse(previous));
    sql(`UPDATE auth.users SET email_confirmed_at=NULL WHERE id=${q(b.uid)};`);
    try{return await submit(b,unverified);}
    finally{sql(`UPDATE auth.users SET email_confirmed_at='${new Date(previous).toISOString()}'::timestamptz WHERE id=${q(b.uid)};`);}
  },[401,403]);
  checkDenial('supabase_admin',`SET SESSION AUTHORIZATION authenticated; SELECT ${rpcName} FROM (SELECT site_api.${rpcName}('receipt','{}'::jsonb) AS ${rpcName}) s;`);
  checkDenial('supabase_admin','SET SESSION AUTHORIZATION authenticated; SELECT count(*) FROM site_private.s412_ai_receipts;');
  mark('ordinary direct SQL and receipt table fail closed',{sqlstate:'42501'});
  assert.deepEqual(counts(),independentBefore);

  phase('ai-originals');
  const original=buildCommand(a);
  const valid=scope.holdNextFinish();
  const active=submit(a,original);
  active.catch(()=>{});
  try{
    const reached=await Promise.race([valid.arrived,active.then(result=>{throw Error('FINISH_PRECONDITION '+JSON.stringify(result));})]);
    assert.equal(reached,original.requestId);
    const pending=ledger(original.requestId);
    assert.deepEqual([pending.state,pending.units],['pending',31500]);
    assert.equal((await receipt(a,original)).value.state,'pending');
    const duplicate=await submit(a,original);
    assert.equal(duplicate.value.state,'pending');assert.equal(scope.count(original.requestId),1);
    const parallel=buildManual();
    const denied=await noDispatch('same site parallel manual cannot dispatch while automatic runs',parallel,()=>submit(a,parallel),[409]);
    assert.equal(denied.value.state,'concurrent');
  }finally{valid.release();}
  const finished=await active;
  assert.deepEqual([finished.status,finished.value.data?.suggestion],[200,introTranslation]);
  assert.equal(ledger(original.requestId).units,0);
  assert.equal((await receipt(a,original)).value.state,'complete');
  const replay=await submit(a,original);
  assert.equal(replay.value.state,'result-unavailable');
  const altered=await submit(a,{...original,text:'Different factual text'});
  assert.equal(altered.value.state,'conflict');
  assert.equal(scope.count(original.requestId),1);
  mark('native reserve, exact-key pending, overlap, actual settlement and replay conflict',{reserve:31500,settled:0});
  const unavailable=buildCommand(b);
  scope.denyBudget();
  await noDispatch('budget transport outage pauses AI without dispatch',unavailable,()=>submit(b,unavailable),[503]);
  assert.equal(ledger(unavailable.requestId),null);
  const lost=buildManual();
  scope.loseFinish(lost.requestId,'after');
  const outcome=await submit(b,lost);
  assert.equal(outcome.value.state,'unknown');
  assert.equal(ledger(lost.requestId).state,'complete');
  assert.equal((await receipt(b,lost)).value.state,'complete');
  assert.equal(scope.count(lost.requestId),1);
  mark('lost finish reply recovered by original key without repeat dispatch');

  phase('ai-browser');
  const safariPort=await availablePort();
  const driver=start('/usr/bin/safaridriver',['-p',String(safariPort)],{});
  try{
    let listening=false;
    for(let attempt=0;attempt<35&&!listening;attempt++){
      try{listening=(await fetch('http://127.0.0.1:'+safariPort+'/status',{signal:AbortSignal.timeout(350)})).ok;}
      catch{await wait(75);}
    }
    assert.ok(listening);
    for(const [kind,actor] of [['chrome',a],['safari',b]]){
      await actorRate(actor);
      const browser=await openS49Browser({kind,origin,evidence:stageDir,networkAudit:scope.audit,
        safariDriver:'http://127.0.0.1:'+safariPort});
      try{
        witness.currentBrowser=kind;
        await browserJoint(browser,kind,actor,{readback,mark,browserScope:actor.scope});
        const storage=await browser.exec(`return {session:Object.entries(sessionStorage),local:Object.entries(localStorage),
          cookies:document.cookie,db:typeof indexedDB.databases==='function'};`);
        assert.equal(tokenHits(Buffer.from(JSON.stringify(storage)),privateMarkers),0);
        assert.ok(!JSON.stringify(storage).includes('__Host-ecv-users-session'));
        mark(kind+' workspace storage reviewed without real credentials or private marker',{indexedDBEnumerable:storage.db});
        if(kind==='safari'){
          await browser.native.navigate('/account');
          await browser.ready('return location.pathname==="/account";');
          await click(browser,kind,'.account-security .account-settings-row:last-child button');
          await browser.ready('return location.pathname==="/login";');
          await fill(browser,'input[name=email]',a.email);
          await fill(browser,'input[name=password]',a.password);
          await click(browser,kind,'.account-form button[type=submit]');
          await browser.ready('return location.pathname==="/dashboard";');
          actorA=await adoptSession(a);
          actorA.cookies=await browser.native.cookies();
          actorA.cookie=actorA.cookies.filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'))
            .map(cookie=>cookie.name+'='+cookie.value).join('; ');
          await browser.native.navigate('/dashboard/ai');
          await browser.ready('return document.querySelector(arguments[0])?.getAttribute("aria-checked")==="false";',scopeCheck);
          assert.equal(await browser.exec('return Object.keys(sessionStorage).filter(k=>k.startsWith("ecv:ai-pending:")).length;'),0);
          mark('Safari real GoTrue logout/switch removed old preference, suggestion and pending metadata');
        }
      }finally{delete witness.currentBrowser;await browser.close();}
    }
  }finally{
    await stop(driver);
    assert.ok(await localSocketClosed({host:'127.0.0.1',port:safariPort}));
    witness.aiSafariDriverClosed=true;report();
  }
  const finalA=readback(a),finalB=readback(b);
  assert.equal(finalA.projectReceipts+finalB.projectReceipts,2);
  for(const actor of [a,b]){
    const key=obs(`SELECT json_build_object('key',request_id,'digest',digest,'basis',basis_revision,'revision',revision)
      FROM site_private.resume_text_receipts WHERE site_id=${q(actor.site)} AND section='projects';`);
    // Bob has just signed out. The persisted receipt still belongs to his
    // original SID, and an old credential must be rejected by the live RPC.
    scope.meter.step(witness.stage,{receiptRpc:1});
    const result=await rest('read_resume_text_operation',{target:actor.site,section_key:'projects',
      operation_id:key.key,request_digest:key.digest,basis:key.basis},actor.token);
    if(actor===a){
      assert.equal(result.status,200);
      assert.equal(result.value.state,'saved');
      assert.equal(result.value.snapshot.revision,key.revision);
    }else assert.ok([401,403].includes(result.status));
    mark(actor===a?'original S4.7 key confirms CAS basis and revision':'signed-out Bob cannot reuse his persisted save key',
      {basis:key.basis,revision:key.revision,status:result.status,digest:key.digest});
  }

  phase('ai-policy');
  async function representative(actor,section,field,id,format){
    await actorRate(actor);
    const command=buildCommand(actor,{section,text:inlineExample(section,'zh',format),binding:{siteId:actor.site,section,field,recordId:id,
      revision:section==='site-text'?0:1}});
    const result=await submit(actor,command);
    assert.deepEqual([result.status,result.value?.data?.suggestion],[200,inlineExample(section,'en',format)]);
    const row=ledger(command.requestId);
    assert.deepEqual([row.site,row.state,row.units],[actor.site,'complete',0]);
    mark(section+' '+field+' native selected-record/mock binding',{recordHash:nameHash(id),units:row.units});
  }
  await representative(a,'contact','focus.title',a.focus,'short');
  await representative(a,'contact','status.title',a.status,'short');
  await representative(actorA,'experience','description',actorA.experience);
  await representative(actorA,'site-text','projectHeading',null,'ui');

  actorB=b;
  const old=buildCommand(b);
  await noDispatch('old JWT from signed-out Bob cannot dispatch',old,()=>submit(actorB,old),[401,403]);
  const restore=await scopeSecondAccount(actorB);
  actorB=restore;
  async function scopeSecondAccount(owner){
    const login=await request(undefined,'/api/account/login',{email:owner.email,password:owner.password});
    assert.equal(login.status,200);
    const replacement=await adoptSession(owner);
    // The direct login helper's body is audited. Re-use the Worker-produced
    // cookie captured on this exact request by the runtime binding.
    replacement.cookie=login.cookie;
    assert.ok(replacement.cookie?.startsWith('__Host-ecv-users-session'));
    return replacement;
  }
  const privacy=buildManual();
  privacy.text='Factual draft private-marker '+marker;
  const unresolved=privacy;
  await actorRate(actorA);
  scope.loseFinish(unresolved.requestId,'before');
  assert.equal((await submit(actorA,unresolved)).value.state,'unknown');
  assert.equal((await receipt(actorA,unresolved)).value.state,'pending');
  const retained=ledger(unresolved.requestId);
  assert.deepEqual([retained.state,retained.units],['pending',31500]);
  mark('unconfirmed finish retains original 31500 reservation');
  const clearAt=obs(`SELECT ceil(extract(epoch FROM started_at+interval '2 minutes'-clock_timestamp())*1000)::bigint
    FROM site_private.s412_ai_receipts WHERE request_id=${q(unresolved.requestId)};`);
  assert.ok(clearAt>0&&clearAt<=120000);
  // Keep the real pending transaction open in the ledger while other
  // independent qualification checks run. No clock mutation or early release.
  const elapsed=intervalWait(clearAt+150);
  const revoke=buildCommand(actorB);
  sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE id=${q(actorB.grant)};`);
  await noDispatch('base Grant revoked with live native session',revoke,()=>submit(actorB,revoke),[401,403]);
  const actual=obs(`SELECT json_build_object('live',(SELECT count(*) FROM auth.sessions WHERE id=${q(actorB.sid)} AND not_after>clock_timestamp()),
    'revoked',(SELECT revoked_at IS NOT NULL FROM site_private.business_session_grants WHERE id=${q(actorB.grant)}));`);
  assert.deepEqual(actual,{live:1,revoked:true});
  const deniedReceipt={action:'receipt',args:{requestId:revoke.requestId,fingerprint:'0'.repeat(64)}};
  scope.meter.step(witness.stage,{http:2,receiptRpc:2});
  const firstDenial=await dbRequest(rpcName,deniedReceipt,actorB.token);
  assert.equal(firstDenial.status,403);
  const warm=await dbRequest(rpcName,deniedReceipt,actorB.token);
  assert.equal(warm.status,403);
  assert.equal(warm.value.code,'42501');
  assert.equal(warm.reusedSocket,true);
  mark('direct RPC on warm connection respects revoked base Grant',{status:warm.status,code:warm.value.code});
  const noAi=buildCommand(actorA);
  const expiry=obs(`SELECT to_json(expires_at) FROM site_private.s412_ai_grants WHERE grant_id=${q(actorA.grant)};`);
  sql(`UPDATE site_private.s412_ai_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE grant_id=${q(actorA.grant)};`);
  await wait(2150);
  await noDispatch('elapsed AI qualification with parent Grant still live',noAi,()=>submit(actorA,noAi),[403]);
  assert.equal(obs(`SELECT to_json(expires_at>clock_timestamp() AND revoked_at IS NULL)
    FROM site_private.business_session_grants WHERE id=${q(actorA.grant)};`),true);
  sql(`UPDATE site_private.s412_ai_grants SET expires_at='${new Date(expiry).toISOString()}'::timestamptz WHERE grant_id=${q(actorA.grant)};`);
  await elapsed;
  assert.equal((await receipt(actorA,unresolved)).value.state,'unknown');
  assert.equal(ledger(unresolved.requestId).units,31500);
  const agedReplay=await submit(actorA,unresolved);
  assert.equal(agedReplay.value.state,'unknown');
  assert.equal(scope.count(unresolved.requestId),1);
  mark('native age-out produces UNKNOWN without releasing units or reusing a key');

  const boundary=obs(`SELECT json_build_object('sameMonthPreviousDay',date_trunc('day',clock_timestamp(),'UTC')>
    date_trunc('month',clock_timestamp(),'UTC'),'dayHasElapsed',
    clock_timestamp()-date_trunc('day',clock_timestamp(),'UTC')>interval '5 minutes');`);
  assert.ok(boundary.sameMonthPreviousDay&&boundary.dayHasElapsed,'S412_UTC_QUOTA_FIXTURE_DAY_BOUNDARY');
  async function quotaBoundary(kind){
    await actorRate(actorA);
    const seedKey=sha('fixture quota '+kind+' '+randomUUID());
    const sqlClock=kind==='day'?"date_trunc('day',clock_timestamp(),'UTC')+interval '1 second'":
      "date_trunc('month',clock_timestamp(),'UTC')+interval '1 second'";
    sql(`INSERT INTO site_private.s412_ai_receipts(site_id,request_id,grant_id,uid,sid,fingerprint,permit,started_at,state,units)
      SELECT ${q(actorA.site)},gen_random_uuid(),${q(actorA.grant)},${q(actorA.uid)},${q(actorA.sid)},
        '${seedKey}',gen_random_uuid(),${sqlClock},'complete',31500
      FROM generate_series(1,${kind==='day'?10:100});`);
    try{
      const now=obs(`SELECT json_build_object(
        'day',(SELECT count(*) FROM site_private.s412_ai_receipts WHERE fingerprint='${seedKey}' AND started_at>=date_trunc('day',clock_timestamp(),'UTC')),
        'month',(SELECT count(*) FROM site_private.s412_ai_receipts WHERE fingerprint='${seedKey}' AND started_at>=date_trunc('month',clock_timestamp(),'UTC')));`);
      assert.deepEqual(now,kind==='day'?{day:10,month:10}:{day:0,month:100});
      const command=buildCommand(actorA);
      const rejected=await noDispatch('native '+kind+' UTC budget',command,()=>submit(actorA,command),[429]);
      assert.equal(rejected.value.state,'quota');
      assert.equal(ledger(command.requestId),null);
    }finally{sql(`DELETE FROM site_private.s412_ai_receipts WHERE fingerprint='${seedKey}';`);}
  }
  await quotaBoundary('day');
  await quotaBoundary('month');
  const rateSeed=sha('isolated rate fixture '+randomUUID());
  sql(`INSERT INTO site_private.s412_ai_receipts(site_id,request_id,grant_id,uid,sid,fingerprint,permit,started_at,state,units)
    SELECT ${q(actorA.site)},gen_random_uuid(),${q(actorA.grant)},${q(actorA.uid)},${q(actorA.sid)},
      '${rateSeed}',gen_random_uuid(),clock_timestamp()-interval '1 second','complete',0 FROM generate_series(1,3);`);
  try{
    const limited=buildManual();
    const rate=await noDispatch('manual entry shares automatic admission rate window',limited,()=>submit(actorA,limited),[429]);
    assert.equal(rate.value.state,'rate-limited');
  }finally{sql(`DELETE FROM site_private.s412_ai_receipts WHERE fingerprint='${rateSeed}';`);}

  const session=buildCommand(actorA);
  sql(`UPDATE auth.sessions SET not_after=clock_timestamp()+interval '2 seconds' WHERE id=${q(actorA.sid)};`);
  await wait(2150);
  await noDispatch('natural auth session deadline rejects old JWT',session,()=>submit(actorA,session),[401,403]);
  assert.equal(obs(`SELECT to_json(not_after<clock_timestamp()) FROM auth.sessions WHERE id=${q(actorA.sid)};`),true);
  scope.emergency(sql);
  const closed=buildCommand(a);
  const closedResult=await noDispatch('AI emergency close with otherwise valid original Owner',closed,()=>submit(a,closed),[404]);
  assert.equal(closedResult.value.state,'closed');
  const receipts=counts();
  assert.deepEqual([receipts.saved,receipts.files,receipts.published,receipts.snapshots],[2,0,0,0]);
  mark('final native receipts and no file, publication or snapshot side effects',receipts);
  const sourceLog=beforeIfPresent(join(stageDir,'rest.log'));
  if(sourceLog)assert.equal(tokenHits(sourceLog,privateMarkers),0);
}
