import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readdirSync,realpathSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {app,checkedFile,inspect,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {j2BusinessBudgets,j2BusinessInputs,j2BusinessTargets} from '../j2/joint-business-scene.mjs';
import {recoveryTools} from '../j2/native-recovery.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {verifySafariDownloadDirectory} from '../j4/safari-download.mjs';
import {j4InstallSHA} from '../j4/source-foundation.mjs';
import {j5DependencyDigest} from '../j5/execution-snapshot.mjs';
import {j5SceneFiles} from '../j5/scene-inputs.mjs';
import {j7LegacyStopAnchor} from '../j7/explicit-retry.mjs';
import {j7FixedInputs,j7LocalBudget,j7LocalScope} from '../j7/native-contract.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j6bBudget,j6cBudget} from './media-scene-budget.mjs';
import {checkJ2BusinessEvidence,checkJ6BEvidence,checkJ6CEvidence,checkJ7Evidence,j2PendingWrites,j6BPendingWrites,j7PendingWrites,readJ6BEvidence} from './media-scene-evidence.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from './native-target.mjs';

export const mediaRun=/^(?:j6-[bc]|j7|j2-c2)-[a-f0-9]{16}$/;
export function mediaProfile(run){
  assert.match(run,mediaRun);
  const j2=run.startsWith('j2-c2-'),j7=run.startsWith('j7-'),share=run.startsWith('j6-c-');
  const targets=j2?j2BusinessTargets(run):undefined;
  const stage=j2?'J2-C2':j7?'J7':share?'J6-C':'J6-B';
  const ledger=j7?'J7-LOCAL-MOCK':stage;
  return {stage,ledger,j2,j7,share,root:join(app,'.runtime/s3-s4-joint',stage),
    target:j2?targets.source:j7?j5NativeTarget(run):j6NativeTarget(run),
    ...(j2?{restoreTarget:targets.restore}:{}),
    budgets:j2?j2BusinessBudgets:j7?j7LocalBudget:share?j6cBudget:j6bBudget,
    checkEvidence:j2?checkJ2BusinessEvidence:j7?checkJ7Evidence:share?checkJ6CEvidence:checkJ6BEvidence,pendingWrites:j2?j2PendingWrites:j7?j7PendingWrites:j6BPendingWrites,
    scope:j2?'J2-C2-LOCAL-NINE-DOMAIN-RECOVERY':j7?j7LocalScope:share?'J6-C-LOCAL-PUBLIC-WITHDRAWAL-PRIVATE-PDF':'J6-B-LOCAL-PUBLIC-IMAGE-OUTBOX',
    pass:ledger.replaceAll('-','_')+'_NATIVE_PASS_CLEANED'};

}
const git=args=>execFileSync('/usr/bin/git',args,{cwd:app,env:safeEnv,timeout:8000}).toString();
const extensions=['j5/20261202071330_j5_closed_draft_metadata.sql','j5/02-closed-appearance-service.sql',
  'j5/03-closed-method-pairs-service.sql','j5/04-closed-site-version-capture.sql','j5/05-closed-private-site-restore.sql',
  'j5/06-closed-private-workspace.sql','j6/01-closed-public-release.sql','j6/02-closed-public-media-lease.sql',
  'j6/03-closed-native-release-qualification.sql'];

export async function assertMediaTargetFresh(run){
  assert.match(run,mediaRun);
  const {target,restoreTarget}=mediaProfile(run);
  if(restoreTarget)assert.ok(!existsSync(restoreTarget.root),'J2_C2_TARGET_EXISTS');
  assert.ok(!existsSync(target.root),'J6_B_TARGET_EXISTS');
  for(const port of [target.workerPort,target.authPort,target.storagePort])assert.ok(await portClosed(port),'J6_B_PORT_OCCUPIED');
}

export async function mediaInputs(run){
  assert.match(run,mediaRun);
  const {j2,j7,share}=mediaProfile(run);
  if(j2)return j2BusinessInputs(run);
  if(j7)return j7FixedInputs(run);
  const kind=share?'pdf-en':'avatar';
  const sample=(await j5SceneFiles()).find(file=>file.kind===kind);
  const originals=['file/upload/'+kind,'file/reference/'+kind,'media-version','release/publish','release/withdraw'];
  if(share)originals.push('share/create','share/expire','share/revoke');
  return {source:j6aSourceInputs(run),[share?'pdf':'avatar']:{name:sample.name,kind:sample.kind,length:sample.bytes.length,sha256:sha256(sample.bytes)},
    originals:Object.fromEntries(originals.map(label=>[label,j6aSceneId(run,label)]))};
}

export async function collectMediaBinding({run,priorConfig,candidateBase,workerDirectory}){
  await assertMediaTargetFresh(run);
  const profile=mediaProfile(run);
  assert.equal(git(['symbolic-ref','--short','HEAD']).trim(),'codex/s3-s4-goal-b-'+profile.stage.toLowerCase(),'J6_MEDIA_BRANCH');
  const priorBytes=checkedFile(priorConfig),{binding:prior}=JSON.parse(priorBytes);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql'),
    tools:Object.fromEntries(Object.entries(prior.tools).map(([name,tool])=>[name,tool.path]))};
  const inspected=inspect(config,{workerDirectory}),plan=loadInstallPlan(config);
  assert.ok(plan.sha256===j4InstallSHA&&plan.entries.length===29,'J6_B_FOUNDATION');
  const stock=stockStorageInputs(prior.storage.source);
  assert.equal(stock.binding.archiveSha,prior.storage.archiveSha,'J6_B_STORAGE_DRIFT');
  const browser=browserInputs(prior.browser.playwright.path);
  const safariDownloadDirectory=profile.share?join(profile.root,'safari-system-download'):undefined;
  if(profile.share)verifySafariDownloadDirectory(safariDownloadDirectory);
  const sourcePins=Object.fromEntries(git(['ls-files','-z','--','.']).split('\0').filter(Boolean)
    .map(path=>[path,sha256(checkedFile(join(app,path)))]));
  assert.equal(git(['status','--porcelain','--untracked-files=normal']).trim(),'','J6_B_DIRTY');
  return {version:1,profile:profile.stage,scope:profile.scope,run,target:profile.target,sourceHead:inspected.binding.head,
    ...(profile.j2?{restoreTarget:profile.restoreTarget,recoveryTools:recoveryTools(prior.tools.psql)}:{}),
    sourceTree:git(['rev-parse','HEAD^{tree}']).trim(),sourcePins,priorConfig,priorConfigSHA:sha256(priorBytes),
    pinnedRuntime:inspected.binding,workerDirectory,workerFiles:inspected.workerFiles,
    dependenciesSHA:j5DependencyDigest(join(app,'node_modules')),candidateBase:realpathSync(candidateBase),
    stock:stock.binding,browser,...(profile.share?{safariDownloadDirectory}:{}),inputs:await mediaInputs(run),budgets:profile.budgets,externalRequests:0,cloudUSD:0,
    sql:{entries:plan.manifest.entries,manifestSHA:plan.sha256,extensions:[...(profile.j7?extensions.slice(0,6):extensions),...(profile.share||profile.j2?['j6/04-closed-native-share-qualification.sql']:[])].map(name=>{
      const path='supabase/candidates/'+name;
      assert.match(sourcePins[path],/^[a-f0-9]{64}$/);
      return {path,sha256:sourcePins[path]};
    })}};
}

