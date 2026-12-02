import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstatSync,readdirSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {app,checkedFile,nativeBinaries,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {j5NativeSignatures,j5NativeTarget,j5WorkspaceSignature} from '../j5/native-rpc.mjs';
import {j5SourceInputs} from '../j5/native-target.mjs';
import {j5SceneBudget} from '../j5/scene-budget.mjs';
import {j5SourcePostgrestFunctions,j5SourceQualificationBudget} from '../j4/source-qualification.mjs';
import {buildJ7ProviderCandidate} from '../j7/provider-candidate.mjs';

const candidates='supabase/candidates/';
const j5=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql','03-closed-method-pairs-service.sql',
  '04-closed-site-version-capture.sql','05-closed-private-site-restore.sql','06-closed-private-workspace.sql'].map(file=>candidates+'j5/'+file);
const j6=['01-closed-public-release.sql','02-closed-public-media-lease.sql'].map(file=>candidates+'j6/'+file);
const estimates={
  J5:{businessMinutes:6,protectedHttp:j5SceneBudget.normal.http+j5SceneBudget.reserve.http,reserveHttp:j5SceneBudget.reserve.http,
    sql:j5SceneBudget.normal.sql+j5SceneBudget.reserve.sql,reserveSql:j5SceneBudget.reserve.sql,
    originalKeys:j5SceneBudget.normal.keyReads+j5SceneBudget.reserve.keyReads,reserveKeys:j5SceneBudget.reserve.keyReads,logins:3},
  'J6-A':{businessMinutes:25,protectedHttp:1500,reserveHttp:250,sql:200,reserveSql:56,originalKeys:24,reserveKeys:8,logins:4},
  'J6-B':{businessMinutes:30,protectedHttp:2800,reserveHttp:440,sql:330,reserveSql:88,originalKeys:36,reserveKeys:12,logins:6,objects:4,byteReads:56,deliveries:4},
  'J6-C':{businessMinutes:30,protectedHttp:1900,reserveHttp:320,sql:280,reserveSql:72,originalKeys:28,reserveKeys:12,logins:6,objects:2,byteReads:40,sharesPerAction:6},
  J7:{businessMinutes:20,protectedHttp:900,reserveHttp:200,sql:160,reserveSql:56,originalKeys:14,reserveKeys:6,logins:4},
  'J2-C2':{businessMinutes:35,protectedHttp:2600,reserveHttp:490,sql:460,reserveSql:120,originalKeys:40,reserveKeys:14,logins:8,objects:6,byteReads:56,backupCount:1,restoreCount:1},
};

function tree(directory,relative=''){
  const here=join(directory,relative);
  return readdirSync(here).sort().flatMap(name=>{
    const path=join(relative,name);
    const absolute=join(directory,path);
    const node=lstatSync(absolute);
    if(node.isDirectory())return tree(directory,path);
    assert.ok(node.isFile()&&realpathSync(absolute)===absolute,'GOAL_B_ARTIFACT_PATH');
    return [[path,sha256(checkedFile(absolute))]];
  });
}

function plannedIdentity(run,role){
  const raw=sha256(run+'/'+role).slice(0,32).split('');
  raw[12]='4';
  raw[16]='8';
  const string=raw.join('');
  return [string.slice(0,8),string.slice(8,12),string.slice(12,16),string.slice(16,20),string.slice(20)].join('-');
}

