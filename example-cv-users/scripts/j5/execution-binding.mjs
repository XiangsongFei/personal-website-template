import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {app,checkedFile,inspect,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {closedTransport} from '../j3-j4/closed-transport.mjs';
import {verifyApproval} from '../shared/joint-local-candidate.mjs';
import {j5NativeTarget} from './native-target.mjs';
import {j5SceneInputs} from './scene-inputs.mjs';
import {j5SceneBudget} from './scene-budget.mjs';
import {j5DependencyDigest} from './execution-snapshot.mjs';

export const j5RunPattern=/^j5-[a-f0-9]{16}$/;
export const j5Scope='J5-PUBLISHED-OWNER-NAMED-VERSION-PRIVATE-RESTORE';
export const j5Authorization='APPROVED_TO_START_ONE_LOCAL_REAL_J5';
const extensions=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql',
  '03-closed-method-pairs-service.sql','04-closed-site-version-capture.sql','05-closed-private-site-restore.sql',
  '06-closed-private-workspace.sql'].map(name=>'supabase/candidates/j5/'+name);
const git=args=>execFileSync('/usr/bin/git',args,{cwd:app,env:safeEnv,timeout:8000}).toString();

export function j5CandidateRoot(run){
  assert.match(run,j5RunPattern,'J5_EXECUTION_RUN');
  return join(app,'.runtime/s3-s4-joint/J5',run);
}

export async function j5FreshTarget(run){
  const target=j5NativeTarget(run);
  assert.equal(existsSync(target.root),false,'J5_EXECUTION_TARGET_EXISTS');
  for(const port of [target.workerPort,target.authPort,target.storagePort])
    assert.ok(await portClosed(port),'J5_EXECUTION_PORT_IN_USE');
}

export async function collectJ5Binding({run,priorConfig,candidateBase,workerDirectory}){
  await j5FreshTarget(run);
  assert.equal(git(['symbolic-ref','--short','HEAD']).trim(),'codex/s3-s4-joint-goal-b','J5_EXECUTION_BRANCH');
  const target=j5NativeTarget(run), priorBytes=checkedFile(priorConfig);
  const {binding:prior}=JSON.parse(priorBytes);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql'),
    tools:Object.fromEntries(Object.entries(prior.tools).map(([name,tool])=>[name,tool.path]))};
  const inspected=inspect(config,{workerDirectory});
  assert.equal(git(['status','--porcelain','--untracked-files=normal']).trim(),'','J5_EXECUTION_DIRTY');
  const plan=loadInstallPlan(config);
  assert.equal(plan.entries.length,29,'J5_EXECUTION_FROZEN_SQL');
  const browser=browserInputs(prior.browser.playwright.path);
  const stock=stockStorageInputs(prior.storage.source);
  assert.equal(stock.binding.archiveSha,prior.storage.archiveSha,'J5_EXECUTION_STORAGE');
  const files=git(['ls-files','-z','--','.']).split('\0').filter(Boolean);
  const sourcePins=Object.fromEntries(files.map(path=>[path,sha256(checkedFile(join(app,path)))]));
  return {
    profile:'J5',version:1,scope:j5Scope,run,target,ready:'PENDING_ONE_INDEPENDENT_APPROVAL',
    sourceHead:inspected.binding.head,sourceTree:git(['rev-parse','HEAD^{tree}']).trim(),sourcePins,
    pinnedRuntime:inspected.binding,workerDirectory,workerFiles:inspected.workerFiles,
    dependenciesSHA:j5DependencyDigest(join(app,'node_modules')),
    priorConfig,priorConfigSHA:sha256(priorBytes),candidateBase:realpathSync(candidateBase),
    browser,stock:stock.binding,
    sql:{
      entries:plan.manifest.entries,manifestSHA:plan.sha256,m7:plan.manifest.originalM7,
      transport:closedTransport(inspected.sql.entries,run,target.socket),
      extensions:extensions.map(path=>({path,sha256:sourcePins[path]})),
    },
    inputs:await j5SceneInputs(run),budgets:j5SceneBudget,cloudCostLimitUSD:0,
    time:{startWithinMinutes:60,historyGrantSeconds:300,filesSeconds:90,workspaceSeconds:200},
    stop:['unresolved original key','authorization drift','cross-tenant exposure','unverified cleanup'],
  };
}