export async function confirmMediaBinding(options){
  const binding=await collectMediaBinding(options);
  const {reviewPath,reviewLog,developmentRun,developmentEvidence,retry}=options;
  assert.match(developmentRun,mediaRun);
  assert.notEqual(developmentRun,binding.run,'J6_B_REHEARSAL_MUST_BE_INDEPENDENT');
  const reviewBytes=checkedFile(reviewPath),review=JSON.parse(reviewBytes);
  assert.equal(review.sourceHead,binding.sourceHead,'J6_B_REVIEW_HEAD');
  assert.equal(review.outcome,'NO_ACTIONABLE_FINDINGS','J6_B_REVIEW_STATUS');
  checkedFile(reviewLog,review.logSHA);
  const build={sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker};
  const profile=mediaProfile(binding.run);
  assert.equal(mediaProfile(developmentRun).stage,profile.stage,'J6_MEDIA_DEVELOPMENT_PROFILE');
  profile.checkEvidence(readJ6BEvidence(developmentEvidence,developmentRun),build,'DEVELOPMENT',profile.budgets);
  assert.ok(!retry||profile.j7,'J7_RETRY_BIND_SCOPE');
  const explicitRetry=retry?j7LegacyStopAnchor(retry,binding.run,profile.root):undefined;
  let safariPreflight;
  if(profile.share){
    const directory=dirname(developmentEvidence);
    const attempts=readdirSync(directory).filter(name=>/^safari-system-preflight[.][a-zA-Z0-9]+$/.test(name));
    assert.equal(attempts.length,1,'J6_C_BOUND_SAFARI_PREFLIGHT_DIRECTORY');
    const receipt=join(directory,attempts[0],'safari-receipt.json'),bytes=checkedFile(receipt);
    const witness=JSON.parse(bytes);
    assert.ok(witness.synthetic&&witness.closed&&witness.result?.passed,'J6_C_BOUND_SAFARI_PREFLIGHT');
    const names=['j4-synthetic-chinese.pdf','j4-synthetic-english.pdf'];
    const downloads=method=>witness.downloads.filter(row=>row.method===method).map(({name,size,sha256})=>({name,size,sha256}))
      .sort((a,b)=>a.name.localeCompare(b.name));
    const system=downloads('native-Safari-system-file');
    assert.deepEqual(system.map(row=>row.name),names);
    assert.ok(system.every(row=>Number.isSafeInteger(row.size)&&row.size>0&&/^[a-f0-9]{64}$/.test(row.sha256)));
    assert.deepEqual(system,downloads('native-Safari-Blob'));
    safariPreflight={receipt,sha256:sha256(bytes)};
  }
  return {...binding,reviewPath,reviewLog,reviewSHA:sha256(reviewBytes),developmentRun,developmentEvidence,
    developmentEvidenceSHA:sha256(checkedFile(developmentEvidence)),...(safariPreflight?{safariPreflight}:{}),
    ...(explicitRetry?{retry:explicitRetry}:{}),ready:explicitRetry?'EXPLICIT_J7_RETRY_APPROVAL_REQUIRED':'LOCAL_PREAUTHORIZATION_READY'};
}
