import {j4ClosedFoundationBudget} from '../j4/source-foundation.mjs';
import {j4SourceQualificationBudget} from '../j4/source-qualification.mjs';

// Inspect-only acceptance contract. A protected hop is counted at every
// dispatch, including failed responses and internal service bindings.
const hops = ['worker','auth','binding','rpc','storage'];
export const counters = [...hops,'sql','workerWrites','nativeWrites','keyReads','logins','grants','permits',
  'generations','nativeCreates','nativeReads','backups','restores','safetyMutations'];
const matrix = {
  session: {worker:1,auth:4,logins:1},
  dashboard: {worker:1,auth:3},
  accountFixture: {auth:1},
  firstSite: {rpc:2,sql:1,nativeWrites:1,keyReads:1},
  baseGrant: {auth:1,rpc:1,sql:1,grants:1,nativeWrites:1},
  textRead: {worker:1,auth:2,binding:2,rpc:2},
  introductionSave: {worker:1,auth:2,binding:4,rpc:4,workerWrites:1,nativeWrites:1},
  textSave: {worker:1,auth:2,binding:2,rpc:2,workerWrites:1,nativeWrites:1},
  originalTextRead: {worker:1,auth:2,binding:3,rpc:3,keyReads:1},
  savedPreview: {worker:1,auth:2,binding:24,rpc:24},
  batchedSavedPreview: {worker:1,auth:2,binding:2,rpc:2},
  previewQualification: {worker:1,auth:2,binding:1,rpc:1},
  closedRequest: {worker:1,auth:2,binding:2,rpc:2},
  fileCatalog: {worker:1,auth:2,binding:1,rpc:2},
  fileContent: {worker:1,auth:2,binding:1,rpc:4,storage:1,sql:1,nativeReads:1},
  fileUpload: {worker:1,auth:2,binding:1,rpc:3,storage:2,sql:4,workerWrites:1,nativeWrites:4,permits:1,nativeCreates:1,nativeReads:1},
  fileReference: {worker:1,auth:2,binding:1,rpc:2,workerWrites:1,nativeWrites:1},
  fileOriginalRead: {worker:1,auth:2,binding:1,rpc:2,keyReads:1},
  nativeDeny: {auth:1,rpc:1,storage:1,sql:1,nativeReads:1},
  overwriteDeny: {storage:1,sql:1,nativeCreates:1},
};
export function acceptanceRouteLimit(route) {
  if(!Object.hasOwn(matrix,route))throw Error('JOINT_ACCEPTANCE_ROUTE '+route);
  return {...matrix[route]};
}
function empty() { return Object.fromEntries(counters.map(key=>[key,0])); }
function metrics(values) { return {...values,protectedHttp:hops.reduce((total,key)=>total+values[key],0)}; }
function sum(groups) {
  const totals=empty();
  for(const group of groups) for(const key of counters) totals[key]+=group.cost[key];
  return metrics(totals);
}
function group(id, description, calls, additional = {}) {
  const cost=empty();
  for(const [route,maximum] of Object.entries(calls)) {
    for(const [counter,amount] of Object.entries(matrix[route])) cost[counter]+=amount*maximum;
  }
  for(const [counter,amount] of Object.entries(additional)) cost[counter]+=amount;
  return {id,description,calls,additional,cost:metrics(cost)};
}
export const j3BrowserLimits=Object.freeze({
  asset:240,workspace:12,'login-page':6,text:60,preview:2,'preview-head':2,login:1,logout:1,save:2,
});
const perBrowser=j3BrowserLimits;
const text = {
  normal: [
    group('foundation','One closed foundation and transport preflight, two synthetic Owners, site creation with original keys, four browser Sessions and scoped Grants.',
      {accountFixture:2,session:4,firstSite:2,baseGrant:4,closedRequest:10},{auth:10,rpc:14,sql:25,generations:1}),
    group('ten-modules','Alice and Bob explicitly save the ten bilingual modules. Repeatable sections include stable IDs, add, delete and reorder.',
      {dashboard:24,textRead:38,introductionSave:2,textSave:23,savedPreview:2},{sql:12}),
    group('concurrency','Tabs overlap and preserve dirty sections. Test stale CAS, changed draft while saving, exact idempotent replay, lost reply and original-key reconciliation.',
      {dashboard:12,textRead:16,introductionSave:3,textSave:6,originalTextRead:8},{sql:12}),
    group('browser-save','Trusted save clicks, continued typing during a held reply and a stale Chrome tab. Exact input, outcome and original receipt.',
      {textSave:3,originalTextRead:2,textRead:4},{sql:4}),
    group('preview-session','Separate local draft and full saved private preview. Refresh, log out, switch Owners, bind new Sessions and reject old scope.',
      {dashboard:2*(perBrowser.workspace+perBrowser['login-page'])+2,textRead:2*perBrowser.text+8,
        savedPreview:2*perBrowser.preview,previewQualification:2*perBrowser['preview-head'],closedRequest:6},
      {worker:2*perBrowser.asset,auth:8,sql:12}),
    group('eligibility','Wrong scope, different tenant, anonymous, revocation and Session expiry. Confirm closed paths and independent no-write side effects.',
      {dashboard:4,textRead:8,textSave:2,closedRequest:18},{auth:8,rpc:8,sql:14}),
    group('browser-headroom','Bounded additional read-only admission and cache checks across both Owners.',
      {dashboard:6,textRead:6,previewQualification:2}),
  ],
  reserve: [
    group('exact-key-reconcile','Stop new dispatch; query original UID/SID/site/key/digest/basis only.',
      {originalTextRead:12},{sql:12}),
    group('independent-close','Close text and business gates; revoke temporary permissions, Grants, generation and Sessions; check closed state and stop all processes.',
      {closedRequest:12},{auth:12,rpc:8,sql:22,safetyMutations:12}),
  ],
};
const files = {
  normal: [
    group('closed-source-install','Bind and install all frozen foundation entries. Observe closed catalogs and Stock Storage readiness.',
      {},j4ClosedFoundationBudget.normal),
    group('foundation','Two Owners and one separate Worker identity on the closed source foundation.',
      {accountFixture:3,session:4,firstSite:2,baseGrant:4,closedRequest:12},{auth:14,rpc:24,sql:36,storage:12,generations:1}),
    group('file-lifecycle','PNG avatar and project image; named zh/en static PDFs. Replace avatar and Chinese PDF, unlink current refs; retain historic bytes.',
      {dashboard:16,fileCatalog:22,fileUpload:6,fileContent:24,fileReference:14,fileOriginalRead:6},{sql:12}),
    group('formats-and-races','MIME/extension mismatch, oversized and corrupted content at parser; exact replay, stale reference CAS, reused or cross-bound Permit, create-only refusal.',
      {fileCatalog:8,fileReference:4,fileOriginalRead:6,closedRequest:12,nativeDeny:12,overwriteDeny:1},{worker:12,auth:24,binding:12,sql:12}),
    group('preview-and-security','Pinned project UUIDs, tabs and file-reference reloads, warm cache, two independent Owners, anonymous, wrong path/version, revocation and Session expiry.',
      {dashboard:12,textRead:6,textSave:3,originalTextRead:4,fileCatalog:18,fileContent:18,closedRequest:10,previewQualification:8,batchedSavedPreview:4,nativeDeny:10},{sql:10}),
    group('source-preview-browser','Two current-versus-saved browser flows with real project image reads and no writes.',
      {dashboard:12,textRead:32,fileCatalog:8,fileContent:8,previewQualification:4,batchedSavedPreview:4},{worker:320}),
    group('closed-restore-install','Provision the frozen foundation and global roles on the independent restore target.',
      {},j4ClosedFoundationBudget.normal),
    group('byte-recovery','Closed archive and byte inventory. Restore a different cluster, issue two new Owner Sessions and Grants, and pin each Storage GET to the restored version.',
      {dashboard:12,session:2,baseGrant:2,fileCatalog:16,fileContent:24,nativeDeny:8},
      {worker:320,auth:10,rpc:12,sql:30,storage:10,backups:1,restores:1,generations:1}),
    group('browser-headroom','Bounded automatic asset/preview reloads, without another write or bootstrap.',
      {dashboard:12,fileCatalog:12,fileContent:8,textRead:6,previewQualification:4}),
  ],
  reserve: [
    group('closed-source-install-stop','Revoke fixture login roles and stop the independently owned source.',
      {},j4ClosedFoundationBudget.close),
    group('source-qualification-stop','Read the original site and proof keys, retire the source identity services and clear their credentials.',
      {},j4SourceQualificationBudget.reserve),
    group('exact-key-reconcile','Freeze writes, reconcile upload and reference using distinct original keys; independent object/version/receipt readback.',
      {fileOriginalRead:12,fileCatalog:6,nativeDeny:6,originalTextRead:4},{sql:14}),
    group('closed-restore-install-stop','Close the independently provisioned restore foundation.',
      {},j4ClosedFoundationBudget.close),
    group('restore-runtime-stop','Drain active reads; revoke temporary grants, generation, Storage role, Sessions and sockets.',
      {closedRequest:6},{auth:4,rpc:4,sql:18,storage:2,safetyMutations:10}),
    group('independent-close','Close all source grants, permits, leases, Sessions, roles, sockets, listeners and object store connections.',
      {closedRequest:16},{auth:16,rpc:12,sql:28,storage:8,safetyMutations:20}),
  ],
};
export function acceptancePlan(profile) {
  const {normal,reserve}=profile==='J3'?text:profile==='J4'?files:{};
  if(!normal)throw Error('JOINT_PREVIEW_PROFILE');
  const business=sum(normal), safety=sum(reserve);
  const caps=metrics(Object.fromEntries(counters.map(key=>[key,business[key]+safety[key]])));
  return {normal,reserve,business,safety,caps,windows:profile==='J3'?
    {setupMinutes:15,businessMinutes:18,independentCloseMinutes:15}:
    {setupMinutes:15,businessMinutes:18,sourceCloseMinutes:15,restoreMinutes:18,restoreCloseMinutes:15},
  productionWrites:0,externalCalls:0,cloudUSD:0,automaticRetries:0,oneShot:true};
}


