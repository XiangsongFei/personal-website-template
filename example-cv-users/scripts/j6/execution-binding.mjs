import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {app,checkedFile,inspect,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {closedTransport} from '../j3-j4/closed-transport.mjs';
import {j4InstallSHA} from '../j4/source-foundation.mjs';
import {j5DependencyDigest} from '../j5/execution-snapshot.mjs';
import {verifyApproval} from '../shared/joint-local-candidate.mjs';
import {j6aNativeRun,j6aNativeTarget} from './native-target.mjs';
import {j6Budget} from './scene-budget.mjs';
import {bindJ6Screenshots,checkJ6Evidence,readJ6Evidence} from './scene-evidence.mjs';
import {j6SceneInputs} from './scene-inputs.mjs';

export const j6Root=join(app,'.runtime/s3-s4-joint/J6-A');
export const j6Scope='J6-A-LOCAL-PUBLIC-TEXT-LIFECYCLE';
export const j6Authorization='APPROVED_TO_START_ONE_LOCAL_REAL_J6_A';
const git=args=>execFileSync('/usr/bin/git',args,{cwd:app,env:safeEnv,timeout:8000}).toString();
const extensions=['j5/20261202071330_j5_closed_draft_metadata.sql','j5/02-closed-appearance-service.sql',
  'j5/03-closed-method-pairs-service.sql','j5/04-closed-site-version-capture.sql','j5/05-closed-private-site-restore.sql',
  'j5/06-closed-private-workspace.sql','j6/01-closed-public-release.sql','j6/03-closed-native-release-qualification.sql'];

export async function assertJ6FreshTarget(run){
  const target=j6aNativeTarget(run);
  assert.equal(existsSync(target.root),false,'J6_A_TARGET_EXISTS');
  for(const port of [target.workerPort,target.authPort])assert.ok(await portClosed(port),'J6_A_PORT_OCCUPIED');
}

export async function collectJ6Binding({run,priorConfig,candidateBase,workerDirectory}){
  await assertJ6FreshTarget(run);
  assert.equal(git(['symbolic-ref','--short','HEAD']).trim(),'codex/s3-s4-goal-b-j6-a','J6_A_BRANCH');
  const target=j6aNativeTarget(run),priorBytes=checkedFile(priorConfig);
  const {binding:prior}=JSON.parse(priorBytes);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql'),
    tools:Object.fromEntries(Object.entries(prior.tools).map(([name,tool])=>[name,tool.path]))};
  const inspected=inspect(config,{workerDirectory});
  const plan=loadInstallPlan(config);
  assert.ok(plan.sha256===j4InstallSHA&&plan.entries.length===29,'J6_A_FOUNDATION_PIN');
  const browser=browserInputs(prior.browser.playwright.path);
  const stock=stockStorageInputs(prior.storage.source);
  assert.equal(stock.binding.archiveSha,prior.storage.archiveSha,'J6_A_STORAGE_DRIFT');
  const sourcePins=Object.fromEntries(git(['ls-files','-z','--','.']).split('\0').filter(Boolean)
    .map(path=>[path,sha256(checkedFile(join(app,path)))]));
  assert.equal(git(['status','--porcelain','--untracked-files=normal']).trim(),'','J6_A_DIRTY');
  return {profile:'J6-A',version:1,scope:j6Scope,run,target,sourceHead:inspected.binding.head,
    sourceTree:git(['rev-parse','HEAD^{tree}']).trim(),sourcePins,
    pinnedRuntime:inspected.binding,workerDirectory,workerFiles:inspected.workerFiles,
    dependenciesSHA:j5DependencyDigest(join(app,'node_modules')),priorConfig,priorConfigSHA:sha256(priorBytes),
    candidateBase:realpathSync(candidateBase),browser,stock:stock.binding,
    sql:{entries:plan.manifest.entries,manifestSHA:plan.sha256,m7:plan.manifest.originalM7,
      transport:closedTransport(inspected.sql.entries,run,target.socket),extensions:extensions.map(name=>{
        const path='supabase/candidates/'+name;
        assert.match(sourcePins[path],/^[a-f0-9]{64}$/);
        return {path,sha256:sourcePins[path]};
      })},
    inputs:j6SceneInputs(run),budgets:j6Budget,cloudCostLimitUSD:0,
    time:{startWithinMinutes:60,draftSeconds:100,releaseSeconds:180},
    stop:['unresolved original key','authorization drift','cross-tenant exposure','unverified cleanup'],
  };
}

export async function readJ6Binding(options){
  const binding=await collectJ6Binding(options);
  const {developmentEvidence,developmentRun}=options;
  assert.match(developmentRun,j6aNativeRun);
  assert.notEqual(binding.run,developmentRun,'J6_A_REHEARSAL_MUST_BE_INDEPENDENT');
  const build={sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker};
  checkJ6Evidence(readJ6Evidence(developmentEvidence,developmentRun),build,'DEVELOPMENT');
  return {...binding,developmentEvidence,developmentRun,developmentEvidenceSHA:sha256(checkedFile(developmentEvidence)),
    developmentScreenshots:bindJ6Screenshots(developmentEvidence,developmentRun),ready:'PENDING_ONE_INDEPENDENT_APPROVAL'};
}

export function verifyJ6Approval(candidate,approval){
  const {binding,bindingSHA,realRun}=candidate;
  assert.equal(realRun,'NOT_RUN','J6_A_APPROVAL_CONSUMED');
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J6_A_BINDING_DIGEST');
  assert.equal(binding.profile,'J6-A');
  assert.equal(binding.scope,j6Scope);
  assert.equal(binding.version,1);
  assert.equal(binding.ready,'PENDING_ONE_INDEPENDENT_APPROVAL');
  verifyApproval(approval,{scope:j6Scope,bindingSHA,authorization:j6Authorization},j6aNativeRun,['inputsSHA','workerSHA','sourceHead']);
  assert.equal(approval.run,binding.run,'J6_A_APPROVAL_RUN');
  assert.equal(approval.sourceHead,binding.sourceHead,'J6_A_APPROVAL_HEAD');
  assert.equal(approval.inputsSHA,sha256(JSON.stringify(binding.inputs)),'J6_A_APPROVAL_INPUTS');
  assert.equal(approval.workerSHA,binding.pinnedRuntime.worker.entry,'J6_A_APPROVAL_WORKER');
}