export async function readJ5Binding(options){
  const binding=await collectJ5Binding(options);
  const {developmentEvidence}=options;
  const proofBytes=checkedFile(developmentEvidence);
  const proof=proofBytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line));
  checkJ5SceneEvidence(proof);
  assert.deepEqual(proof.find(row=>row.kind==='foundation'&&row.evidence.build)?.evidence.build,
    {sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker},'J5_EXECUTION_DEVELOPMENT_ARTIFACT_DRIFT');
  return {...binding,developmentEvidence,developmentEvidenceSHA:sha256(proofBytes)};
}

export async function verifyJ5ExecutionApproval(candidate,approval){
  const {binding,bindingSHA,realRun}=candidate;
  assert.equal(realRun,'NOT_RUN','J5_EXECUTION_CONSUMED');
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J5_EXECUTION_CANDIDATE_DIGEST');
  assert.equal(binding.profile,'J5','J5_EXECUTION_PROFILE');
  assert.equal(binding.scope,j5Scope,'J5_EXECUTION_SCOPE');
  assert.equal(binding.version,1,'J5_EXECUTION_VERSION');
  assert.equal(binding.ready,'PENDING_ONE_INDEPENDENT_APPROVAL','J5_EXECUTION_READINESS');
  verifyApproval(approval,{scope:j5Scope,bindingSHA,authorization:j5Authorization},j5RunPattern,['inputsSHA','workerSHA']);
  assert.equal(approval.run,binding.run,'J5_EXECUTION_APPROVAL_RUN');
  assert.equal(approval.inputsSHA,sha256(JSON.stringify(binding.inputs)),'J5_EXECUTION_APPROVAL_INPUTS');
  assert.equal(approval.workerSHA,binding.pinnedRuntime.worker.entry,'J5_EXECUTION_APPROVAL_WORKER');
  assert.deepEqual(await readJ5Binding(binding),binding,'J5_EXECUTION_DRIFT');
}

export function checkJ5SceneEvidence(events){
  assert.ok(events.length&&events.every((row,index)=>row.run===events[0].run&&row.sequence===index+1),
    'J5_EXECUTION_EVIDENCE_SEQUENCE');
  const workspace=events.find(row=>row.kind==='workspace')?.evidence.workspace;
  const retirement=events.find(row=>row.kind==='retirement')?.evidence;
  const usage=events.at(-1)?.evidence;
  assert.ok(workspace?.windowClosed&&workspace.rejectedCrossSite&&workspace.realPublishedOwner&&workspace.sameKeyReplay
    &&workspace.immutableVersionRestored&&workspace.publicPointerUnchanged&&workspace.outboxUnchanged&&workspace.existingShareUnchanged
    &&workspace.browserProof?.length===3&&workspace.independentPersisted>=9
    &&Object.values(workspace.qualifyProof??{}).filter(Boolean).length===4,'J5_EXECUTION_SCENE_EVIDENCE');
  assert.ok(retirement?.closed.gatesClosed&&retirement.closed.sessions===0&&retirement.closed.refreshTokens===0
    &&retirement.closed.historyGrants===0&&retirement.closed.executables===0&&retirement.closed.clients===0
    &&retirement.fileClosure?.permits===0&&retirement.fileClosure.storageServiceAccess===false&&retirement.fileClosure.stockLoginClosed,
    'J5_EXECUTION_RETIREMENT_EVIDENCE');
  assert.ok(events.at(-1)?.kind==='usage'&&usage?.close.verified&&usage.targetRemoved,'J5_EXECUTION_TARGET_EVIDENCE');
  return {workspace,retirement,usage:usage.usage};
}

export function readJ5SceneEvidence(path){
  return readFileSync(path,'utf8').trim().split('\n').map(line=>JSON.parse(line));
}