export function buildGoalBReviewPackage({foundation,artifact,priorNativeBinding}){
  const git=args=>execFileSync('/usr/bin/git',args,{cwd:app,env:safeEnv,encoding:'utf8',timeout:5000}).trim();
  assert.equal(git(['symbolic-ref','--short','HEAD']),'codex/s3-s4-joint-goal-b','GOAL_B_REVIEW_BRANCH');
  assert.equal(git(['status','--porcelain','--untracked-files=normal']),'','GOAL_B_REVIEW_DIRTY');
  const head=git(['rev-parse','HEAD']);
  const outputs=tree(artifact);
  const index=outputs.find(([name])=>name==='server/index.js');
  assert.ok(index&&outputs.some(([name])=>name.startsWith('client/')));
  const base=loadInstallPlan({text:join(foundation,'J1/01-text-publication.sql'),outbox:join(foundation,'J2/02-text-outbox.sql')});
  assert.equal(base.manifest.entries.length,29);
  const extras=[...j5,...j6].map(path=>({path,sha256:sha256(checkedFile(join(app,path)))}));
  const previous=JSON.parse(checkedFile(priorNativeBinding)).binding;
  const native=nativeBinaries(Object.fromEntries(Object.entries(previous.tools).map(([name,tool])=>[name,tool.path])));
  assert.ok(previous.storage.version==='1.98.0'&&/^[0-9a-f]{64}$/.test(previous.storage.archiveSha),'GOAL_B_STORAGE_PIN');
  const shared={head,lockfileSHA256:sha256(checkedFile(join(app,'package-lock.json'))),node:process.versions.node,
    artifact:{files:outputs.length,workerSHA256:index[1],manifestSHA256:sha256(JSON.stringify(outputs))},
    foundation:{manifestSHA256:base.sha256,entries:base.manifest.entries},extensions:extras,
    locallyVerifiedServiceBinaries:native,storage:{version:previous.storage.version,archiveSHA256:previous.storage.archiveSha}};
  const provider=buildJ7ProviderCandidate();
  const blockers={
    J5:['Use the separate J5 run candidate for exact approval'],
    'J6-A':['Bind the verified address and exact projection RPC to its local ingress', 'Record normal, update, withdraw and republish with actual PostgreSQL and browser traces'],
    'J6-B':['Bind exact Storage verifier permissions and version lease for public bytes', 'Join native queue delivery receipts and current-pointer readback in the same run'],
    'J6-C':['Bind native private share role and cross-phase public withdrawal', 'Capture native browser responses and PDF download proof for the joint artifact'],
    J7:['Bind the isolated Worker to approved billed egress and the authenticated development project', 'Reconfirm model availability and exact token counts after independent authorization'],
    'J2-C2':['Populate all nine shipped domains on one closed source', 'Bind registered object bytes and stopped Storage processes to the source and restore targets'],
  };
  const reviews=Object.entries(estimates).map(([phase,estimate])=>{
    const run=phase.toLowerCase()+'-'+sha256(head+'/'+phase).slice(0,16);
    const extensions=phase==='J6-B'||phase==='J2-C2'?extras:phase.startsWith('J6')?extras.slice(0,j5.length+1):
      phase==='J5'?extras.slice(0,j5.length):[];
    const j5Native=phase==='J5'?{
      target:j5NativeTarget(run),
      postgrest:{schema:'site_api',login:'ecv_s3_internal_api_login',role:'authenticated',
        unixMode:'0600',signatures:j5NativeSignatures,privateWorkspace:j5WorkspaceSignature},
      worker:{mode:'candidate',binding:'USERS_J5_METADATA_RPC',origin:'https://users.appearance.example.invalid'},
      qualification:{inputs:j5SourceInputs(run),budget:j5SourceQualificationBudget,historyGrantSeconds:300,
        postgrestFunctions:j5SourcePostgrestFunctions,historyReadGate:false},
      privateDevelopmentWindowSeconds:200,
      executionEntry:'scripts/j5/run.mjs',
      metered:['binding','rpc','nativeWrites','keyReads','sql'],
      siteBinding:'independent-create-site-receipt',
      sourcePins:Object.fromEntries(['scripts/j5/native-rpc.mjs','scripts/j5/native-target.mjs','scripts/j1-a/target.mjs',
        'scripts/j3-j4/closed-transport.mjs','scripts/j2/install-plan.mjs','scripts/j2/native.mjs','scripts/j4/source-qualification.mjs',
        'scripts/s49/grant-bootstrap.mjs','scripts/s49/native-services.mjs','scripts/s49/native-wire.mjs',
        'scripts/s49/native-qualification.mjs','scripts/j5/private-window.mjs'].map(path=>[path,sha256(checkedFile(join(app,path)))])),
    }:undefined;
    const source=j5Native?.qualification.inputs;
    const plannedOwners=['alice','bob'].map(label=>source?{...source.accounts[label],siteRequestId:source.siteKeys[label]}:
      {email:run+'-'+label+'@example.invalid',siteId:plannedIdentity(run,'site/'+label)});
    return {phase,run,stage:phase==='J5'?'DEDICATED_J5_CANDIDATE_REQUIRED':'PREPARATION_ONLY',head,workerSHA256:shared.artifact.workerSHA256,extensions,
      target:'new unique local isolated resources; existing environments prohibited',
      plannedOwners,
      operatorWindow:{startWithinMinutes:60,...estimate},
      spendLimitUsd:phase==='J7'?0.30:0,
      reserveIncludedInTotal:true,blockers:blockers[phase],
      releaseStop:['unknown-write-with-unproven-isolation','cross-tenant-leak','authorization-drift','unverified-cleanup'],
      cleanup:['close gates','revoke scoped grants, sessions, permits and leases','independent database observation','stop owned listeners'],
      ...(j5Native?{j5Native}:{}),
      ...(phase==='J7'?{provider,developmentProjectId:process.env.GOAL_B_J7_PROJECT_ID??null}:{}),actualFormalRuns:0};
  });
  return {status:'LOCAL_REVIEW_PACKAGE_ONLY',shared,files:outputs,reviews};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.equal(process.argv.length,5,'GOAL_B_REVIEW_ONLY_ARGUMENTS');
  const [, ,artifact,foundation,priorNativeBinding]=process.argv;
  process.stdout.write(JSON.stringify(buildGoalBReviewPackage({artifact:realpathSync(resolve(artifact)),
    foundation:realpathSync(resolve(foundation)),priorNativeBinding:realpathSync(resolve(priorNativeBinding))}),null,2)+'\n');
}
