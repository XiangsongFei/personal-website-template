import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {runHistory} from '../../scripts/s410/history-acceptance.mjs';
import {chargeHistory,checkHistoryPlan,historyPlan,remainingHistoryLimits} from '../../scripts/s410/acceptance-budget.mjs';
import {parseHistoryPage,parseVersionDetail,historyQuery} from '../../lib/history/projection.ts';
import {textCommandDigest,resumeTextPath} from '../../lib/editor/resume-text.ts';
import {introductionPath,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {historyPath} from '../../lib/history/model.ts';

const origin='https://localhost:1234';
const stamped=(minute)=>new Date(Date.UTC(2026,10,29,14,minute)).toISOString();
const dbDenied={status:403,value:{code:'42501'},reusedSocket:true};
const dbClosed={status:503,value:{code:'PT503'},reusedSocket:true};

function rehearsal({lost=false}={}){
  const actor=name=>({name,uid:randomUUID(),sid:randomUUID(),site:randomUUID(),grant:randomUUID(),
    cookie:'synthetic='+name,token:'synthetic-'+name,scope:'synthetic-scope-'+name});
  const [a,b]=['a','b'].map(actor);
  const actors=[a,b];
  const intros=new Map(actors.map(owner=>[owner,{state:'ready',siteId:owner.site,revision:0,
    record:{id:randomUUID(),position:0,translations:{zh:'',en:''}}}]));
  const projects=[], receipts=new Map(), files=[], entitled=new Set();
  const witness={stage:'preflight',cases:[],saves:[],upstream:[]};
  const counts=Object.fromEntries(Object.keys(remainingHistoryLimits).map(key=>[key,0]));
  chargeHistory(counts,'preflight',historyPlan.startup);
  let open=false, text=true, sessionExpired=false, historyExpired=false, revoked=false, frozen=false;
  const take=(...kinds)=>chargeHistory(counts,witness.stage,kinds.reduce((all,kind)=>({...all,[kind]:(all[kind]??0)+1}),{}));
  const response=(value,status=200,scope)=>new Response(value===null?null:JSON.stringify(value),{status,
    headers:{'cache-control':'private, no-store','cloudflare-cdn-cache-control':'no-store',...(scope?{[workspaceScopeHeader]:scope}:{})}});
  function observation(query){
    take('sqlObservation');
    if(query.includes('SELECT to_json(EXISTS('))
      return [...receipts.keys()].some(key=>query.includes(key));
    if(query.includes('ORDER BY revision) FROM site_private.resume_text_revisions'))return projects;
    if(query.includes('LEFT JOIN site_private.s49_files'))return files.map(({slot,version,name,at})=>({slot,version,name,at}));
    if(query.includes("'openedAt',opened_at"))return {openedAt:stamped(0),expiresAt:stamped(22)};
    if(query.includes('SELECT to_json(not_after)'))return stamped(30);
    if(query.includes("'sessionExpired',"))return {sessionExpired,parentLive:!revoked,historyLive:!historyExpired};
    if(query.includes("'sessionLive',"))return {sessionLive:!sessionExpired,parentRevoked:revoked,historyLive:!historyExpired};
    if(query.includes('has_table_privilege'))return true;
    if(query.includes("'textClosed',"))return {textClosed:!text,writeClosed:!text,fileClosed:true};
    assert.match(query,/'projectHistory'/);
    return {introduction:[...intros.values()].filter(draft=>draft.revision).length,projectHistory:projects.length,
      projectReceipts:projects.length,drafts:2+[...intros.values()].filter(draft=>draft.revision).length,
      fileHistory:files.length,fileMetadata:files.filter(row=>row.version).length,fileReceipts:0,publication:0,outbox:0};
  }
  function sql(query) {
    if(query.startsWith('INSERT INTO site_private.s410_history_grants')){
      entitled.add(actors.find(owner=>query.includes(owner.sid)));
    }else if(query.startsWith('UPDATE site_private.s410_history_grants')){
      historyExpired=query.includes("interval '1 second'");
    }else if(query.startsWith('UPDATE auth.sessions')){
      sessionExpired=query.includes("interval '1 minute'");
    }else if(query.startsWith('UPDATE site_private.business_session_grants')){
      revoked=true;
    }else if(query.startsWith('UPDATE site_private.text_publication_runtime')){
      text=false;
    }else if(query.includes('UPDATE site_private.s410_history_runtime')){
      open=query.includes('read_enabled=true');
    }else{
      assert.match(query,/INSERT INTO site_private.s49_file_revisions/);
      const names=[...query.matchAll(/INSERT INTO site_private.s49_files[\s\S]*?VALUES \('[^']+','([^']+)','([^']+)','[^']+','([^']+)'/g)];
      const rows=[...query.matchAll(/VALUES \('[^']+',(\d+),'[^']+','([^']+)',(?:'([^']+)'|NULL),'([^']+)'\);\n {6}INSERT INTO site_private.s49_file_audit/g)];
      assert.equal(rows.length,6);
      for(const [,number,slot,asset,at] of rows){
        const name=names.find(match=>match[1]===asset);
        files.push({number:Number(number),slot,version:name?.[2]??null,name:name?.[3]??null,at});
      }
    }
  }
  function access(owner){
    if(!open)return dbClosed;
    if(!entitled.has(owner)||owner===b&&(revoked||sessionExpired||historyExpired))return dbDenied;
  }
  const version=(section,number,at)=>({id:section+':'+number,section,kind:'revision',number,at});
  function fileBasis(basis){
    const slots=new Map();
    for(const row of files.slice(0,basis))slots.set(row.slot,row);
    return [...slots.values()].filter(row=>row.version).sort((x,y)=>x.slot.localeCompare(y.slot))
      .map(({slot,name,version})=>({slot,name,version}));
  }
  async function rest(name,{view_key:view,args},token){
    assert.equal(name,'s410_read_history');
    take('textHTTP','rpcHTTP');
    const owner=actors.find(candidate=>candidate.token===token);
    const denied=access(owner);
    if(denied)return denied;
    const versions=[version('introduction',1,stamped(0)),...(owner===a?[
      ...projects.map(row=>version('projects',row.number,row.at)),...files.map(row=>version('files',row.number,row.at)),
    ]:[])].sort((x,y)=>y.at.localeCompare(x.at)||y.id.localeCompare(x.id));
    if(view==='version'){
      const found=versions.find(item=>item.id===args.id);
      if(!found)return dbDenied;
      const {section,number}=found;
      const pair=section==='introduction'?
        [{schema_version:1,entries:[intros.get(owner).record]},{schema_version:1,entries:[intros.get(owner).record]}]:
        section==='files'?[fileBasis(number),fileBasis(6)]:[projects[number-1].content,projects.at(-1).content];
      return {status:200,value:{version:found,content:pair[0],current:pair[1]},reusedSocket:true};
    }
    const filtered=versions.filter(row=>!args.section||row.section===args.section);
    const start=args.cursor?6:0;
    return {status:200,reusedSocket:true,value:{items:filtered.slice(start,start+6).map(row=>view==='versions'?row:{
      id:row.id,section:row.section,at:row.at,revision:row.number,action:row.section==='files'?'assign':'save',versionId:row.id,
    }),next:filtered.length>start+6?'page2':null}};
  }
  const mf={async dispatchFetch(url,init){
    const {pathname,searchParams}=new URL(url);
    const owner=actors.find(candidate=>candidate.cookie===init.headers.Cookie);
    if(pathname.startsWith(historyPath)){
      if(!owner)return response({code:'SESSION_REQUIRED'},401);
      if(init.headers[workspaceScopeHeader]!==owner.scope)return response({code:'WORKSPACE_CHANGED'},409);
      take('textHTTP','authHTTP');
      const [view,id]=pathname.slice(historyPath.length+1).split('/');
      const result=await rest('s410_read_history',{view_key:view,args:historyQuery(view,searchParams,id)},owner.token);
      if(result.status!==200)return response({code:result.status===503?'NOT_CONFIGURED':'BUSINESS_DENIED'},result.status);
      return response(view==='version'?parseVersionDetail(result.value,id):parseHistoryPage(result.value,view),200,owner.scope);
    }
    if(pathname==='/api/files')return response(null,404);
    assert.ok(owner);
    take('textHTTP','authHTTP');
    if(init.method==='GET'){
      take('textHTTP','rpcHTTP');
      return pathname===introductionPath?response(intros.get(owner)):
        text?response(projects.at(-1)?.content):response({code:'NOT_CONFIGURED'},503);
    }
    const body=JSON.parse(init.body);
    if(pathname.endsWith('/operation')||pathname.endsWith('/introduction-receipt')){
      take('textHTTP','rpcHTTP','lookups');
      return response(receipts.get(body.requestId)??{state:'unknown'});
    }
    assert.equal(frozen,false);
    take('textHTTP','rpcHTTP','nativeSaves','allSaveEntrances');
    if(!text){
      witness.upstream.push({rpc:'save_resume_text',requestId:body.requestId,status:503,code:'PT503'});
      return response({code:'NOT_CONFIGURED'},503);
    }
    if(pathname===introductionPath){
      const {command}=body;
      const last=intros.get(owner);
      const draft={...last,revision:last.revision+1,record:command.payload.entries[0]};
      const saved={state:'saved',draft,changed:true,requestId:command.request_id,digest:createHash('sha256').update(JSON.stringify({operation:'save_text_draft',...command})).digest('hex')};
      intros.set(owner,draft);
      receipts.set(saved.requestId,saved);
      return lost?response({code:'COMMIT_UNKNOWN'},503):response(saved);
    }
    assert.equal(pathname,resumeTextPath+'/save');
    const snapshot={siteId:owner.site,section:'projects',revision:body.expectedRevision+1,content:body.content};
    const saved={state:'saved',requestId:body.requestId,digest:await textCommandDigest(body),snapshot};
    projects.push({number:snapshot.revision,request:body.requestId,content:body.content,at:stamped(snapshot.revision)});
    receipts.set(saved.requestId,saved);
    return response(saved);
  }};
  return {counts,witness,context:{a,b,mf,origin,witness,take,sql,obs:observation,rest,remaining:true,
    phase(name){witness.stage=name;},mark(name){witness.cases.push(name);},freeze(){frozen=true;},
    checkDenial(role,stmt,options){
      take('sqlObservation');
      assert.equal(role,'supabase_admin');
      assert.match(stmt,/^SET SESSION AUTHORIZATION (authenticated|anon|authenticator|service_role); (?:SELECT|UPDATE|DELETE)/);
      if(/; (UPDATE|DELETE)/.test(stmt))assert.equal(options.readOnly,false);
    },
    async runBrowserChecks({b:owner,withExpiredHistory}){
      assert.equal(owner,b);
      for(const kind of ['chrome','safari']){
        const result=JSON.parse(readFileSync(join(process.env.S410_EVIDENCE,kind,'driver-result.json')));
        assert.ok(result.passed&&result.synthetic);
        for(const row of result.workerResponses){
          take('textHTTP','browserHTTP');
          (witness.browserHttp??=[]).push(row);
        }
        for(const call of result.historyCalls){
          assert.ok(call.owner==='alice'||call.owner==='bob');
          take('textHTTP','rpcHTTP');
        }
      }
      await withExpiredHistory(b,async()=>assert.deepEqual(access(b),dbDenied));
    },
  }};
}

test('fully replays remaining history driver, DTO results, browser wire evidence, and authorization transitions',async()=>{
  const {context,witness,counts}=rehearsal();
  await runHistory(context);
  assert.equal(witness.securityStop,false);
  assert.equal(witness.saves.filter(row=>row.state==='confirmed').length,5);
  assert.deepEqual([counts.workerSaves,counts.nativeSaves],[6,6]);
  assert.ok(witness.cases.some(name=>name.includes('same signed credentials')));
  assert.ok(witness.cases.some(name=>name.includes('still-qualified Owner')));
  assert.ok(witness.cases.some(name=>name.includes('warm')||name.includes('parent revocation')));
  assert.ok(witness.cases.some(name=>name.includes('denied a text save')));
  assert.ok(counts.textHTTP<500&&counts.lookups<=16&&counts.sqlObservation<=72);
});

test('lost response freezes writes and reconciles the same original key before stop',async()=>{
  const {context,witness}=rehearsal({lost:true});
  await assert.rejects(runHistory(context),{message:'UNEXPECTED_SAVE_REPLY_STOPPED'});
  assert.equal(witness.stage,'history-reconciliation');
  assert.equal(witness.saves[0].requestId,witness.saves[1].requestId);
  assert.equal(witness.saves[1].state,'reconciled');
});

test('nested reserves reject business overruns and remain available in reconciliation and cleanup',()=>{
  checkHistoryPlan();
  const counts=Object.fromEntries(Object.keys(remainingHistoryLimits).map(key=>[key,0]));
  chargeHistory(counts,'preflight',{textHTTP:650,lookups:16,sqlObservation:72});
  for(const kind of ['textHTTP','lookups','sqlObservation'])
    assert.throws(()=>chargeHistory(counts,'S4.10-browser',{[kind]:1}),/BUDGET_HISTORY_REQUEST/);
  chargeHistory(counts,'history-reconciliation',{textHTTP:8,lookups:8});
  chargeHistory(counts,'cleanup',{sqlObservation:24});
  assert.deepEqual([counts.textHTTP,counts.lookups,counts.sqlObservation],[658,24,96]);
});