export function createAcceptanceMeter(profile,{checkNormal=()=>{}}={}) {
  const plan=acceptancePlan(profile);
  let phase='normal';
  const used={normal:empty(),reserve:empty()};
  function charge(selected,vector,checkWindow=true){
    if(selected==='normal'&&checkWindow)checkNormal();
    const limit=selected==='normal'?plan.business:plan.safety;
    const next={...used[selected]};
    for(const [key,size] of Object.entries(vector)){
      if(!Object.hasOwn(next,key)||!Number.isSafeInteger(size)||size<1||next[key]+size>limit[key])
        throw Error('JOINT_ACCEPTANCE_COUNTER '+key);
      next[key]+=size;
    }
    if(metrics(next).protectedHttp>limit.protectedHttp)throw Error('JOINT_ACCEPTANCE_HTTP');
    used[selected]=next;
  }
  let restoreStarted=false;
  return {
    take(vector){charge(phase,vector);},
    startRestore(){
      if(profile!=='J4'||phase!=='reserve'||used.normal.backups!==1||restoreStarted)
        throw Error('JOINT_ACCEPTANCE_RESTORE_PHASE');
      restoreStarted=true;
      let stage='normal';
      const limits={normal:sum(files.normal.filter(group=>['closed-restore-install','byte-recovery'].includes(group.id))),
        reserve:sum(files.reserve.filter(group=>['closed-restore-install-stop','restore-runtime-stop'].includes(group.id)))};
      limits.normal.backups=0;
      const counts={normal:empty(),reserve:empty()};
      return {
        take(vector){
          const next={...counts[stage]};
          for(const [key,size] of Object.entries(vector)){
            if(!Object.hasOwn(next,key)||!Number.isSafeInteger(size)||size<1||next[key]+size>limits[stage][key])
              throw Error('JOINT_RESTORE_COUNTER '+key);
            next[key]+=size;
          }
          charge(stage,vector);
          counts[stage]=next;
        },
        freeze(){stage='reserve';},
        snapshot(){return {normal:metrics(counts.normal),reserve:metrics(counts.reserve)};},
      };
    },
    freeze() { phase='reserve'; },
    takeClosedBackup(){
      if(profile!=='J4'||phase!=='reserve')throw Error('JOINT_ACCEPTANCE_BACKUP_PHASE');
      // Count the closed-source dump against its one recovery allowance.
      // All HTTP and SQL checks stay in reserve and writes remain frozen.
      charge('normal',{backups:1},false);
    },
    snapshot() { return {phase,normal:metrics(used.normal),reserve:metrics(used.reserve)}; },
  };
}
