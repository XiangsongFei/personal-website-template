import assert from 'node:assert/strict';
import {execFileSync,spawn,spawnSync} from 'node:child_process';
import {createHash,createPublicKey,generateKeyPairSync,randomBytes,randomUUID,sign,verify} from 'node:crypto';
import {once} from 'node:events';
import {closeSync,existsSync,lstatSync,mkdtempSync,openSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {Agent as UnixAgent,request as unixRequest} from 'node:http';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {runtime} from '../../tests/runtime.mjs';
import {createIdentityAdapter,accountContext} from '../../lib/business/identity.mjs';
import {createBusinessBinding} from '../../lib/business/binding.mjs';
import {verifySecurityEnvelope} from '../../lib/business/r3-verifier.mjs';
import {grantBytes,hex,proofBytes,sha256,uuid} from '../../lib/business/protocol.mjs';
import {prepareIntroduction,introductionText,parseSaveReceipt} from '../../lib/editor/introduction-dto.ts';
import {createAcceptanceSave} from './acceptance-save.mjs';
import {textDraftArgs} from '../../lib/business/introduction-repository.mjs';
import {runFullText,s47Functions,s47RpcNames} from './full-text.mjs';
import {runTargeted} from './targeted.mjs';
import {assertBudgetHeadroom} from './budget.mjs';
import {nativeSafari,openDelegatedBrowser,runDelegated,writeScreenshotIndex} from './delegated.mjs';
import {previewBuildSHA} from '../s48/binding.mjs';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {runPreviewAcceptance,previewTransportProbe,nativePreviewSafari,verifyClosedPreview} from '../s48/acceptance.mjs';
import {chargeHistory,checkHistoryPlan,historyPlan,historyReserves,remainingHistoryLimits} from '../s410/acceptance-budget.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';
import {limits as publicationLimits,publicationBudget} from '../s411/budget.mjs';
import {baseline as publicationBaseline,publicationTargets,verifyPublicationInputs,verifyReauthorizedPublication} from '../s411/preflight.mjs';
import {anonymousRole,installBoundPublicationSql,observeClosedPublication,makePublicationRpcsCallable,
  bindPublicationOwners,closePublicationScope,observePublicationClose} from '../s411/native-scope.mjs';
import {bindPublicationRpc} from '../s411/native-rpc.mjs';
import {openPublicationIngress} from '../s411/public-ingress.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';
import {preparePublication} from '../../lib/publication/transaction.ts';

const mode=process.argv[2];
const publication=mode==='--publication';
const ai=mode==='--ai-joint';
const aiTools=ai?await import('../s412/native-acceptance.mjs'):undefined;
const aiTargeted=ai&&process.argv[3]===aiTools.targetedRun;
const aiScope=ai?aiTools.createJointScope({run:process.argv[3]}):undefined;
const history=mode==='--history'||publication||ai;
const historyRpc='site_api.s410_read_history(text,jsonb)';
const historySql=['supabase/candidates/s49/01-private-assets-closed.sql','supabase/candidates/s49/02-native-binding-review.sql','supabase/candidates/s410/01-owner-history-read.sql'];
assert.ok(history||mode===undefined||mode==='--all-text'||mode==='--follow-up'||mode==='--follow-up-r02'||mode==='--delegated'||mode==='--preview','UNRECOGNIZED_MODE');
const preview=mode==='--preview';
const delegated=mode==='--delegated'||preview;
const previewRun=preview?(process.argv[3]??'s48-preview-acceptance-r01'):null;
if(preview)assert.match(previewRun,/^s48-preview-acceptance-r(?:0[1-9]|[1-9][0-9])$/);
const remainingOnly=mode==='--follow-up-r02';
const followUp=mode==='--follow-up'||remainingOnly;
const full=history||mode==='--all-text'||followUp||delegated;
const project=history?process.argv[3]:preview?previewRun:delegated?'s47-user-acceptance-r01':remainingOnly?'s47-all-text-acceptance-followup-r02':followUp?'s47-all-text-acceptance-followup-r01':full?'s47-all-text-acceptance':'s47-intro-acceptance-20261128-r02';
const issuer='https://users.auth.example.invalid/auth/v1';
const privateOrigin='https://users.draft.example.invalid';
const oldProject='ecv-s33a-20261109-7dd22a81', oldIssuer='http://127.0.0.1:56321/auth/v1';
if(ai)assert.ok(project===aiTools.jointRun||aiTargeted);
else if(publication)assert.ok(publicationTargets.runs.includes(project));
else if(history)assert.match(project,/^s410-history-acceptance-r0[1-4]$/);
const remainingHistory=history&&!publication&&/r0[34]$/.test(project);
const runHistory=history&&!publication&&!ai?(await import('../s410/history-acceptance.mjs')).runHistory:undefined;
const publicationFileFixtures=publication?(await import('../s410/history-acceptance.mjs')).fixtureFiles:undefined;
const runPublication=publication?(await import('../s411/run-publication.mjs')).runPublication:undefined;
const runtimeDir=ai?'.runtime/s4-12':publication?'.runtime/s4-11':history?'.runtime/s4-10':preview?'.runtime/s4-8':'.runtime/s4-7';
const stageDir=realpathSync(join(runtimeDir,project)), build=join(stageDir,'build');
assert.ok(!existsSync(join(stageDir,'manifest.json')), 'one shot');
if(delegated||history){
  assert.equal(stageDir,join(realpathSync(runtimeDir),project));
  assert.ok(lstatSync(build).isDirectory()&&lstatSync(build).uid===process.getuid());
}
const authBin=join(build,'auth');
const pgBin='/private/var/tmp/ecv-s37-pg-build.mjCv9PFm/installed/bin';
const restBin=realpathSync('../../s35-hosted-acceptance-20261122-58ae9ac7/example-cv-users/.runtime/s37-b-chain-20261126/postgrest');
const textSqlPath='/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/supplement/s37-independent/historical/supabase/candidates/s36-text-only/01-text-publication.sql';
const baseline=ai?'05f94be89c349ae0772f5fd7b846b1f1d2d30723':publication?publicationBaseline:history?'9bc0eca0bc9228f7d2444d70e2059956b2534233':preview?'16cb3e2836bb348cf80e12e573ed3ebcbf2b77d2':'c0a9588254fab69e379d66e501b4e434d392e41c';
const sourceHead=full?execFileSync('/usr/bin/git',['rev-parse','HEAD'],{encoding:'utf8'}).trim():baseline;
let root, db, restSock, historyWorker, historyInstalled=false, database='postgres';
let publicationInventory,publicationInstalled,publicationRpcs,anonRestChild,anonSock,publicIngress,publicationOpenedAt;
const publicationMeter=publication?publicationBudget({clock:()=>publicationOpenedAt===undefined?0:performance.now()-publicationOpenedAt}):undefined;
const dbPort=55447;
const env={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'};
const sha=v=>createHash('sha256').update(v).digest('hex');
const read=p=>readFileSync(p,'utf8');
const literal=s=>"'"+String(s).replaceAll("'","''")+"'";
const json=v=>literal(JSON.stringify(v))+'::jsonb';
const beforeMigrations=JSON.parse(read('tests/s3/migration-source-contract.json'));
const m7=JSON.parse(read('docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json')).m7Adaptation;
const textDigest='97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175';
const limits=remainingHistory?remainingHistoryLimits:history?{textHTTP:800,workerSaves:8,nativeSaves:8,allSaveEntrances:16,lookups:8,sqlObservation:64,passwordLogins:4,grants:4,generations:1,historyGrants:4}:preview?{textHTTP:360,workerSaves:8,nativeSaves:8,allSaveEntrances:8,lookups:8,sqlObservation:24,passwordLogins:4,grants:4,generations:1}:delegated?{textHTTP:360,workerSaves:30,nativeSaves:30,allSaveEntrances:60,lookups:12,sqlObservation:24,passwordLogins:4,grants:4,generations:1}:followUp?{textHTTP:180,workerSaves:16,nativeSaves:16,allSaveEntrances:16,lookups:12,sqlObservation:24,passwordLogins:4,grants:4,generations:1}:full?{textHTTP:180,workerSaves:36,nativeSaves:36,allSaveEntrances:36,lookups:16,sqlObservation:40,passwordLogins:4,grants:4,generations:1}:{textHTTP:48,workerSaves:10,nativeSaves:10,allSaveEntrances:10,lookups:8,sqlObservation:24,passwordLogins:2,grants:2,generations:1};
const textCandidates=full?['01-resume-text','02-repeatable-text','03-introduction-receipt'].map(file=>{
  const path='supabase/candidates/s47/'+file+'.sql';
  const source=read(path);
  return {path:realpathSync(path),source,sha256:sha(source)};
}):[];
const counts=Object.fromEntries(Object.keys(limits).map(k=>[k,0]));
const witness={project,sourceHead,counts,limits,cases:[],saves:[],upstream:[],stage:'preflight'};
let stopRequested=false;
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{stopRequested=true;writesFrozen=true;});
const note=e=>{witness.saves.push(e);report();};
const report=()=>{
  if(ai)witness.aiBudget=aiScope.meter.evidence();
  writeFileSync(join(stageDir,'receipt.json'),JSON.stringify(witness,null,2)+'\n',{mode:0o600});
};
const phase=name=>{witness.stage=name;report();console.log('STAGE',name);};
const mark=(name,data={})=>{witness.cases.push({name,...data});report();console.log('PASS',name);};
function ensureBudget(allocation,label) {
  const ceiling={...limits,sqlObservation:limits.sqlObservation-(witness.stage==='cleanup'?0:2)};
  try {assertBudgetHeadroom(counts,ceiling,allocation,label);}
  catch(error){witness.budgetStop={stage:witness.stage,reason:error.message,allocation};report();throw error;}
}
const delegatedHttpReserve=24;
function take(...kinds) {
  if(ai){
    const group=witness.stage==='cleanup'?'cleanup':witness.stage;
    if(stopRequested&&group!=='cleanup'&&group!=='reconcile')throw Error('STOP_REQUESTED');
    const delta={};
    const mapped={textHTTP:'http',sqlObservation:'sql',passwordLogins:'login',grants:'grant',generations:'generation',nativeSaves:'nativeSave'};
    for(const kind of kinds){
      const key=mapped[kind];
      if(key)delta[key]=(delta[key]??0)+1;
    }
    aiScope.meter.step(group,delta);
    report();
    return;
  }
  if(publication){
    const allocation={};
    const names={textHTTP:'http',sqlObservation:'sql',passwordLogins:'login',grants:'grant',generations:'generation',
      workerSaves:'save',nativeSaves:'nativeSave',lookups:'lookup'};
    for(const kind of kinds){
      if(kind==='allSaveEntrances')continue;
      const key=names[kind];
      assert.ok(key,kind);
      allocation[key]=(allocation[key]??0)+1;
    }
    chargePublication(allocation);
    return;
  }
  if(stopRequested&&witness.stage!=='cleanup'&&!(history&&witness.stage==='history-reconciliation'&&
    kinds.length===1&&kinds[0]==='sqlObservation')&&!(delegated&&witness.stage==='delegated-original-key'&&
    kinds.length===1&&kinds[0]==='sqlObservation'))throw Error('STOP_REQUESTED');
  const allocation=Object.create(null);
  for(const kind of kinds) allocation[kind]=(allocation[kind]??0)+1;
  if(remainingHistory){
    try {chargeHistory(counts,witness.stage,allocation);}
    catch(error){witness.budgetStop={stage:witness.stage,reason:error.message,allocation};report();throw error;}
    report();
    return;
  }
  if(history&&allocation.textHTTP&&witness.stage!=='cleanup'&&witness.stage!=='history-reconciliation')
    ensureBudget({textHTTP:allocation.textHTTP+150},'HISTORY_RESERVE');
  if(delegated&&allocation.textHTTP&&witness.stage!=='delegated-original-key')
    ensureBudget({textHTTP:allocation.textHTTP+delegatedHttpReserve},'DELEGATED_RESERVE');
  ensureBudget(allocation,'REQUEST');
  for(const [kind,amount] of Object.entries(allocation))counts[kind]+=amount;
  report();
}
function chargePublication(allocation,stage=witness.stage){
  const recovery=stage==='cleanup'||stage==='reconcile';
  if(stopRequested&&!recovery)throw Error('STOP_REQUESTED');
  if(witness.currentBrowser&&allocation.http)allocation={...allocation,browser:allocation.http};
  try{publicationMeter.charge(stage,allocation);}
  catch(error){witness.budgetStop={stage,reason:error.message,allocation};report();throw error;}
  witness.publicationBudget=publicationMeter.evidence();
  report();
}
function execute(bin,args,options={}) {
  return execFileSync(bin,args,{env,encoding:'utf8',timeout:25_000,stdio:['pipe','pipe','pipe'],...options}).trim();
}
function pg(name,args,options) {return execute(join(pgBin,name),args,options);}
const psql=role=>['-XqAtw','-h',root,'-p',String(dbPort),'-U',role,'-d',database,'-v','ON_ERROR_STOP=1','-f','-'];
function sql(input,role='supabase_admin') {
  return pg('psql',psql(role),{input:"SET statement_timeout='12s'; SET lock_timeout='3s';\n"+input});
}
async function holdPublicationSite(site){
  assert.ok(publication&&uuid(site));
  chargePublication({sql:1});
  const child=spawn(join(pgBin,'psql'),psql('supabase_admin'),{env,stdio:['pipe','pipe','pipe']});
  const exit=once(child,'exit');
  let stdout='',stderr='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{stdout+=chunk;});
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  child.stdin.on('error',()=>{});
  child.stdin.write(`SET idle_in_transaction_session_timeout='10s'; BEGIN;
    SELECT 'S411_SITE_LOCKED:'||pg_backend_pid()||':'||id FROM site_data.sites WHERE id='${site}' FOR UPDATE;\n`);
  const holder=()=>/S411_SITE_LOCKED:(\d+):([a-f0-9-]{36})/.exec(stdout);
  async function release(){
    if(child.exitCode===null&&child.signalCode===null)child.stdin.end('COMMIT;\n');
    const [status,signal]=await exit;
    assert.equal(signal,null);
    assert.equal(status,0,stderr.slice(0,200));
  }
  try{
    for(let attempt=0;attempt<30&&!holder();attempt++){
      assert.equal(child.exitCode,null,stderr.slice(0,200));
      await wait(50);
    }
    assert.equal(holder()?.[2],site);
  }catch(error){await stop(child);throw error;}
  return {
    async observeWaiters(){
      const pid=Number(holder()[1]);
      assert.ok(Number.isSafeInteger(pid)&&pid>0);
      const samples=[];
      for(let attempt=0;attempt<12;attempt++){
        const sample=obs(`WITH RECURSIVE blocked(pid) AS (
          VALUES (${pid})
          UNION
          SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid=ANY(pg_blocking_pids(a.pid))
            WHERE a.datname=current_database() AND a.usename='ecv_s3_internal_api_login'
        ) SELECT json_build_object('queued',count(*)-1,'holderActive',
          EXISTS(SELECT FROM pg_stat_activity WHERE pid=${pid} AND datname=current_database() AND xact_start IS NOT NULL))
          FROM blocked;`);
        samples.push(sample);
        if(sample.queued===2&&sample.holderActive){
          (witness.publicationLockObservations??=[]).push(samples);report();
          return sample.queued;
        }
        await wait(95);
      }
      (witness.publicationLockObservations??=[]).push(samples);report();
      throw Error('S411_TWO_DATABASE_WAITERS_NOT_OBSERVED');
    },
    release,
  };
}
function obs(query) {
  take('sqlObservation');
  return JSON.parse(sql('BEGIN READ ONLY;\n'+query+'\nCOMMIT;'));
}
function checkDenial(role,statement,{readOnly=true}={}) {
  take('sqlObservation');
  const out=spawnSync(join(pgBin,'psql'),psql(role),{input:"\\set VERBOSITY verbose\nBEGIN"+(readOnly?" READ ONLY":"")+";\n"+statement+"\nROLLBACK;\n",env,encoding:'utf8',timeout:5000});
  assert.equal(out.status,3);
  assert.match(out.stderr,/42501:/);
}
function definition(source,name) {
  const match=source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION site_private[.]'+name+'[(][\\s\\S]*?\\$fn\\$;','m'));
  assert.ok(match,name);
  return match[0];
}
function bound(source,oldValue,newValue) {
  assert.equal(source.split(oldValue).length,2);
  return source.replace(oldValue,newValue);
}
const textSql=read(textSqlPath);
const migrations=Object.fromEntries(Object.keys(beforeMigrations).map(name=>[name,read('supabase/migrations/'+name)]));
const m5Source=migrations['20261110183047_s3_registered_business_proofs.sql'];
const identitySource=definition(migrations[m7.file],'auth_source_identity');
const checkSource=definition(m5Source,'check_ticket_claims');
const bridge=`
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('s47.fixture')<>'${project}' OR inet_server_addr() IS NOT NULL
 OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
   AND project_ref='${oldProject}' AND auth_issuer='${oldIssuer}')
 OR EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM site_private.proof_generations)
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='site_private.auth_source_identity()'::regprocedure)<>'${sha(identitySource.split('$fn$')[1])}'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='site_private.check_ticket_claims(jsonb)'::regprocedure)<>'${sha(checkSource.split('$fn$')[1])}'
 THEN RAISE EXCEPTION 'S47_CLOSED_BRIDGE_SCOPE'; END IF;
END
$guard$;
ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_project_ref_check, DROP CONSTRAINT business_runtime_auth_issuer_check;
UPDATE site_private.business_runtime SET project_ref='${project}',auth_issuer='${issuer}';
ALTER TABLE site_private.business_runtime
 ADD CONSTRAINT business_runtime_project_ref_check CHECK(project_ref='${project}'),
 ADD CONSTRAINT business_runtime_auth_issuer_check CHECK(auth_issuer='${issuer}');
${bound(identitySource,oldIssuer,issuer)}
${bound(checkSource,oldProject,project).replace(/^CREATE FUNCTION/,'CREATE OR REPLACE FUNCTION')}
COMMIT;
`;

let started=false, authority=false, armed=false, changedAcl=false, mf, authChild, restChild, authBase, authPort, origin, appPort;
let sessionBrowser, safariChild, safariPort, delegatedTimer;
let failed=false, cleanupFailed=false, loseFor, fingerprint, restEnv, writesFrozen=false, s47GateOpen=false, s47AclOpened=false;
const users=[];
const loginReplies=new Map();
const trustedTokens=new Set();
const nativeCounts={};
const transportProbe=preview?previewTransportProbe():null;
let bobCookies,historyRestAgent;
function start(bin,args,localEnv) {
  if(!ai)return spawn(bin,args,{env:{...env,...localEnv},cwd:build,stdio:'ignore'});
  const label=bin===authBin?'gotrue':bin===restBin?'postgrest':'safari-driver';
  const fd=openSync(join(stageDir,label+'.log'),'a',0o600);
  try{return spawn(bin,args,{env:{...env,...localEnv},cwd:build,stdio:['ignore',fd,fd]});}
  finally{closeSync(fd);}
}
async function stop(child) {
  if (!child || child.exitCode!==null || child.signalCode!==null) return;
  const done=once(child,'exit');
  child.kill('SIGTERM');
  const timer=setTimeout(()=>child.kill('SIGKILL'),2500);
  try {await done;} finally {clearTimeout(timer);}
}
async function availablePort(preferred=0) {
  const server=createServer();
  const listening=once(server,'listening');
  server.listen(preferred,'127.0.0.1');
  await listening;
  const port=server.address().port;
  await new Promise((res,rej)=>server.close(e=>e?rej(e):res()));
  return port;
}
const credential = 'sb_publishable_'+randomBytes(16).toString('hex');
let jwks;
async function authWire(p,{method='GET',token,body}={}) {
  assert.match(p,/^\/(?:health|\.well-known\/jwks\.json|user|token\?grant_type=password|logout\?scope=local|admin\/users)$/);
  if(history)take('textHTTP',...(remainingHistory?['authHTTP']:[]));
  return fetch(authBase+p,{method,redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
}
async function authProxy(request) {
  const url=new URL(request.url);
  assert.equal(url.origin,'https://users.auth.example.invalid');
  assert.equal(request.headers.get('apikey'),credential);
  const target=url.pathname.slice('/auth/v1'.length)+url.search;
  if(remainingHistory&&target==='/token?grant_type=refresh_token')take('textHTTP','authHTTP','refreshes');
  assert.ok(['/.well-known/jwks.json','/user','/token?grant_type=password','/logout?scope=local'].includes(target));
  const token=request.headers.get('authorization')?.slice('Bearer '.length);
  const submit=target==='/token?grant_type=password';
  if (submit) take('passwordLogins');
  const body=submit?await request.json():undefined;
  if (submit) assert.ok(users.some(u=>body.email===u.email && body.password===u.password));
  const result=await authWire(target,{method:request.method,token,body});
  if(aiTargeted){
    (witness.aiAuth??=[]).push({stage:witness.stage,path:target,status:result.status});
    report();
  }
  if (submit && result.ok) loginReplies.set(body.email,await result.clone().json());
  return result;
}
function dbRequest(name,args,token,rollback=false,{socketPath=restSock,profile='site_api',agent=historyRestAgent??false}={}) {
  const submit=JSON.stringify(args);
  return new Promise((resolve,reject)=>{
    const request=unixRequest({socketPath,path:'/rpc/'+name,method:'POST',agent,signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json','Content-Profile':profile,'Accept-Profile':profile,
        'Content-Length':Buffer.byteLength(submit),...(token?{Authorization:'Bearer '+token}:{}),...(rollback?{Prefer:'tx=rollback'}:{})}},async response=>{
      try {
        const pieces=[];
        let size=0;
        for await(const chunk of response) {
          size+=chunk.length;
          if(size>(publication?1_600_000:131072)) throw Error('REST_SIZE');
          pieces.push(chunk);
        }
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(pieces));
        assert.ok(response.complete);
        resolve({status:response.statusCode,value:JSON.parse(raw),rolledBack:response.headers['preference-applied']==='tx=rollback',reusedSocket:request.reusedSocket});
      } catch(e) {reject(e);}
    });
    request.once('error',reject);
    request.end(submit);
  });
}
const publicationPath='/api/sites/publication';
const publicationRoutes=new Set(['/api/account/login','/api/account/logout','/api/sites/introduction',
  '/api/sites/resume-text/save',publicationPath,publicationPath+'/receipt']);
function publicationWorkerFetch(target,init={}){
  const path=new URL(target).pathname;
  const method=init.method??'GET';
  assert.ok(['GET','HEAD'].includes(method)||(method==='POST'&&publicationRoutes.has(path)),'S411_WORKER_PATH');
  chargePublication({http:1,...(method==='POST'&&path===publicationPath?{ownerMutation:1}:{}),
    ...(method==='POST'&&path===publicationPath+'/receipt'?{lookup:1}:{}),
    ...(method==='POST'&&['/api/sites/introduction','/api/sites/resume-text/save'].includes(path)?{save:1}:{})},
    path===publicationPath+'/receipt'&&publicationRpcs?.pending().length?'reconcile':witness.stage);
  return mf.dispatchFetch(target,init);
}
function bindNativePublicationRpc(){
  return bindPublicationRpc({
    actorForToken:token=>users.find(actor=>actor.token===token),
    privateRpc(args,token){
      const pending=publicationRpcs?.pending().length;
      chargePublication({http:1,...(args.view_key==='submit'?{nativeMutation:1}:{}),
        ...(args.view_key==='receipt'?{lookup:1}:{})},args.view_key==='receipt'&&pending?'reconcile':witness.stage);
      return dbRequest('s411_owner_publication',args,token);
    },
    anonymousRpc(args){
      chargePublication({http:1});
      return dbRequest('s411_public_snapshot',args,null,false,{socketPath:anonSock,profile:'public',agent:false});
    },
    record(entry){witness.upstream.push({phase:witness.stage,...entry});report();},
    independentReceipt({site,requestId,digest},receipt){
      chargePublication({sql:1},'reconcile');
      const result=JSON.parse(sql(`BEGIN READ ONLY; SELECT coalesce((SELECT result
        FROM site_private.operation_requests WHERE site_id='${site}' AND request_id='${requestId}'
          AND payload_digest='${digest}' AND operation IN ('publish_site','unpublish_site') AND state='succeeded'),'null'); COMMIT;`));
      return result!==null&&result.pointer.revision===receipt.pointer.revision&&result.pointer.snapshotId===receipt.pointer.snapshotId
        &&result.digest===digest&&result.requestId===requestId&&result.site_id===site&&result.changed===receipt.changed;
    },
  });
}
async function rest(name,args,token,{setup=false,rollback=false}={}) {
  assert.ok([...(history?['s410_read_history']:[]),'get_my_site','read_introduction','save_text_draft','read_text_publication_operation',
    'apply_business_grant','create_site',...(full?s47RpcNames:[])].includes(name));
  take(...(!setup||history?['textHTTP']:[]),...(remainingHistory?['rpcHTTP']:[]),
    ...(['save_text_draft','save_resume_text'].includes(name)?['allSaveEntrances','nativeSaves']:[]),
    ...(['read_text_publication_operation','read_resume_text_operation','read_introduction_receipt'].includes(name)?['lookups']:[]),
    ...(name==='apply_business_grant'?['grants']:[]));
  nativeCounts[name]=(nativeCounts[name]??0)+1;
  const r=await dbRequest(name,args,token,rollback);
  witness.upstream.push({phase:witness.stage,rpc:name,status:r.status,
    ...(typeof r.value?.code==='string'&&/^(?:PGRST[0-9]+|[A-Z0-9]{5})$/.test(r.value.code)?{code:r.value.code}:{}),
    ...((args.input?.request_id||args.input?.requestId)?{requestId:args.input.request_id??args.input.requestId}:{}),
    ...(remainingHistory&&name==='s410_read_history'?{view:args.view_key,versionId:args.args?.id,
      browser:witness.currentBrowser,filtered:!!args.args?.section||!!args.args?.search,continued:!!args.args?.cursor}:{}),transaction:r.rolledBack?'rollback-preference-applied':'default',...(history?{reusedSocket:r.reusedSocket}:{})});
  report();
  return r;
}
async function rpcProxy(request) {
  const url=new URL(request.url);
  assert.ok([privateOrigin,...(history?['https://users.history.example.invalid']:[]),...(full?['https://users.resume.example.invalid']:[])].includes(url.origin));
  assert.equal(request.method,'POST');
  assert.equal(request.headers.has('cookie'),false);
  const name=url.pathname.slice('/rpc/'.length);
  if(history)assert.equal(name==='s410_read_history',url.origin==='https://users.history.example.invalid');
  assert.ok([...(history?['s410_read_history']:[]),'get_my_site','read_introduction','save_text_draft','read_text_publication_operation',...(full?s47RpcNames:[])].includes(name));
  const args=await request.json();
  const token=request.headers.get('authorization')?.slice('Bearer '.length);
  assert.ok(trustedTokens.has(token));
  const writing=['save_text_draft','save_resume_text'].includes(name);
  if(history&&!publication&&writing&&name==='save_resume_text')assert.equal(args?.input?.section,'projects');
  if(writing && writesFrozen)throw Error('SAVE_DISPATCH_FROZEN');
  let r;
  try {r=await rest(name,args,token);}
  catch(error){if(full&&writing)writesFrozen=true;throw error;}
  if(full&&writing&&r.status>=500)writesFrozen=true;
  if(name==='save_text_draft' && args.input?.request_id===loseFor && r.status===200){
    assert.equal(r.value.request_id,loseFor);
    writesFrozen=true;
    witness.deliberatelyLostCommittedReply=true;
    return Response.json({code:'LOCAL_RESPONSE_LOST'},{status:503});
  }
  const response=Response.json(r.value,{status:r.status});
  return transportProbe?transportProbe.forward(name,args,response):response;
}
const path='/api/sites/introduction';
async function dispatch(actor,{attempt,reconcile=false,anonymous=false}={}) {
  take('textHTTP',...(attempt&&!reconcile?['workerSaves','allSaveEntrances']:[]));
  const response=await mf.dispatchFetch(origin+path+(reconcile?'/operation':''),{
    method:attempt?'POST':'GET',redirect:'manual',
    headers:{...(!anonymous?{Cookie:actor.cookie,'X-Workspace-Draft-Scope':actor.scope}:{}),
      ...(attempt?{Origin:origin,'Content-Type':'application/json'}:{})},
    ...(attempt?{body:JSON.stringify(attempt.body)}:{})
  });
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('cloudflare-cdn-cache-control'),'no-store');
  assert.equal(response.headers.getSetCookie().length,0);
  return {status:response.status,value:await response.json()};
}
const stateCheck=`SELECT json_build_object(
 'sites',(SELECT count(*) FROM site_data.sites),
 'ownerMirrors',(SELECT count(*) FROM site_data.sites s JOIN site_data.site_members m ON (m.site_id,m.auth_user_id,m.role,m.state)=(s.id,s.owner_auth_user_id,'owner','active')),
 'drafts',(SELECT count(*) FROM site_data.draft_revisions),
 'siteRevisionSum',(SELECT sum(draft_revision) FROM site_data.sites),
 'sectionRevisionSum',(SELECT sum(revision) FROM site_data.section_state),
 'operations',(SELECT count(*) FROM site_private.operation_requests WHERE operation='save_text_draft'),
 'audits',(SELECT count(*) FROM site_private.text_publication_audit),
 'maps',(SELECT count(*) FROM site_private.text_digest_mappings),
 'published',(SELECT count(*) FROM site_data.site_publications WHERE state<>'unpublished' OR snapshot_id IS NOT NULL OR publication_revision<>0),
 'outbox',(SELECT count(*) FROM site_private.publication_outbox));`;
const legacyCheck=`SELECT json_build_object('sites',(SELECT count(*) FROM site_data.sites),
 'ownerMirrors',(SELECT count(*) FROM site_data.sites s JOIN site_data.site_members m ON (m.site_id,m.auth_user_id,m.role,m.state)=(s.id,s.owner_auth_user_id,'owner','active')),
 'revisions',(SELECT coalesce(json_agg(json_build_array(site_id,site_revision,digest,payload) ORDER BY site_id),'[]') FROM site_data.draft_revisions),
 'closed',(SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime));`;
function gate(on, text=false) {
  const change=`UPDATE site_private.business_runtime SET enabled=${on},proof_verifier_ready=${on};`;
  sql(`BEGIN; SELECT pg_advisory_xact_lock(3303,5);
    ${on?"ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_proof_verifier_ready_check;":''}
    ${change}
    ${text?`UPDATE site_private.text_publication_runtime SET write_enabled=${on},public_read_enabled=false,outbox_enabled=false;`:''}
    ${on?'':"ALTER TABLE site_private.business_runtime ADD CONSTRAINT business_runtime_proof_verifier_ready_check CHECK(NOT proof_verifier_ready);"}
    COMMIT;`);
  armed=on;
}
const rpcFunctions=[
 'site_api.apply_business_grant(jsonb)','site_api.create_site(jsonb)','site_api.get_my_site()',
 'site_api.read_introduction(uuid)','site_api.read_create_operation(jsonb)'
];
const saveFunctions=['site_api.save_text_draft(uuid,jsonb,text)','site_api.read_text_publication_operation(uuid,text,jsonb,text)'];
const publishFunctions=['site_api.publish_site(uuid,jsonb,text)','site_api.unpublish_site(uuid,jsonb,text)'];
const deniedRoles=['anon','authenticated','authenticator','service_role'];
const primary = {auth:'supabase_auth_admin',api:'ecv_s3_internal_api_login',reg:'ecv_s3_registration_login'};
const gen='s47-intro-once';
async function startRest() {
  assert.ok(!restChild || restChild.exitCode!==null || restChild.signalCode!==null);
  // Only reuse this run's mode-0700 directory, after the previous child exited.
  if(existsSync(restSock)) {
    assert.ok(lstatSync(restSock).isSocket());
    rmSync(restSock);
  }
  if(history){
    historyRestAgent?.destroy();
    historyRestAgent=new UnixAgent({keepAlive:true,maxSockets:publication?2:1});
  }
  restChild=start(restBin,[],restEnv);
  for(let i=0;i<60&&!existsSync(restSock);i++){assert.equal(restChild.exitCode,null);await wait(50);}
  assert.ok(lstatSync(restSock).isSocket() && (lstatSync(restSock).mode&0o777)===0o600);
}
async function startAnonymousRest(dsn){
  anonSock=join(root,'anon.sock');
  anonRestChild=start(restBin,[],{PGRST_DB_URI:dsn(anonymousRole),PGRST_DB_SCHEMAS:'public',
    PGRST_DB_ANON_ROLE:'anon',PGRST_DB_CONFIG:'false',PGRST_DB_CHANNEL_ENABLED:'false',
    PGRST_OPENAPI_MODE:'disabled',PGRST_DB_POOL:'1',PGRST_SERVER_UNIX_SOCKET:anonSock,
    PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'crit'});
  for(let i=0;i<60&&!existsSync(anonSock);i++){assert.equal(anonRestChild.exitCode,null);await wait(50);}
  assert.ok(lstatSync(anonSock).isSocket()&&(lstatSync(anonSock).mode&0o777)===0o600);
}
async function publicationRollback(actor,command){
  const attempt=await preparePublication({siteId:actor.site,uid:actor.uid,sid:actor.sid},command);
  chargePublication({http:1,nativeMutation:1});
  const result=await dbRequest('s411_owner_publication',{target:actor.site,view_key:'submit',command:attempt.command},actor.token,true);
  if(!result.rolledBack)throw Object.assign(Error('S411_ROLLBACK_PREFERENCE_NOT_APPLIED'),{securityStop:true});
  return {...result,digest:attempt.digest};
}
const receiptQuery=(pending)=>`SELECT json_build_object('state',CASE
    WHEN EXISTS(SELECT FROM site_private.operation_requests r WHERE r.request_id='${pending.requestId}'
      AND r.payload_digest='${pending.digest}' AND r.actor_auth_user_id='${pending.uid}'
      AND r.actor_session_id='${pending.sid}' AND r.site_id='${pending.siteId}' AND r.basis_draft_revision=${pending.basisRevision}
      AND r.operation='save_text_draft' AND r.state='succeeded') THEN 'committed'
    ELSE 'unobserved' END,'revision',(SELECT draft_revision FROM site_data.sites WHERE id='${pending.siteId}'),
    'audit',EXISTS(SELECT FROM site_private.text_publication_audit a JOIN site_private.operation_requests r
       ON (r.id,r.site_id)=(a.operation_id,a.site_id) WHERE r.request_id='${pending.requestId}' AND r.site_id='${pending.siteId}'));`;
function authenticate(token) {
  const parts=token.split('.');
  const head=JSON.parse(Buffer.from(parts[0],'base64url'));
  const claims=JSON.parse(Buffer.from(parts[1],'base64url'));
  assert.equal(head.alg,'ES256');
  const key=jwks.keys.find(k=>k.kid===head.kid);
  assert.ok(key);
  assert.ok(verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{
    key:createPublicKey({key,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(parts[2],'base64url')));
  assert.equal(claims.iss,issuer);
  return claims;
}
function delegatedReadback(a,b,receipts,bobExpected) {
  const observed=obs(`SELECT json_build_object(
    'owners',(SELECT count(*) FROM site_data.sites WHERE (id,owner_auth_user_id) IN (('${a.site}','${a.uid}'),('${b.site}','${b.uid}'))),
    'outbox',(SELECT count(*) FROM site_private.publication_outbox),
    'published',(SELECT count(*) FROM site_data.site_publications WHERE state<>'unpublished'),
    'records',(SELECT coalesce(json_agg(json_build_object('siteId',v.site_id,'section',v.section,
      'revision',v.revision,'content',v.content,'requestId',v.request_id,'digest',r.digest,
      'ownerMatched',v.actor_uid=r.actor_uid AND v.actor_uid=CASE WHEN v.site_id='${a.site}' THEN '${a.uid}'::uuid ELSE '${b.uid}'::uuid END,
      'basis',r.basis_revision,'occurred',v.occurred_at IS NOT NULL) ORDER BY v.site_id,v.section,v.revision),'[]')
      FROM site_private.resume_text_revisions v LEFT JOIN site_private.resume_text_receipts r
        USING(site_id,section,revision,request_id)),
    'receiptCount',(SELECT count(*) FROM site_private.resume_text_receipts),
    'introductions',(SELECT coalesce(json_agg(json_build_object('siteId',h.site_id,'record',h.payload->'entries'->0,
      'revision',h.section_revision,'requestId',r.request_id,'digest',r.payload_digest,
      'audit',EXISTS(SELECT FROM site_private.text_publication_audit e WHERE e.site_id=r.site_id AND e.operation_id=r.id),
      'ownerMatched',h.actor_auth_user_id=r.actor_auth_user_id AND h.actor_auth_user_id='${a.uid}')),'[]')
      FROM site_data.draft_revisions h JOIN site_private.operation_requests r ON (h.site_id,h.operation_id)=(r.site_id,r.id)
        WHERE h.section_key='introduction' AND h.site_revision>0));`);
  witness.databaseReadback??=[];
  witness.databaseReadback.push(observed);
  report();
  assert.equal(observed.owners,2);
  assert.equal(observed.outbox,0);
  assert.equal(observed.published,0);
  assert.equal(observed.records.filter(row=>row.siteId===b.site).length,bobExpected);
  const text=receipts.filter(receipt=>receipt.section!=='introduction');
  const introductions=receipts.filter(receipt=>receipt.section==='introduction');
  assert.equal(observed.records.length,text.length);
  assert.equal(observed.receiptCount,text.length);
  assert.equal(observed.introductions.length,introductions.length);
  for(const expected of text){
    const found=observed.records.find(row=>row.requestId===expected.requestId);
    assert.deepEqual(found,{siteId:expected.siteId,section:expected.section,revision:expected.revision,
      content:expected.content,requestId:expected.requestId,digest:expected.digest,ownerMatched:true,basis:expected.revision-1,occurred:true});
  }
  for(const expected of introductions){
    const found=observed.introductions.find(row=>row.requestId===expected.requestId);
    assert.deepEqual(found,{siteId:expected.siteId,record:expected.content,revision:expected.revision,
      requestId:expected.requestId,digest:expected.digest,audit:true,ownerMatched:true});
  }
  mark('independent PostgreSQL content, owner, version and receipt readback',
    {resumeText:text.length,introductions:introductions.length,bobRevisions:bobExpected,outbox:0});
}
function verifyDelegatedLogout(oldActor,newActor) {
  assert.notEqual(oldActor.sid,newActor.sid);
  const state=obs(`SELECT json_build_object(
    'oldSessionGone',NOT EXISTS(SELECT FROM auth.sessions WHERE id='${oldActor.sid}'),
    'oldRefreshUsable',EXISTS(SELECT FROM auth.refresh_tokens WHERE session_id='${oldActor.sid}' AND NOT revoked),
    'newSessionPresent',EXISTS(SELECT FROM auth.sessions WHERE id='${newActor.sid}' AND user_id='${newActor.uid}'
      AND not_after>clock_timestamp()+interval '25 minutes'),
    'newGrantActive',EXISTS(SELECT FROM site_private.business_session_grants WHERE id='${newActor.grant}'
      AND auth_session_id='${newActor.sid}' AND revoked_at IS NULL AND expires_at>clock_timestamp()+interval '25 minutes'));`);
  assert.deepEqual(state,{oldSessionGone:true,oldRefreshUsable:false,newSessionPresent:true,newGrantActive:true});
  mark('independent native logout and new qualified session',{previousOwner:oldActor.name,currentOwner:newActor.name,...state});
}
async function reconcileDelegated(){
  writesFrozen=true;
  phase('delegated-original-key');
  for(const {owner,requestId,command} of sessionBrowser.pending.values()){
    if(!uuid(requestId)||!uuid(owner.site))continue;
    try {
      const intro=!!command.command;
      const basis=intro?command.command.expected_draft_revision:command.expectedRevision;
      const digest=intro?sha(JSON.stringify({operation:'save_text_draft',...command.command})):await textCommandDigest(textCommand(command));
      assert.ok(Number.isSafeInteger(basis) && basis>=0);
      let lookupStatus=null;
      if(!stopRequested){
        const result=await rest(intro?'read_introduction_receipt':'read_resume_text_operation',{
          target:owner.site,operation_id:requestId,request_digest:digest,basis,...(intro?{}:{section_key:command.section}),
        },owner.token);
        lookupStatus=result.status;
      }
      const checked=obs(intro?receiptQuery({requestId,digest,uid:owner.uid,sid:owner.sid,siteId:owner.site,basisRevision:basis}):
        `SELECT json_build_object('state',CASE WHEN EXISTS(SELECT FROM site_private.resume_text_receipts r
          WHERE r.site_id='${owner.site}' AND r.request_id='${requestId}' AND r.digest='${digest}'
            AND r.basis_revision=${basis} AND r.actor_uid='${owner.uid}' AND r.actor_sid='${owner.sid}')
          THEN 'committed' ELSE 'unobserved' END);`);
      note({requestId,digest,basis,lookupStatus,checked});
    } catch(error){note({requestId,state:'UNKNOWN',assertion:error.name});}
  }
}
function validateBoundary() {

  assert.equal(pg('postgres',['--version']),'postgres (PostgreSQL) 17.12');
  assert.equal(execute(restBin,['--version']),'PostgREST 16.6');
  assert.equal(execute(authBin,['version']),'v2.198.0');
  assert.equal(sha(textSql),textDigest);
  for(const [name,source] of Object.entries(migrations)) assert.equal(sha(source),beforeMigrations[name]);
  assert.equal(sha(bound(migrations[m7.file],m7.before,m7.after)),m7.newSha256);
  if(!publication)assert.equal(execute('/usr/bin/git',['rev-parse','origin/main']),baseline);
  if(publication){
    publicationInventory=verifyPublicationInputs(project);
    const reauthorization=verifyReauthorizedPublication(project,runtimeDir);
    if(reauthorization)publicationInventory.reauthorization=reauthorization;
    assert.ok(publicationInventory.worktreeClean);
    const rehearsal=JSON.parse(read(join(stageDir,'rehearsal.json')));
    assert.equal(rehearsal.sourceHead,sourceHead);
    assert.equal(rehearsal.buildSHA256,publicationInventory.buildSHA256);
    assert.equal(rehearsal.passed,true);
    assert.deepEqual(rehearsal.browsers,['chrome','safari']);
    assert.equal(rehearsal.kind,'S411_FULL_DRIVER_OFFLINE');
    if(project.endsWith('r02')){
      const prior=JSON.parse(read(join(runtimeDir,publicationTargets.runs[0],'receipt.json')));
      assert.equal(prior.outcome,'STOPPED_AND_CLEANED');
      assert.ok(prior.cleanup.dbDirectoryRemoved&&prior.cleanup.postgresSocketRemoved&&prior.cleanup.postgrestExited);
      assert.ok(!prior.securityStop&&!prior.publicationPending?.length);
    }
  }
  if(remainingHistory){
    checkHistoryPlan();
    const rehearsal=JSON.parse(read(join(stageDir,'rehearsal.json')));
    assert.equal(rehearsal.synthetic,true);
    assert.equal(rehearsal.passed,true);
    assert.equal(rehearsal.buildSHA256,previewBuildSHA());
    for(const [path,digest] of Object.entries(rehearsal.sources))assert.equal(sha(readFileSync(path)),digest);
    assert.deepEqual(rehearsal.browsers,['chrome','safari']);
    const prior=project.endsWith('r04')?'r03':'r02';
    const receipt=JSON.parse(read(join(runtimeDir,'s410-history-acceptance-'+prior,'receipt.json')));
    assert.equal(receipt.outcome,'STOPPED_AND_CLEANED');
    assert.ok(receipt.cleanup.dbDirectoryRemoved&&receipt.cleanup.postgresSocketRemoved&&receipt.cleanup.postgrestExited);
    assert.equal(receipt.historyClosed.grants,0);
    assert.ok(!receipt.saves?.some(event=>event.state==='UNKNOWN')&&!receipt.securityStop);
  }
  if(history&&!publication&&!ai){
    assert.equal(execute('/usr/bin/git',['branch','--show-current']),'codex/s4-10-activity-and-version-history');
    execute('/usr/bin/git',['merge-base','--is-ancestor',baseline,'HEAD']);
    assert.ok(existsSync('/usr/bin/safaridriver'),'SAFARI_DRIVER_MISSING');
    assert.ok(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),'CHROME_MISSING');
  }else if(preview){
    const base='53e6a2430f05802970505da6427b3cd76a003491';
    execute('/usr/bin/git',['merge-base','--is-ancestor',base,'HEAD']);
    const changed=execute('/usr/bin/git',['diff','--name-only',base,'HEAD']).split('\n').filter(Boolean);
    assert.ok(changed.every(path=>/^(?:example-cv-users\/(?:scripts\/s48\/|scripts\/s47\/(?:run-introduction|delegated)\.mjs$|tests\/(?:fixtures\/introduction-rpc|resume-preview-source\.test)\.mjs$)|resume-users\/S4\/S4\.8\/)/.test(path)),'PREVIEW_PRODUCT_BASELINE_CHANGED');
    assert.equal(execute('/usr/bin/git',['branch','--show-current']),'codex/s4-8-full-site-preview-appearance-20261128');
    const binding=JSON.parse(read(join(stageDir,'binding.json')));
    assert.deepEqual(textCandidates.map(file=>file.sha256),binding.candidateSql);
    assert.equal(sourceHead,binding.sourceHead);
    assert.equal(previewBuildSHA(),binding.buildSHA256);
    assert.equal(binding.rehearsalBuildSHA256,binding.buildSHA256);
    assert.equal(binding.rehearsalOutcome,'SYNTHETIC_REHEARSAL_PASS');
    assert.equal(binding.rehearsalClosedGatePassed,true);
    assert.equal(binding.runId,project);
  } else if(delegated){
    const base='c8459d6fe6d112bdcdf7015a4aa539d84e4b770f';
    const changed=execute('/usr/bin/git',['diff','--name-only',base,'HEAD']).split('\n').filter(Boolean);
    assert.ok(changed.every(path=>/^(?:example-cv-users\/(?:scripts\/s47\/|tests\/browser\/)|resume-users\/S4\/S4\.7\/)/.test(path)),'DELEGATED_BASELINE_CHANGED');
    assert.equal(execute('/usr/bin/git',['branch','--show-current']),'codex/s4-7-complete-text-persistence-20261128');
  }
  if(ai)aiTools.verifyJointPreflight(stageDir,sourceHead,previewBuildSHA(),project);
  if(full){
    assert.equal(execute('/usr/bin/git',['status','--porcelain']),'');
    assert.equal(sha(readFileSync(authBin)),'0d9fed811548b67c45b6a97306ca4eefcb6714011e5294c836e8abdaacfaeda1');
    assert.ok(process.env.S47_PLAYWRIGHT_MODULE && existsSync(process.env.S47_PLAYWRIGHT_MODULE),'PLAYWRIGHT_NOT_CONFIGURED');
  } else assert.equal(execute('/usr/bin/git',['diff','--name-only','HEAD',sourceHead]),'');
}
try {
  validateBoundary();
  let priorC2;
  if(remainingOnly){
    const evidenceRun='s47-all-text-acceptance-followup-r01';
    const receiptSHA256=sha(readFileSync('.runtime/s4-7/'+evidenceRun+'/receipt.json'));
    const manifestSHA256=sha(readFileSync('.runtime/s4-7/'+evidenceRun+'/manifest.json'));
    assert.equal(receiptSHA256,'7ecb0902f89f9e3320ef895682c268253ab166e22d4c578b99793d583b85fbc0');
    assert.equal(manifestSHA256,'fdbb1afb1d5f4ddaa330cf1be98a4d844152343e895595817ef5fbc0207ec7a5');
    priorC2={cases:['C2.1','C2.3'],evidenceRun,receiptSHA256,manifestSHA256};
  }
  if(delegated){
    appPort=await availablePort(preview?0:19147);
    safariPort=await availablePort();
  }
  root=mkdtempSync('/private/tmp/s47-');
  db=join(root,'db');
  restSock=join(root,'rest.sock');
  assert.equal(lstatSync(root).mode&0o777,0o700);
  authPort=await availablePort();
  if(!history){
    appPort??=await availablePort();
    assert.notEqual(authPort,appPort);
  }
  if(preview)assert.ok(safariPort!==appPort&&safariPort!==authPort,'PREVIEW_LISTENER_COLLISION');
  authBase='http://127.0.0.1:'+authPort;
  origin=history?undefined:(full?'https://localhost:':'http://127.0.0.1:')+appPort;
  const rollbackSource=bound(textSql,'\nCOMMIT;','\nROLLBACK;');
  const manifest={project,sourceHead,instance:sha(root),...(history?{workerOriginReceipt:'worker-binding.json'}:{origin}),authBase,pgTcp:false,privateRestUnix:true,
    postgresSocketPort:dbPort,limits,
    ...(publication?{publicationInputs:publicationInventory,publicationLimits,
      rehearsalSHA256:sha(readFileSync(join(stageDir,'rehearsal.json'))),
      publicationDriverSha256:sha(readFileSync(new URL('../s411/run-publication.mjs',import.meta.url)))}:{}),
    ...(remainingHistory?{remainingPlan:historyPlan,reserves:historyReserves,rehearsalSHA256:sha(readFileSync(join(stageDir,'rehearsal.json')))}:{}),
    ...(delegated?{delegated:{port:appPort,safariPort,operationWindowSeconds:1200,authorityLifetimeSeconds:1800,
      minimumRemainingAtOpenSeconds:1500,chromeChannel:'chrome',harnessSHA256:sha(readFileSync(new URL('./delegated.mjs',import.meta.url)))}}:{}),
    ...(preview?{previewBinding:JSON.parse(read(join(stageDir,'binding.json'))),
      roles:{postgrest:primary.api,request:'authenticated',goTrue:primary.auth,independentObserver:'supabase_admin'},
      previewHarnessSHA256:sha(readFileSync(new URL('../s48/acceptance.mjs',import.meta.url))),
      productionBaseline:{deployment:'5ae7cc55-9866-4cbc-9c9f-29a34f7372a4',
        version:'c5e3a7a9-4b39-4835-b9bb-1653db2cda08',percent:100},
      budgetByGroup:{closedAndEditorSetup:92,fullSuccessfulLoads:108,staleAndChanged:53,partialAndAuthorization:55,reconciliationAndClose:24,spare:28}}:{}),
    ...(full?{baseline,executionOrder:[...Object.keys(migrations),textSqlPath,...textCandidates.map(c=>c.path),...(history?historySql:[])],
      budgetAllocation:{workerAndNativeBusiness:limits.textHTTP-(history?150:delegated?delegatedHttpReserve:8),reconciliationHttpReserve:history?150:delegated?delegatedHttpReserve:8,
        savesIncludingWorkerAndNative:limits.allSaveEntrances,lookups:limits.lookups,
        ...(remainingHistory?{protectedHttpPlan:500,lookupReserve:historyReserves.lookups,sqlReserve:historyReserves.sqlObservation}:
          history?{closedLookupProbes:3,businessLookupProbes:3,reservedLookupProbes:2,plannedProtectedHttp:500,contingencyHttp:150}:{}),
        sqlCasesAndObservations:limits.sqlObservation-2,independentCloseReserve:2,
        maximumOwnerSites:2,cloudUSD:0},
      fullTextHarnessSHA256:sha(readFileSync(new URL('./full-text.mjs',import.meta.url))),
      ...(followUp?{targetedHarnessSHA256:sha(readFileSync(new URL('./targeted.mjs',import.meta.url))),
        ...(priorC2?{reusedEvidence:priorC2}:{}),
        roles:{postgrest:'ecv_s3_internal_api_login',request:'authenticated',authBootstrap:'supabase_auth_admin'},
        productionBaseline:{deployment:'9af7cb4e-3e42-4a7a-bbf3-c6e2f4fafadd',
          version:'08768067-69e7-4e7c-8813-12cf7b8ccc0e',percent:100}}:{}),
      candidateSql:textCandidates.map(({path,sha256})=>({path,sha256}))}:{}),
    authSource:'https://github.com/supabase/auth/releases/tag/v2.198.0',
    versions:{postgres:'17.12',postgrest:'16.6',goTrue:'2.198.0',node:process.versions.node,
      workerd:JSON.parse(read('node_modules/miniflare/package.json')).version},
    binaries:{postgres:sha(readFileSync(join(pgBin,'postgres'))),postgrest:sha(readFileSync(restBin)),auth:sha(readFileSync(authBin))},
    source:{migrations:beforeMigrations,m7Adapted:m7.newSha256,text:textDigest,rollback:sha(rollbackSource),localIssuerBridge:sha(bridge),
      workerArtifact:sha(readFileSync('dist/server/index.js')),...(history?{completeBuild:previewBuildSHA(),historyHarness:sha(readFileSync(new URL('../s410/history-acceptance.mjs',import.meta.url))),historySql:Object.fromEntries(historySql.map(path=>[path,sha(readFileSync(path))]))}:{}),harness:sha(readFileSync(fileURLToPath(import.meta.url)))}};
  assert.equal(manifest.versions.node,'24.22.1');
  const rawManifest=JSON.stringify(manifest,null,2)+'\n';
  writeFileSync(join(stageDir,'manifest.json'),rawManifest,{mode:0o600,flag:'wx'});
  witness.manifestSHA256=sha(rawManifest);
  phase('postgres-and-auth');
  pg('initdb',['-D',db,'-U','supabase_admin','--auth-local=trust','--auth-host=reject','--no-locale','--encoding=UTF8']);
  pg('pg_ctl',['-D',db,'-l',join(root,'pg.log'),'-o',
    '-c listen_addresses= -k '+root+' -p '+dbPort+' -c unix_socket_permissions=0700 -c s47.fixture='+project+
      (history?' -c ecv.s410_target=s410-local-candidate':'')+(publication?' -c ecv.s411_target=s411-local-candidate':'')+(ai?' -c ecv.ai_target=s412-ai-local-candidate':''),'-w','start']);
  started=true;
  const pin=obs(`SELECT json_build_object('scope',current_setting('s47.fixture'),
    'fingerprint',encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||
      (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'),
    'tcpOff',current_setting('listen_addresses')='' AND inet_server_addr() IS NULL,
    'pinnedSocket',current_setting('unix_socket_directories')=${literal(root)},
    'bootstrap',EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper));`);
  assert.ok(pin.scope===project && pin.tcpOff && pin.pinnedSocket && pin.bootstrap);
  fingerprint=pin.fingerprint;
  mark('unix-only target fingerprint', {fingerprint});
  sql(`
    CREATE ROLE postgres LOGIN INHERIT CREATEROLE NOSUPERUSER BYPASSRLS;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE authenticator NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE ROLE supabase_auth_admin LOGIN CREATEROLE NOINHERIT NOBYPASSRLS;
    GRANT authenticated TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE GRANTED BY supabase_admin;
    GRANT CREATE ON DATABASE postgres TO postgres,supabase_auth_admin;
    ALTER SCHEMA public OWNER TO postgres;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    GRANT USAGE ON SCHEMA extensions TO postgres WITH GRANT OPTION;
    CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
    ALTER ROLE supabase_auth_admin SET search_path=auth;
  `);
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const key={...pair.privateKey.export({format:'jwk'}),kid:'s47-intro-es256',alg:'ES256',use:'sig',key_ops:['sign']};
  const dsn=p=>`postgresql://${p}@localhost:${dbPort}/${database}?host=${encodeURIComponent(root)}&sslmode=disable`;
  const authEnv={GOTRUE_JWT_SECRET:randomBytes(32).toString('hex'),GOTRUE_JWT_KEYS:JSON.stringify([key]),
    ...(delegated||history?{GOTRUE_SESSIONS_TIMEBOX:'30m'}:{}),
    GOTRUE_JWT_ISSUER:issuer,GOTRUE_JWT_EXP:delegated||history?'1800':'900',GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',
    GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_DB_DRIVER:'postgres',DB_NAMESPACE:'auth',DATABASE_URL:dsn(primary.auth),
    API_EXTERNAL_URL:authBase,GOTRUE_API_HOST:'127.0.0.1',PORT:String(authPort),GOTRUE_SITE_URL:origin??'https://localhost',
    GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',
    GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1'};
  execute(authBin,['migrate'],{cwd:build,env:{...env,...authEnv}});
  const bootAuth=async()=>{
  authChild=start(authBin,['serve'],authEnv);
  for(let i=0;i<50&&!jwks;i++){
    assert.equal(authChild.exitCode,null);
    try {const r=await authWire('/.well-known/jwks.json');if(r.ok)jwks=await r.json();} catch { /* The listener may still be starting. */ }
    if(!jwks)await wait(70);
  }
  const pub=pair.publicKey.export({format:'jwk'});
  assert.equal(jwks?.keys?.length,1);
  assert.ok(['kty','crv','x','y'].every(k=>jwks.keys[0][k]===pub[k]));
  assert.equal((await (await authWire('/health')).json()).version,'v2.198.0');
  mark('native GoTrue and run-bound ES256 JWKS',{jwksSHA256:sha(JSON.stringify(jwks))});
  };
  if(!history)await bootAuth();
  sql(`SET ROLE supabase_auth_admin;
    GRANT USAGE ON SCHEMA auth TO postgres;
    GRANT SELECT(id,email_confirmed_at,banned_until,is_anonymous), REFERENCES(id) ON auth.users TO postgres;
    GRANT SELECT(id,user_id,not_after) ON auth.sessions TO postgres;
    RESET ROLE;`);
  phase('M1–M7-closed-install');
  for(const [file,source] of Object.entries(migrations)){
    sql(file===m7.file?bound(source,m7.before,m7.after):source,'postgres');
    if(file==='20261107180504_s3_security_foundation.sql') sql('GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;');
    if(file==='20261109104800_s3_business_grants.sql') sql('GRANT SELECT ON site_private.business_runtime TO postgres;');
    witness.lastMigration=file;
    report();
  }
  authority=true;
  sql(bridge);
  if(history){
    database='template1';
    sql('ALTER DATABASE postgres RENAME TO ecv_s49_r02;');
    database='ecv_s49_r02';
    authEnv.DATABASE_URL=dsn(primary.auth);
    await bootAuth();
  }
  const before=obs(`SELECT json_build_object(
    'hold',NOT enabled AND NOT proof_verifier_ready,'fixture',project_ref,'issuer',auth_issuer,
    'publicOrHostedConnections',(SELECT count(*) FROM pg_stat_activity WHERE client_addr IS NOT NULL),
    'privateRolesInitiallyInactive',(SELECT count(*) FROM pg_roles WHERE rolname IN ('${primary.api}','${primary.reg}') AND NOT rolcanlogin))
    FROM site_private.business_runtime;`);
  assert.deepEqual(before,{hold:true,fixture:project,issuer,publicOrHostedConnections:0,privateRolesInitiallyInactive:2});
  mark('M1–M7 closed with exact local project and issuer');

  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  for(const name of ['a','b']){
    const input=encode({alg:'ES256',kid:key.kid,typ:'JWT'})+'.'+encode({role:'service_role',exp:Math.floor(Date.now()/1000)+30});
    const adminJWT=input+'.'+sign('sha256',Buffer.from(input),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
    const email=project+'-'+name+'@example.invalid', password=randomBytes(24).toString('base64url');
    const response=await authWire('/admin/users',{method:'POST',token:adminJWT,body:{email,password,email_confirm:true}});
    assert.equal(response.status,200);
    const u=await response.json();assert.ok(uuid(u.id) && u.email===email);
    users.push({email,password,uid:u.id,name});
  }
  const [a,b]=users;
  if(publication)publicationRpcs=bindNativePublicationRpc();
  const workerOptions={port:appPort,...(full&&!history?{https:true}:{}),bindings:{USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:credential,USERS_APP_ORIGIN:origin,
    USERS_INTRODUCTION_MODE:'synthetic',...(ai?{USERS_AI_MODE:'mock'}:{}),...(history&&!ai?{USERS_HISTORY_MODE:'synthetic'}:{}),...(full?{USERS_RESUME_TEXT_MODE:'synthetic'}:{}),
    ...(publication?{USERS_PUBLICATION_MODE:'candidate',USERS_PUBLICATION_HISTORY_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'candidate'}:{})},
    serviceBindings:{USERS_INTRODUCTION_RPC:rpcProxy,...(full?{USERS_RESUME_TEXT_RPC:rpcProxy}:{}),
      ...(history&&!ai?{USERS_HISTORY_RPC:rpcProxy}:{}),
      ...(ai?{USERS_AI_ADMISSION:request=>aiScope.fromWorker(request,{stage:()=>witness.stage,dbRequest,trustedTokens,report})}:{}),
      ...(publication?{USERS_PUBLICATION_RPC:publicationRpcs.owner,USERS_PUBLICATION_PUBLIC_RPC:publicationRpcs.publicSnapshot}:{})},outboundService:authProxy};
  if(history){
    historyWorker=await openS49UsersWorker({root,auth:{publishableKey:credential},
      ...(ai?{responseAudit:aiScope.audit,completeResponses:true}:{}),
      budget:{http(){if(!publication&&!ai)take('textHTTP',...(remainingHistory?['browserHTTP']:[]));}},recordHttp(entry){
        (witness.browserHttp??=[]).push({...entry,browser:witness.currentBrowser});
      },recordDispatched(){},makeRuntime(options){
        mf=runtime({...workerOptions,...(ai?{handleStructuredLogs:aiScope.onRuntimeLog}:{}),port:0,https:false,bindings:{...workerOptions.bindings,USERS_APP_ORIGIN:options.bindings.USERS_APP_ORIGIN}});
        return {ready:mf.ready,dispose:()=>mf.dispose(),dispatchFetch(target,init){
          if(publication)return publicationWorkerFetch(target,init);
          if(ai)return aiScope.dispatch(target,init,{origin:options.bindings.USERS_APP_ORIGIN,mf,witness,report});
          const path=new URL(target).pathname;
          if(remainingHistory&&!/^\/(?:api\/|dashboard(?:\/|$))/.test(path)) take('browserStaticHTTP');
          assert.ok(['GET','HEAD'].includes(init.method)||(init.method==='POST'&&path==='/api/account/logout'),
            'HISTORY_BROWSER_METHOD_OUT_OF_SCOPE');
          return mf.dispatchFetch(target,init);
        }};
      }});
    origin=historyWorker.origin;
    writeFileSync(join(stageDir,'worker-binding.json'),JSON.stringify({origin,manifestSHA256:sha(rawManifest),
      nativePort:authPort,dbSocketFingerprint:fingerprint??pin.fingerprint},null,2)+'\n',{mode:0o600,flag:'wx'});
    appPort=historyWorker.port;
  }else mf=runtime(workerOptions);
  await mf.ready;
  function bindNativeLogin(actor){
    const captured=loginReplies.get(actor.email);
    assert.equal(captured.user.id,actor.uid);
    actor.token=captured.access_token;
    trustedTokens.add(actor.token);
    const claims=authenticate(actor.token);
    assert.ok(claims.sub===actor.uid && uuid(claims.session_id) && claims.amr.some(x=>x.method==='password'));
    actor.sid=claims.session_id;
    actor.scope=sha(JSON.stringify(['workspace-draft',actor.uid,actor.sid]));
    if(delegated||history){
      assert.equal(claims.exp-claims.iat,1800);
      actor.jwtExpires=claims.exp;
      // Pin the native deadline used by the SQL eligibility contract. GoTrue's
      // configured time-box is retained and this can only narrow the deadline.
      sql(`UPDATE auth.sessions SET not_after=least(coalesce(not_after,created_at+interval '30 minutes'),created_at+interval '30 minutes')
        WHERE id='${actor.sid}' AND user_id='${actor.uid}';`);
    }
  }
  const browserBudget=(planned=1)=>ensureBudget({textHTTP:delegatedHttpReserve+planned},'DELEGATED_BROWSER');
  if(delegated){
    sessionBrowser=await openDelegatedBrowser({origin,stageDir,take,witness,checkBudget:browserBudget});
    await sessionBrowser.signIn(b);
    bindNativeLogin(b);
    if(preview)bobCookies=await sessionBrowser.context.cookies(origin);
    await sessionBrowser.context.clearCookies();
    await sessionBrowser.signIn(a);
    bindNativeLogin(a);
    if(preview)a.cookie=(await sessionBrowser.context.cookies(origin)).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'))
      .map(({name,value})=>name+'='+value).join('; ');
    safariChild=start('/usr/bin/safaridriver',['-p',String(safariPort)],{});
    const driver='http://127.0.0.1:'+safariPort;
    for(let attempt=0;attempt<30;attempt++){
      assert.equal(safariChild.exitCode,null);
      try {await fetch(driver+'/status',{signal:AbortSignal.timeout(500)});break;} catch {
        if(attempt===29)throw Error('SAFARI_LISTENER_UNAVAILABLE');
        await wait(75);
      }
    }
  } else for(const actor of users) {
    if(history)take('textHTTP');
    const r=await mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
      headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:actor.email,password:actor.password})});
    assert.equal(r.status,200,(await r.clone().json()).code);
    if(history)actor.cookies=r.headers.getSetCookie().filter(line=>line.startsWith('__Host-ecv-users-session')).map(line=>{
      const entry=line.split(';',1)[0];const eq=entry.indexOf('=');return {name:entry.slice(0,eq),value:entry.slice(eq+1),
        domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
    });
    actor.cookie=r.headers.getSetCookie().map(line=>line.split(';',1)[0]).join('; ');
    assert.ok(actor.cookie.startsWith('__Host-ecv-users-session'));
    bindNativeLogin(actor);
  }
  loginReplies.clear();
  const nativeSessions=obs(`SELECT json_build_object('accounts',(SELECT count(*) FROM auth.users),
    'sessions',(SELECT count(*) FROM auth.sessions),
    'bound',(SELECT count(*) FROM auth.sessions WHERE (user_id,id) IN (('${a.uid}','${a.sid}'),('${b.uid}','${b.sid}'))),
    'refresh',(SELECT count(*) FROM auth.refresh_tokens WHERE NOT revoked AND session_id IN ('${a.sid}','${b.sid}')));`);
  assert.deepEqual(nativeSessions,{accounts:2,sessions:2,bound:2,refresh:2});
  mark('two real Worker password logins and UID/SID/refresh readback',nativeSessions);

  phase('M3-original-transaction');
  const now=Math.floor(Date.now()/1000);
  const signingUntil=now+(delegated||history?1800:600), verifyingUntil=now+(delegated||history?1860:720);
  take('generations');
  sql(`BEGIN;
    INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
      VALUES('${gen}',to_timestamp(${now-10}),to_timestamp(${signingUntil}),to_timestamp(${verifyingUntil}));
    INSERT INTO site_private.user_security_state(auth_user_id,business_enabled,security_hold,hold_reason)
      VALUES('${a.uid}',true,false,'none'),('${b.uid}',true,false,'none');
    ALTER ROLE ${primary.api} LOGIN; ALTER ROLE ${primary.reg} LOGIN;
    COMMIT;`);
  restEnv={PGRST_DB_URI:dsn(primary.api),PGRST_DB_SCHEMAS:'site_api',PGRST_DB_CONFIG:'false',
    PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'2',PGRST_OPENAPI_MODE:'disabled',PGRST_JWT_AUD:'authenticated',
    PGRST_JWT_SECRET:JSON.stringify(jwks),PGRST_SERVER_UNIX_SOCKET:restSock,PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'crit',PGRST_DB_TX_END:'commit-allow-override'};
  await startRest();
  gate(true);
  const macKey=await crypto.subtle.importKey('raw',randomBytes(32),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signing={project,id:gen,notBefore:now-10,signUntil:signingUntil,verifyUntil:verifyingUntil,revoked:false,macKey};
  const identity=createIdentityAdapter({issuer,auth:{
    getClaims:async token=>({data:{claims:authenticate(token)}}),
    getUser:async token=>{const r=await authWire('/user',{token});assert.equal(r.status,200);return {data:{user:await r.json()}};}
  }});
  const binding=createBusinessBinding({project,authIssuer:issuer,privateOrigin,registrarHost:'db.s47.example.invalid',testOnly:true});
  async function grant(actor) {
    const handle=await identity.verifyAccount(actor.token);
    assert.deepEqual(accountContext(handle),{uid:actor.uid,session_id:actor.sid});
    const issued=Math.floor(Date.now()/1000);
    const proof={version:1,project,action:'issue',purpose:'business',uid:actor.uid,session_id:actor.sid,epoch:0,
      proof_id:randomUUID(),issued_at:issued,expires_at:issued+50,payload_digest:'',key_id:gen,event:'password-login'};
    proof.payload_digest=await sha256(grantBytes(proof));
    const signature=hex(await crypto.subtle.sign('HMAC',macKey,proofBytes(proof)));
    const checked=await verifySecurityEnvelope('issue',handle,{proof,signature},{binding,identity,enabled:true,
      lookupKey:async id=>id===gen?signing:null});
    assert.equal(sql(`SELECT site_private.register_business_ticket(${json(checked)});`,primary.reg),'t');
    const r=await rest('apply_business_grant',{envelope:{proof:checked}},actor.token,{setup:true});
    assert.equal(r.status,200,r.value.code);
    assert.ok(r.value.status==='active' && uuid(r.value.grant_id));
    actor.grant=r.value.grant_id;
  }
  for(const actor of users)await grant(actor);
  for(const actor of users){
    const r=await rest('create_site',{input:{schema_version:1,request_id:randomUUID(),
      slug:publication?(actor===a?'alice':'bob'):'s47-intro-'+actor.name,default_locale:'en'}},actor.token,{setup:true});
    assert.equal(r.status,200,r.value.code);
    assert.ok(uuid(r.value.site_id) && r.value.persisted);
    actor.site=r.value.site_id;
  }
  gate(false);
  const legacy=obs(legacyCheck);
  assert.ok(legacy.closed && legacy.sites===2 && legacy.ownerMirrors===2 && legacy.revisions.length===2 &&
    legacy.revisions.every(e=>e[1]===0));
  mark('original M3 produced two revision-zero sites and Owner mirrors');

  phase('S3.6-01-rollback-and-install');
  sql(rollbackSource,'postgres');
  assert.deepEqual(obs(legacyCheck),legacy);
  assert.equal(obs("SELECT to_json(to_regclass('site_private.text_publication_runtime') IS NULL AND to_regrole('ecv_s36_public_reader') IS NULL);"),true);
  mark('independent readback verified rolled-back S3.6 01');
  sql(textSql,'postgres');
  if(publication){
    const outbox=publicationInventory.sql.find(entry=>entry.path.endsWith('/02-text-outbox.sql'));
    assert.ok(outbox&&sha(readFileSync(outbox.path))===outbox.sha256);
    sql(read(outbox.path),outbox.role);
  }
  assert.deepEqual(obs(legacyCheck),legacy);
  assert.equal(obs(`SELECT to_json(NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled
    AND NOT EXISTS(SELECT FROM site_private.text_digest_mappings)) FROM site_private.text_publication_runtime;`),true);
  mark('closed S3.6 01 preserved legacy bytes, digest and Owner mirror');
  sql(`REVOKE EXECUTE ON FUNCTION ${publishFunctions.join(',')} FROM authenticated;
       REVOKE EXECUTE ON FUNCTION public.read_public_text(text,text) FROM anon;`);
  changedAcl=true;
  if(full){
    phase('S4.7-candidates-closed-install');
    for(const candidate of textCandidates){
      sql(candidate.source,'postgres');
      mark('closed candidate installed',{path:candidate.path,sha256:candidate.sha256});
    }
    const catalog=obs(`SELECT json_build_object(
      'tables',(SELECT count(*) FROM pg_class WHERE oid IN (
        'site_private.resume_text_runtime'::regclass,'site_private.resume_text_revisions'::regclass,
        'site_private.resume_text_receipts'::regclass,'site_private.resume_text_record_ids'::regclass) AND relrowsecurity AND relforcerowsecurity),
      'functions',(SELECT count(*) FROM pg_proc WHERE oid IN (${s47Functions.map(f=>literal(f)+'::regprocedure').join(',')})
       AND prosecdef AND pg_get_userbyid(proowner)='ecv_s3_command_writer'
       AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE')
       AND NOT has_function_privilege('authenticator',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE')),
      'physicalGate',(SELECT NOT enabled FROM site_private.resume_text_runtime WHERE singleton)
        AND EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass
          AND conname='resume_text_runtime_enabled_check' AND convalidated));`);
    assert.deepEqual(catalog,{tables:4,functions:4,physicalGate:true});
    mark('S4.7 catalog verified closed',catalog);
    sql(`GRANT EXECUTE ON FUNCTION ${s47Functions.join(',')} TO authenticated;`);
    s47AclOpened=true;
  }
  if(history){
    phase('S4.10-closed-install');
    for(const path of historySql)sql(read(path));
    historyInstalled=true;
    const closedHistory=obs(`SELECT json_build_object('tableRls',(SELECT bool_and(relrowsecurity AND relforcerowsecurity)
      FROM pg_class WHERE oid IN ('site_private.s410_history_runtime'::regclass,'site_private.s410_history_grants'::regclass)),
      'definer',p.prosecdef,'owner',pg_get_userbyid(p.proowner),
      'callable',(SELECT bool_or(has_function_privilege(role,p.oid,'EXECUTE'))
        FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role),
      'closed',(SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime))
      FROM pg_proc p WHERE p.oid='${historyRpc}'::regprocedure;`);
    assert.deepEqual(closedHistory,{tableRls:true,definer:true,owner:'ecv_s3_command_writer',callable:false,closed:true});
    mark('S4.10 closed RLS, definer and EXECUTE catalog',closedHistory);
    if(!ai)sql(`GRANT EXECUTE ON FUNCTION ${historyRpc} TO authenticated;`);
  }
  if(ai){
    phase('S4.12-closed-install');
    aiScope.install({sql,obs,mark});
  }
  if(publication){
    phase('S4.11-closed-install');
    historyRestAgent?.destroy();
    await stop(restChild);
    await stop(authChild);
    assert.equal(database,publicationTargets.dependencies);
    database='template1';
    sql(`ALTER DATABASE ${publicationTargets.dependencies} RENAME TO ${publicationTargets.publication};`);
    database=publicationTargets.publication;
    publicationInstalled=true;
    installBoundPublicationSql(publicationInventory,sql);
    mark('S4.11 closed catalog and isolated execution roles',observeClosedPublication(obs));
    makePublicationRpcsCallable(sql);
    authEnv.DATABASE_URL=dsn(primary.auth);
    restEnv.PGRST_DB_URI=dsn(primary.api);
    jwks=undefined;
    await bootAuth();
    await startAnonymousRest(dsn);
    publicIngress=await openPublicationIngress({root,
      dispatch:(url,init)=>mf.dispatchFetch(url,init),take:()=>chargePublication({http:1,publicRead:1}),
      record:entry=>{(witness.publicHttp??=[]).push(entry);report();}});
    const closed=await publicIngress.read('alice.sites.example.test');
    assert.equal(closed.status,404);
    assert.deepEqual(witness.upstream.at(-1),{phase:witness.stage,view:'public',hostname:'alice.sites.example.test',status:404,code:'PT404'});
    mark('real anonymous HTTPS reached the loaded and closed public RPC');
  }
  assert.equal(obs(`SELECT to_json(NOT has_function_privilege('authenticated','${publishFunctions[0]}','EXECUTE')
    AND NOT has_function_privilege('authenticated','${publishFunctions[1]}','EXECUTE')
    AND NOT has_function_privilege('anon','public.read_public_text(text,text)','EXECUTE')
    AND EXISTS(SELECT FROM pg_trigger WHERE tgrelid='site_data.site_members'::regclass AND tgname='members_integrity' AND tgenabled='O')); `),true);
  const readiness = {target:a.site,operation:'save_text_draft',
    input:{schema_version:1,request_id:randomUUID(),expected_draft_revision:0,payload:{schema_version:1,entries:[]}}};
  readiness.canonical_request=JSON.stringify({operation:readiness.operation,...readiness.input});
  let staleCache=false;
  if(!history){
    const previous=await rest('read_text_publication_operation',readiness,a.token);
    staleCache=previous.status===404&&previous.value.code==='PGRST202';
    assert.ok(staleCache || previous.status===403 || previous.status===503);
  }
  historyRestAgent?.destroy();
  await stop(restChild);
  await startRest();
  if(history&&!ai){
    const closed=await rest('s410_read_history',{view_key:'activity',args:{}},a.token);
    assert.deepEqual([closed.status,closed.value.code],[503,'PT503']);
    mark('refreshed PostgREST reaches closed S4.10 gate',{status:closed.status,code:closed.value.code});
  }
  if(publication){
    chargePublication({http:1});
    const closed=await dbRequest('s411_owner_publication',{target:a.site,view_key:'status',command:null},a.token);
    assert.ok((closed.status===403&&closed.value.code==='42501')||(closed.status===503&&closed.value.code==='PT503'),
      'S411_OWNER_SCHEMA_CACHE_NOT_READY');
    mark('refreshed PostgREST reaches the closed publication RPC',{status:closed.status,code:closed.value.code});
  }
  const r=await rest('read_text_publication_operation',readiness,a.token);
  assert.ok((r.status===403&&r.value.code==='42501')||(r.status===503&&r.value.code==='PT503'),'loaded RPC must reach closed database gate');
  const apiReady=obs(`SELECT json_build_object('execute',bool_and(has_function_privilege('authenticated',p.oid,'EXECUTE')),
    'count',count(*),'rlsGate',(SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime))
    FROM pg_proc p WHERE p.oid IN ('${saveFunctions[0]}'::regprocedure,'${saveFunctions[1]}'::regprocedure);`);
  assert.deepEqual(apiReady,{execute:true,count:2,rlsGate:true});
  mark('closed PostgREST schema-cache readiness',{staleCacheReproduced:staleCache,refreshedStatus:r.status,code:r.value.code});
  if(full){
    for(const [name,args] of Object.entries({
      read_resume_text:{target:a.site,section_key:'profile'},
      read_resume_text_operation:{target:a.site,section_key:'profile',operation_id:randomUUID(),request_digest:'0'.repeat(64),basis:0},
      read_introduction_receipt:{target:a.site,operation_id:randomUUID(),request_digest:'0'.repeat(64),basis:0},
    })){
      const probe=await rest(name,args,a.token);
      assert.ok((probe.status===403&&probe.value.code==='42501')||(probe.status===503&&probe.value.code==='PT503'));
    }
    mark('S4.7 read RPC schema cache and closed execution verified');
    sql(`BEGIN;
      ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT resume_text_runtime_enabled_check;
      UPDATE site_private.resume_text_runtime SET enabled=true;
      COMMIT;`);
    s47GateOpen=true;
  }
  if(delegated||history){
    const qualification=obs(`SELECT coalesce(json_agg(json_build_object(
      'sessionSeconds',floor(extract(epoch FROM s.not_after-clock_timestamp())),
      'sessionLifetimeSeconds',floor(extract(epoch FROM s.not_after-s.created_at)),
      'grantSeconds',floor(extract(epoch FROM g.expires_at-clock_timestamp())),
      'grantLifetimeSeconds',floor(extract(epoch FROM g.expires_at-g.issued_at)))),'[]')
      FROM auth.sessions s JOIN site_private.business_session_grants g ON (g.auth_session_id,g.auth_user_id)=(s.id,s.user_id)
      WHERE s.id IN ('${a.sid}','${b.sid}') AND g.revoked_at IS NULL;`);
    const nowSeconds=Math.floor(Date.now()/1000);
    const jwtSeconds=[a,b].map(actor=>actor.jwtExpires-nowSeconds);
    assert.equal(qualification.length,2);
    assert.ok(qualification.every(row=>row.sessionSeconds>=1500 && row.sessionLifetimeSeconds===1800 &&
      row.grantSeconds>=1500 && row.grantLifetimeSeconds===1800) && jwtSeconds.every(seconds=>seconds>=1500));
    mark('delegated closed preflight with at least 25 minutes of native qualification',{qualification,jwtSeconds});
  }
  if(preview){
    assert.ok(a.cookie.startsWith('__Host-ecv-users-session'));
    take('textHTTP');
    const response=await mf.dispatchFetch(origin+savedPreviewPath,{method:'HEAD',
      headers:{Cookie:a.cookie,'X-Workspace-Draft-Scope':a.scope}});
    mark('Private preview reached loaded native RPC while business remained closed',
      verifyClosedPreview(response,witness.upstream.at(-1)));
  }
  if(ai)await aiScope.closedProbe({a,dbRequest,stage:()=>witness.stage,mark});
  gate(true,true);
  if(ai){aiScope.meter.open();aiScope.enable({sql,actors:users,stage:()=>witness.stage});}
  if(publication){
    bindPublicationOwners({sql,actors:users,charge:chargePublication});
    publicationOpenedAt=performance.now();
  }
  if(delegated||history){
    witness.operationWindow={openedAt:new Date().toISOString(),seconds:1200};
    delegatedTimer=setTimeout(()=>{
      stopRequested=true;
      writesFrozen=true;
      try {if(ai)aiScope.emergency(sql);gate(false,true);} catch {witness.deadlineGateError='CLOSE_RETRIED_IN_FINALLY';report();}
      void sessionBrowser?.close().catch(()=>{});
      void stop(safariChild).catch(()=>{});
    },1200_000);
  }

  if(publication){
    await runPublication({a,b,origin,root,stageDir,witness,phase,mark,report,sql,obs,checkDenial,publicIngress,holdPublicationSite,publicationRollback,
      transport:publicationRpcs,workerFetch:publicationWorkerFetch,charge:chargePublication,availablePort,start,stop,
      bindHistoricalFiles:(owner,projectId)=>publicationFileFixtures(sql,owner,projectId).length,
      freeze:()=>{writesFrozen=true;},
      gate:val=>sql(`UPDATE site_private.s411_publication_runtime SET enabled=${val===true};`)});
  }else if(ai){
    const adoptSession=async owner=>{
      const actor={...owner};
      bindNativeLogin(actor);
      loginReplies.delete(owner.email);
      await grant(actor);
      aiScope.addGrant(sql,actor,witness.stage);
      return actor;
    };
    await aiTools.runJointAcceptance({a,b,origin,root,stageDir,mf,sql,obs,rest,dbRequest,
      checkDenial,witness,phase,mark,report,scope:aiScope,adoptSession,availablePort,start,stop,targeted:aiTargeted});
  }else if(history){
    await runHistory({a,b,origin,mf,sql,obs,rest,take,mark,phase,witness,stageDir,availablePort,stop,start,remaining:remainingHistory,
      checkDenial,freeze:()=>{writesFrozen=true;}});
  }else if(full){
    async function adoptBrowserSession(owner){
      const captured=loginReplies.get(owner.email);
      assert.ok(captured && captured.user.id===owner.uid);
      const claims=authenticate(captured.access_token);
      assert.ok(claims.sub===owner.uid&&uuid(claims.session_id)&&claims.session_id!==owner.sid);
      const actor={...owner};
      bindNativeLogin(actor);
      loginReplies.delete(owner.email);
      await grant(actor);
      return actor;
    }
    const result=preview?await runPreviewAcceptance({a,b,origin,mf,browser:sessionBrowser,phase,mark,transportProbe,
      observe:delegatedReadback,verifyLogout:verifyDelegatedLogout,adoptBrowserSession,
      counts,checkBudget:browserBudget,take,sql,obs,rest,bobCookies,witness,
      runSafari:options=>nativePreviewSafari({driver:'http://127.0.0.1:'+safariPort,origin,browser:sessionBrowser,...options}),
    }):delegated?await runDelegated({a,b,origin,browser:sessionBrowser,phase,mark,adoptBrowserSession,
      observe:delegatedReadback,verifyLogout:verifyDelegatedLogout,
      runSafari:(owner,cookies)=>nativeSafari({driver:'http://127.0.0.1:'+safariPort,origin,browser:sessionBrowser,owner,cookies,take,checkBudget:browserBudget,mark}),
    }):await (followUp?runTargeted:runFullText)({a,b,origin,mf,obs,sql,rest,dispatch,mark,phase,take,counts,witness,adoptBrowserSession,checkDenial,deniedRoles,
      followUp,remainingOnly,ensureBudget,journal:note,freeze:()=>{writesFrozen=true;},lostKey:key=>{loseFor=key;},
      resumeAfterProof:()=>{assert.ok(writesFrozen && !stopRequested);writesFrozen=false;}});
    if(preview&&result.failed)failed=true;
    witness.gRead=result.gRead;
    witness.gSave=result.gSave;
  } else {
  phase('G-READ');
  assert.equal((await dispatch(a,{anonymous:true})).status,401);
  for(const actor of users){
    const got=await dispatch(actor);
    assert.equal(got.status,200,got.value.code);
    assert.ok(got.value.siteId===actor.site && got.value.revision===0 && uuid(got.value.record.id));
    assert.deepEqual(introductionText(got.value),{zh:'',en:''});
    actor.initial=got.value;
  }
  const cross=await rest('read_introduction',{target:b.site},a.token);
  assert.deepEqual({status:cross.status,code:cross.value.code},{status:403,code:'42501'});
  for(const role of deniedRoles)
    checkDenial('supabase_admin',`SET SESSION AUTHORIZATION ${role}; SELECT site_api.read_introduction('${a.site}');`);
  mark('real two-Owner reads, empty projections, cache closure, anonymous denial, native cross-site and SQL roles',{
    directRoles:deniedRoles,sqlstate:'42501',postgresConnectionRole:primary.api,requestRole:'authenticated'});
  witness.gRead='LOCAL_CORE_PASS';

  phase('G-SAVE');
  const make=(base,zh,en,id=randomUUID())=>prepareIntroduction(base,{zh,en},id);
  const journal=createAcceptanceSave({journal:note,
    allowed:()=>armed && counts.textHTTP<=44 && counts.lookups<limits.lookups && counts.sqlObservation<limits.sqlObservation-2,
    reconcile:attempt=>dispatch(a,{attempt,reconcile:true}), inspect:pending=>obs(receiptQuery(pending))});
  const subject={uid:a.uid,sid:a.sid};
  const save=attempt=>journal.run(subject,attempt,()=>dispatch(a,{attempt}),
    value=>value.status===200?parseSaveReceipt(value.value,attempt):undefined);
  const attempt=make(a.initial,'合成中文 引号“”','Synthetic English — bilingual');
  const first=await save(attempt);
  if(first.outcome!=='confirmed'){
    witness.gSave=first.outcome;
    throw Error('INITIAL_SAVE_NOT_CONFIRMED');
  }
  const saved=first.result;
  assert.equal(saved.revision,1);
  assert.deepEqual(introductionText(saved),attempt.submitted);
  const afterFirst=obs(stateCheck);
  assert.deepEqual(afterFirst,{sites:2,ownerMirrors:2,drafts:3,siteRevisionSum:1,sectionRevisionSum:1,operations:1,audits:1,maps:1,published:0,outbox:0});
  mark('atomic bilingual write with canonical native receipt and immutable history',afterFirst);

  const same=await dispatch(a,{attempt,reconcile:true});
  assert.deepEqual(same,first.response);
  const wrongDigest=make(a.initial,'不同命令','Different content',attempt.body.command.request_id);
  assert.deepEqual((await save(wrongDigest)).response,{status:409,value:{code:'REQUEST_CONFLICT'}});
  const wrongRecord={body:structuredClone(make(saved,'换记录','Wrong record').body)};
  wrongRecord.body.command.payload.entries[0].id=b.initial.record.id;
  wrongRecord.digest=(async()=>sha(textDraftArgs(a.site,wrongRecord.body.command).canonical_request))();
  assert.deepEqual((await save(wrongRecord)).response,{status:400,value:{code:'INVALID_INPUT'}});
  const stale=make(a.initial,'旧修订','Stale revision');
  const native=(candidate,options={})=>journal.run(subject,candidate,()=>rest('save_text_draft',
    textDraftArgs(a.site,candidate.body.command),a.token,options).then(r=>{
      if(r.status===409&&r.value.code==='PT409')return {...r,value:{code:'REQUEST_CONFLICT'}};
      return r;
    }),async r=>options.rollback&&r.status===200&&r.rolledBack?r.value:undefined);
  const rejected=await native(stale);
  assert.equal(rejected.outcome,'rejected');
  const rollback=make(saved,'应回滚','Must roll back');
  const rolledBack=await native(rollback,{rollback:true});
  assert.equal(rolledBack.outcome,'confirmed');
  assert.equal(rolledBack.result.draft_revision,2);
  assert.deepEqual(obs(stateCheck),afterFirst);
  assert.equal(obs(`SELECT to_json(NOT EXISTS(SELECT FROM site_private.operation_requests WHERE request_id='${rollback.body.command.request_id}')); `),true);
  mark('same-key receipt, digest mismatch, wrong record, native CAS and PostgreSQL rollback',
    {rollback:'commit-allow-override; tx=rollback',sameRevision:true,unchangedCounters:true});

  const clear=make(saved,'','');
  loseFor=clear.body.command.request_id;
  const recovered=await save(clear);
  assert.ok(witness.deliberatelyLostCommittedReply);
  assert.equal(recovered.outcome,'reconciled');
  const cleared=recovered.result;
  assert.equal(cleared.revision,2);
  assert.deepEqual(introductionText(cleared),{zh:'',en:''});
  assert.deepEqual(cleared.record.translations,{zh:'',en:''});
  assert.deepEqual(await dispatch(a),{status:200,value:cleared});
  const afterClear={...afterFirst,drafts:4,siteRevisionSum:2,sectionRevisionSum:2,operations:2,audits:2};
  assert.deepEqual(obs(stateCheck),afterClear);
  mark('deliberate response loss reconciled the original native commit, blank saved and reread',afterClear);
  witness.gSave='LOCAL_CORE_PASS';

  phase('revocation-and-expiry');
  sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
    WHERE id='${a.grant}' AND auth_user_id='${a.uid}' AND auth_session_id='${a.sid}' AND revoked_at IS NULL;
    UPDATE auth.sessions SET not_after=clock_timestamp()+interval '2 seconds'
    WHERE id='${b.sid}' AND user_id='${b.uid}';`);
  assert.equal((await dispatch(a)).status,403);
  await wait(2300);
  const deniedSave=actor=>dispatch(actor,{attempt:make(actor.initial,'拒绝','Denied')});
  const savesBefore=counts.nativeSaves;
  assert.equal((await deniedSave(a)).status,403);
  const expired=await dispatch(b);
  assert.ok([401,403].includes((await deniedSave(b)).status));
  assert.equal(counts.nativeSaves,savesBefore);
  assert.ok([401,403].includes(expired.status));
  const qualifiedClosed=obs(`SELECT json_build_object('grantRevoked',
   EXISTS(SELECT FROM site_private.business_session_grants WHERE id='${a.grant}' AND revoked_at IS NOT NULL),
   'sessionExpired',EXISTS(SELECT FROM auth.sessions WHERE id='${b.sid}' AND not_after<=clock_timestamp()),
   'grantStillLiveUntilCleanup',EXISTS(SELECT FROM site_private.business_session_grants WHERE id='${b.grant}' AND revoked_at IS NULL AND expires_at>clock_timestamp()));`);
  assert.deepEqual(qualifiedClosed,{grantRevoked:true,sessionExpired:true,grantStillLiveUntilCleanup:true});
  mark('grant revocation and elapsed native session deadline are independently rejected',{revoked:403,expired:expired.status});
  witness.gRead='LOCAL_PASS';witness.gSave='LOCAL_PASS';
  }
} catch(error) {
  failed=true;
  witness.failure={stage:witness.stage,name:error?.name,assertion:error?.code??null,
    sqlstate:(typeof error?.stderr==='string'?error.stderr.match(/ERROR:\s+([A-Z0-9]{5}):/)?.[1]:undefined)??null,
    diagnostic:typeof error?.stderr==='string' ? error.stderr.split('\n').find(s=>s.includes('ERROR:'))?.slice(0,350) :
     /^[A-Z_0-9]+$/.test(error?.message??'')?error.message:undefined,
    ...(error?.code==='ERR_ASSERTION' && typeof error.actual==='number' && typeof error.expected==='number'?
      {actual:error.actual,expected:error.expected}:{}),
    ...(delegated||history?{browserStep:error?.stack?.match(/(?:run-introduction|run-publication|publication-browser|outbox-flow|delegated|history-acceptance|native-acceptance|acceptance)\.mjs:\d+:\d+/)?.[0]}:{}),
    ...(history?{detail:error?.message?.slice(0,550),cause:error?.cause?.name}:{}),
    sourceLine:error?.stack?.match(/(?:run-introduction|full-text|targeted)\.mjs:(\d+):/)?.[1]};
  if(delegated&&sessionBrowser?.pending.size)await reconcileDelegated();
  if(publication){
    witness.publicationPending=publicationRpcs?.pending()??[];
    if(witness.publicationPending.length||error?.securityStop||
      (writesFrozen&&!witness.reconciliation?.some(entry=>entry.state==='confirmed')))witness.securityStop=true;
  }
  console.error('STOP',JSON.stringify(witness.failure));
} finally {
  clearTimeout(delegatedTimer);
  if(witness.operationWindow)witness.operationWindow.closedAt=new Date().toISOString();
  phase('cleanup');
  if(ai&&started){
    try{await aiScope.finishAudit({stageDir,mark,witness,credentials:[...trustedTokens],postgresLog:root?join(root,'pg.log'):undefined});}
    catch(error){failed=true;witness.aiAuditError=error.message;}
    try{aiScope.close({sql,obs,mark,witness});}
    catch(error){cleanupFailed=true;witness.aiCloseError=error.message;}
  }
  if(started) {
    if(publicationInstalled){
      try {closePublicationScope(sql);}
      catch {cleanupFailed=true;witness.closeError='PUBLICATION_SCOPE_CLOSE_FAILED';}
    }
    try {
      if(authority) {
        sql(`BEGIN; ${historyInstalled?'SELECT pg_advisory_xact_lock(3410,1);':''}
          SELECT pg_advisory_xact_lock(3303,5);
          ${historyInstalled?`
            UPDATE site_private.s410_history_runtime SET read_enabled=false,joint_qualification=false;
            UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
            REVOKE EXECUTE ON FUNCTION ${historyRpc} FROM authenticated;`:''}
          UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false;
          DO $close$ BEGIN IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass
            AND conname='business_runtime_proof_verifier_ready_check') THEN
            ALTER TABLE site_private.business_runtime ADD CONSTRAINT business_runtime_proof_verifier_ready_check CHECK(NOT proof_verifier_ready);
          END IF; END $close$;
          UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE revoked_at IS NULL;
          UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
          UPDATE site_private.user_security_state SET business_enabled=false,security_hold=true,hold_reason='administrative';
          REVOKE EXECUTE ON FUNCTION ${rpcFunctions.join(',')} FROM authenticated;
          REVOKE USAGE ON SCHEMA site_api FROM authenticated;
          ${changedAcl?`UPDATE site_private.text_publication_runtime SET write_enabled=false,public_read_enabled=false,outbox_enabled=false;
            REVOKE EXECUTE ON FUNCTION ${[...saveFunctions,...publishFunctions].join(',')} FROM authenticated;
            REVOKE EXECUTE ON FUNCTION public.read_public_text(text,text) FROM anon;`:''}
          ${full?`DO $s47$ BEGIN
            IF to_regclass('site_private.resume_text_runtime') IS NOT NULL THEN
              UPDATE site_private.resume_text_runtime SET enabled=false;
              IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass
                AND conname='resume_text_runtime_enabled_check') THEN
                ALTER TABLE site_private.resume_text_runtime ADD CONSTRAINT resume_text_runtime_enabled_check CHECK(NOT enabled);
              END IF;
            END IF;
          END $s47$;
          ${s47AclOpened?'REVOKE EXECUTE ON FUNCTION '+s47Functions.join(',')+' FROM authenticated;':''}`:''}
          ALTER ROLE ${primary.api} NOLOGIN PASSWORD NULL;
          ALTER ROLE ${primary.reg} NOLOGIN PASSWORD NULL;
          COMMIT;`);
      }
    } catch {cleanupFailed=true;witness.closeError='AUTHORITY_CLOSE_FAILED';}
    try {
      if(publicIngress)await publicIngress.close();
      await stop(anonRestChild);
      if(anonSock)assert.equal(await localSocketClosed({path:anonSock}),true);
    } catch {cleanupFailed=true;witness.closeError??='PUBLICATION_LISTENERS_CLOSE_FAILED';}
    try {
      if(historyWorker)assert.equal(await historyWorker.close(),true);
      else await mf?.dispose();
      historyRestAgent?.destroy();
      await stop(restChild);
      await stop(authChild);
      sql(`DO $cleanup$ BEGIN
        IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN DELETE FROM auth.refresh_tokens; END IF;
        IF to_regclass('auth.sessions') IS NOT NULL THEN DELETE FROM auth.sessions; END IF;
        IF EXISTS(SELECT FROM pg_roles WHERE rolname='${primary.auth}') THEN
          ALTER ROLE ${primary.auth} NOLOGIN NOCREATEROLE PASSWORD NULL;
          REVOKE CREATE ON DATABASE ${database} FROM ${primary.auth};
        END IF;
        IF EXISTS(SELECT FROM pg_roles WHERE rolname='postgres') THEN
          ALTER ROLE postgres NOLOGIN NOCREATEROLE PASSWORD NULL;
          REVOKE CREATE ON DATABASE ${database} FROM postgres;
        END IF;
      END $cleanup$;`);
      if(authority){
        const closed=obs(`SELECT json_build_object(
          'businessGateClosed',(SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime),
          'physicalLatch',EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass
            AND conname='business_runtime_proof_verifier_ready_check' AND convalidated),
          'activeGrants',(SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL),
          'activeGenerations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
          'sessions',(SELECT count(*) FROM auth.sessions),'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
          'otherConnections',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()),
          'openLoginRoles',(SELECT count(*) FROM pg_roles WHERE rolname IN ('${primary.api}','${primary.reg}','${primary.auth}','postgres') AND rolcanlogin),
          'privateRpcSchemaUsage',has_schema_privilege('authenticated','site_api','USAGE'),
          'rpcExecuteGrants',(SELECT count(*) FROM pg_proc WHERE pronamespace='site_api'::regnamespace AND has_function_privilege('authenticated',oid,'EXECUTE')),
          ${s47GateOpen?`'s47Closed',(SELECT NOT enabled FROM site_private.resume_text_runtime WHERE singleton)
            AND EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass
              AND conname='resume_text_runtime_enabled_check' AND convalidated),`:''}
          'testHookPresent',to_regprocedure('site_private.s47_test_abort_save()') IS NOT NULL,
          'textGatesClosed',${changedAcl?'(SELECT NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled FROM site_private.text_publication_runtime)':'NULL'});`);
        if(historyInstalled){
          const h=obs(`SELECT json_build_object('closed',(SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime),
            'grants',(SELECT count(*) FROM site_private.s410_history_grants WHERE revoked_at IS NULL),
            'storageAbsent',to_regclass('storage.objects') IS NULL,
            'fileGateClosed',(SELECT NOT enabled FROM site_private.s49_asset_runtime),
            'nativeRuns',(SELECT count(*) FROM site_private.s49_native_runs),
            'permits',(SELECT count(*) FROM site_private.s49_native_permits),
            'callable',(SELECT bool_or(has_function_privilege(role,'${historyRpc}','EXECUTE'))
              FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role));`);
          assert.deepEqual(h,{closed:true,grants:0,storageAbsent:true,fileGateClosed:true,nativeRuns:0,permits:0,callable:false});
          witness.historyClosed=h;
        }
        if(publication&&anonRestChild)witness.publicationClosed=observePublicationClose(obs);
        witness.closed=closed;report();
        assert.ok(closed.businessGateClosed && closed.physicalLatch && !closed.privateRpcSchemaUsage && !closed.testHookPresent &&
          ['activeGrants','activeGenerations','sessions','refreshTokens','otherConnections','openLoginRoles','rpcExecuteGrants'].every(k=>closed[k]===0) &&
          (!changedAcl||closed.textGatesClosed) && (!s47GateOpen||closed.s47Closed));
      }
    } catch(e){cleanupFailed=true;witness.closeError??='INDEPENDENT_CLOSE_WITNESS_FAILED';
      witness.closeDiagnostic=typeof e?.stderr==='string'?e.stderr.split('\n').find(s=>s.includes('ERROR:'))?.slice(0,240):undefined;}
    try {pg('pg_ctl',['-D',db,'-m','fast','-w','stop']); started=false;} catch {cleanupFailed=true;witness.pgStopError=true;}
  }
  try {if(!historyWorker)await mf?.dispose();await stop(restChild);await stop(authChild);await stop(anonRestChild);} catch {cleanupFailed=true;witness.childStopError=true;}
  if(history&&(!authChild||authChild.exitCode!==null||authChild.signalCode!==null))rmSync(build,{recursive:true,force:true});
  if(delegated){
    try {await sessionBrowser?.close();await stop(safariChild);}
    catch {cleanupFailed=true;witness.browserStopError=true;}
    if(sessionBrowser)writeScreenshotIndex(stageDir,sessionBrowser.index,preview?'S4.8 真实隔离验收截图':undefined);
    if(!safariChild||safariChild.exitCode!==null||safariChild.signalCode!==null)rmSync(build,{recursive:true,force:true});
  }
  if(root&&!started){
    const real=realpathSync(root);
    assert.ok(/^\/private\/tmp\/s47-[A-Za-z0-9]{6}$/.test(real) && lstatSync(real).uid===process.getuid());
    rmSync(root,{recursive:true,force:true});
  }
  const listening=spawnSync('/usr/sbin/lsof',['-nP','-iTCP','-sTCP:LISTEN'],{encoding:'utf8'}).stdout??'';
  const portStillBound=p=>p?new RegExp(':'+p+'\\s+[(]LISTEN[)]').test(listening):false;
  witness.cleanup={dbDirectoryRemoved:!root||!existsSync(root),postgresSocketRemoved:!root||!existsSync(join(root,'.s.PGSQL.'+dbPort)),
    postgrestSocketRemoved:!existsSync(restSock),authPortClosed:!portStillBound(authPort),workerPortClosed:!portStillBound(appPort),
    authExited:!authChild||authChild.exitCode!==null||authChild.signalCode!==null,
    ...(delegated?{chromeExited:!sessionBrowser||!sessionBrowser.browser.isConnected(),
      safariDriverExited:!safariChild||safariChild.exitCode!==null||safariChild.signalCode!==null,
      safariDriverPortClosed:!portStillBound(safariPort),temporaryBuildRemoved:!existsSync(build)}:{}),
    ...(history?{temporaryBuildRemoved:!existsSync(build)}:{}),
    ...(publication?{anonymousPostgrestExited:!anonRestChild||anonRestChild.exitCode!==null||anonRestChild.signalCode!==null,
      anonymousSocketRemoved:!anonSock||!existsSync(anonSock),publicPortClosed:!portStillBound(publicIngress?.port)}:{}),
    postgrestExited:!restChild||restChild.exitCode!==null||restChild.signalCode!==null,dockerCommands:0,hostedRequests:0};
  cleanupFailed ||= Object.values(witness.cleanup).some(v=>typeof v==='boolean'&&!v);
  witness.nativeRpcCounts=nativeCounts;
  witness.outcome=cleanupFailed?'CLEANUP_UNCONFIRMED':failed?'STOPPED_AND_CLEANED':'LOCAL_PASS_CLEANED';
  report();
  console.log('OUTCOME',witness.outcome);
  if(cleanupFailed||failed) process.exitCode=1;
}
