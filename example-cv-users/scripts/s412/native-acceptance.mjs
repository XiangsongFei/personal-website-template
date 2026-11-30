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
import {checkJointPlan,jointBudget,jointRun} from './joint-budget.mjs';

export {jointRun};
export const sqlPath='supabase/candidates/s412/01-closed-ai-admission.sql';
const rpcName='s412_ai_admission',rpcSignature='site_api.'+rpcName+'(text,jsonb)';
const receiptPath=aiPath+'/receipt';
const marker='ECVAI412'+randomBytes(14).toString('hex');
const privateMarkers=new Set([marker]);
const sha=value=>createHash('sha256').update(value).digest('hex');
const q=value=>{assert.ok(uuid(value));return "'"+value+"'::uuid";};
const nameHash=value=>typeof value==='string'&&value?sha(value):null;
const fixedHeaders={'Cache-Control':'no-store','Content-Type':'application/json'};

export function verifyJointPreflight(stageDir,sourceHead,buildSHA256){
  const bound=JSON.parse(readFileSync(join(stageDir,'preflight.json'),'utf8'));
  const replay=JSON.parse(readFileSync(join(stageDir,'rehearsal.json'),'utf8'));
  assert.equal(bound.run,jointRun);
  assert.equal(bound.sourceHead,sourceHead);
  assert.equal(bound.buildSHA256,buildSHA256);
  assert.deepEqual(bound.budget,checkJointPlan());
  for(const [path,digest] of Object.entries(bound.files))assert.equal(sha(readFileSync(path)),digest,path);
  assert.equal(replay.sourceHead,sourceHead);
  assert.equal(replay.buildSHA256,buildSHA256);
  assert.deepEqual(replay.browsers,['chrome','safari']);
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

export function createJointScope({meter=jointBudget()}={}){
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
  if(await browser.exec('return document.documentElement.lang;')==='en')return;
  await browser.exec(`const choice=[...document.querySelectorAll('.ui-locale-switch button')]
    .find(button=>button.textContent.trim()==='English');
    if(choice)choice.dataset.s412Language='english';`);
  await click(browser,kind,'[data-s412-language=english]');
  await browser.ready('return document.documentElement.lang==="en";');
}
async function translationSetting(browser,kind,enabled){
  await browser.native.navigate('/dashboard/ai');
  await browser.ready('return !!document.querySelector(arguments[0]);',scopeCheck);
  await locale(browser,kind);
  const state=await browser.exec('return document.querySelector(arguments[0]).getAttribute("aria-checked")==="true";',scopeCheck);
  if(state!==enabled){
    await click(browser,kind,scopeCheck);
    if(enabled)await click(browser,kind,'dialog[open] .media-button-primary');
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

export async function browserJoint(browser,kind,actor,{readback,mark,browserScope}){
  await browser.native.navigate('/login');
  await browser.native.setCookies(actor.cookies);
  await translationSetting(browser,kind,true);
  await editor(browser,kind,'projects');
  await browser.ready('return !!document.querySelector(".record-title");');
  await click(browser,kind,'.record-title');
  const source=kind==='chrome'?projectZh:projectEn,target=kind==='chrome'?projectEn:projectZh;
  const sample=kind==='chrome'?'社区地图':'Community Map',translated=kind==='chrome'?'Community Map':'社区地图';
  const before=await readback(actor);
  assert.equal(before.projectsRevision,1);
  assert.equal(before.projectReceipts,0);
  assert.equal(await inputValue(browser,target),'');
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
  await click(browser,kind,'button.editor-save');
  await browser.ready('return document.querySelector(".editor-pane")?.textContent.includes("Draft saved.");');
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

export async function runJointAcceptance(context){
  const {a,b,origin,stageDir,mf,sql,obs,rest,dbRequest,checkDenial,witness,phase,mark,report,scope,
    adoptSession,availablePort,start,stop}=context;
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
    const snapshot=obs(`SELECT json_build_object('record',payload#>>'{entries,0,id}') FROM site_data.draft_revisions
      WHERE site_id=${q(actor.site)} AND section_key='introduction' AND section_revision=0;`);
    actor.introRecord=uuid(snapshot?.record)?snapshot.record:null;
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
    return {status:response.status,value,cookie};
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
    assert.deepEqual([ledger(original.requestId).state,ledger(original.requestId).units],['pending',31500]);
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
  await actorRate(actorA);
  const unresolved=privacy;
  await actorRate(actorA);
  scope.loseFinish(unresolved.requestId,'before');
  assert.equal((await submit(actorA,unresolved)).value.state,'unknown');
  assert.equal((await receipt(actorA,unresolved)).value.state,'pending');
  assert.deepEqual([ledger(unresolved.requestId).state,ledger(unresolved.requestId).units],['pending',31500]);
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

  const session=buildManual();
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
