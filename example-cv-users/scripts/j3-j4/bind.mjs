import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {app,checkedFile,freeGiB,inspect,privateRoot,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {issuer,project} from '../j1-a/sql.mjs';
import {buildFromCommit} from './artifact.mjs';
import {browserInputs} from './browser-inputs.mjs';
import {textRpcSignatures} from '../j3/text-window.mjs';
import {closedTransport} from './closed-transport.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {recoveryTools} from '../j2/native-recovery.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {privateJson} from '../shared/joint-local-candidate.mjs';
import {acceptancePlan} from './plan.mjs';
import {j4InstallSHA,j4ClosedFoundationBudget} from '../j4/source-foundation.mjs';
import {restoreBucketRole} from '../j4/restore-storage.mjs';
import {j4Authorization,j4Ready,j4Scope,j4Targets} from '../j4/execution-binding.mjs';
import {newJ4RunInputs} from '../j4/run-inputs.mjs';
import {j4SourceQualificationBudget} from '../j4/source-qualification.mjs';

const [mode,profile,run,playwright]=process.argv.slice(2);
assert.ok(mode==='--inspect'&&process.argv.length===6&&['J3','J4'].includes(profile),'JOINT_ACCEPTANCE_INSPECT_ONLY');
const files=profile==='J4';
assert.match(run,new RegExp('^'+profile.toLowerCase()+'-[a-f0-9]{16}$'),'JOINT_ACCEPTANCE_RUN');
const directory=join(app,'.runtime/s3-s4-joint/J2');
const config=privateJson(join(directory,'inputs-recovery.json'),directory);
assert.equal(config.text,join(privateRoot,'01-text-publication.sql'));
assert.equal(config.outbox,join(directory,'02-text-outbox.sql'));
const plan=loadInstallPlan(config);
assert.equal(plan.sha256,j4InstallSHA);
const sql=files?plan.manifest.entries:plan.manifest.entries.slice(0,12);
assert.equal(files?29:12,sql.length);
const scenario=acceptancePlan(profile);
const ports={worker:19341,auth:19342,safari:19343,postgresSocket:55473};
function target(label){
  const root='/private/tmp/ecv-'+run+(label==='source'?'':'-restore');
  assert.equal(existsSync(root),false,'JOINT_ACCEPTANCE_TARGET_EXISTS');
  return {root,marker:label==='source'?run:run+'-restore',postgresData:join(root,'pg'),unixSocketDirectory:join(root,'pgsock'),
    postgrestSocket:join(root,'rest.sock'),storageData:files?join(root,'objects'):undefined,
    host:'127.0.0.1',ports,pgTcpListen:false};
}
const startup=files?10:8;
assert.ok(freeGiB(app)>=startup&&freeGiB('/private/tmp')>=startup,'JOINT_ACCEPTANCE_DISK_FLOOR');
const targets=files?j4Targets(run):{source:target('source')};
if(files)assert.equal(existsSync(targets.backup.root),false,'JOINT_ACCEPTANCE_BACKUP_EXISTS');
const browser=browserInputs(playwright);
const appPaths=execFileSync('/usr/bin/git',['ls-files','-z','--','.'],{cwd:app,env:safeEnv,timeout:5000})
  .toString().split('\0').filter(Boolean);
const sourcePins=Object.fromEntries(appPaths.map(path=>[path,sha256(checkedFile(join(app,path)))]));
const built=buildFromCommit(run);
const native=inspect(config,{workerDirectory:built.directory});
const runInputs=files?newJ4RunInputs(run):undefined;
assert.equal(native.binding.head,built.sourceHead,'JOINT_WORKER_SOURCE_CHANGED');
const futureAuthority={
  authIssuer:issuer,project,
  identities:['alice','bob',...(files?['worker']:[])].map(name=>({name,email:run+'-'+name+'@example.invalid',
    ...(name==='worker'?{role:'delegated-storage-worker'}:{})})),
  sessions:'Issue short-lived local GoTrue tokens; bind exact UID, SID, Owner, site, role and Grant in private pre-open witness; no external Auth.',
  grants:'Business only, exact site and session; no history, publish, PDF share, Outbox or AI.',
  expectedC2:'J2_C1 FOUNDATION proves DB metadata only. J2_C2 remains NOT_RUN.',
  qualification:files?{
    beforeOpen:'Bind source run UUID, both Owners, Storage Worker, exact issued proof and generation on the local database.',
    closedSource:{source:'scripts/j4/source-foundation.mjs',sha256:sourcePins['scripts/j4/source-foundation.mjs'],
      installer:'scripts/j2/native.mjs',installerSHA256:sourcePins['scripts/j2/native.mjs'],
      installPlan:j4InstallSHA,entries:29,budget:j4ClosedFoundationBudget,
      admit:'Empty closed PostgreSQL and Stock Storage schema only. No application account, site, Grant, bucket or native object.'},
    setupSiteKeys:runInputs.siteKeys,sourceRunId:runInputs.sourceRunId,
    sourceIdentity:{source:'scripts/j4/source-qualification.mjs',sha256:sourcePins['scripts/j4/source-qualification.mjs'],
      rpc:['site_api.create_site(jsonb)','site_api.apply_business_grant(jsonb)'],registrar:'ecv_s3_registration_login',
      budget:j4SourceQualificationBudget,postgrestFunctions:28,bootstrapSeconds:110,grantSeconds:1560,originals:'Persist exact UID, SID, creation key and proof ID before protected dispatch.',
      closure:'Retire exact RPC permissions, restore function bodies, revoke grants and clear native sessions.'},
    sourceFiles:{source:'scripts/j4/source-files.mjs',sha256:sourcePins['scripts/j4/source-files.mjs'],
      runControl:'scripts/s49/run-control.mjs',runControlSHA256:sourcePins['scripts/s49/run-control.mjs'],
      binder:'scripts/s49/bind-private-files.mjs',binderSHA256:sourcePins['scripts/s49/bind-private-files.mjs'],
      database:'scripts/s49/local-database.node.mjs',databaseSHA256:sourcePins['scripts/s49/local-database.node.mjs'],
      journal:'scripts/s49/write-journal.mjs',journalSHA256:sourcePins['scripts/s49/write-journal.mjs'],
      nativeRehearsal:'tests/j4-source-qualification.test.mjs',nativeRehearsalSHA256:sourcePins['tests/j4-source-qualification.test.mjs'],
      fixture:'tests/fixtures/j4-source-files.mjs',fixtureSHA256:sourcePins['tests/fixtures/j4-source-files.mjs'],
      closedArchive:'scripts/j4/source-archive.mjs',closedArchiveSHA256:sourcePins['scripts/j4/source-archive.mjs'],
      stockLogin:'supabase_storage_admin',nativeWindowSeconds:1080,minimumRemainingSessionAndGrantSeconds:1140,
      closure:['freeze dispatch','drain file requests and database clients','retire file window','stop Stock Storage','stop identity services','observe closure'],
      originals:'Separate upload and reference; native version and content hash kept apart from the Seal proof; reserve admits original receipt reads.'},
    sourcePrivatePreview:{textWire:'scripts/j4/source-text.mjs',textWireSHA256:sourcePins['scripts/j4/source-text.mjs'],
      fixture:'tests/fixtures/j4-source-preview.mjs',fixtureSHA256:sourcePins['tests/fixtures/j4-source-preview.mjs'],
      sequence:'File catalog, two text collections, separate HEAD qualification, repeated file catalog and pinned native image.'},
    recoveryObservation:{source:'scripts/j4/catalog-recovery.mjs',sha256:sourcePins['scripts/j4/catalog-recovery.mjs']},
    recoveryRead:{source:'scripts/j4/restore-read.mjs',sha256:sourcePins['scripts/j4/restore-read.mjs'],
      closedArchiveRestore:'scripts/j4/restore-archive.mjs',closedArchiveRestoreSHA256:sourcePins['scripts/j4/restore-archive.mjs'],
      sourceFixture:'tests/fixtures/j4-restored-source-files.mjs',sourceFixtureSHA256:sourcePins['tests/fixtures/j4-restored-source-files.mjs'],
      browserFixture:'tests/fixtures/j4-browser-files.mjs',browserFixtureSHA256:sourcePins['tests/fixtures/j4-browser-files.mjs'],
      browserDownloads:'Chrome download stream, native Safari Blob, and independently read Safari system download, each matched to the archived native version.',
      archiveMode:'Closed source only; digest-checked single database restore and exact versioned byte inventory.',
      identityTransport:'scripts/j4/restore-identity.mjs',identityTransportSHA256:sourcePins['scripts/j4/restore-identity.mjs'],
      authRole:'supabase_auth_admin',postgrestRole:'ecv_s3_internal_api_login',
      stockTransport:'scripts/j4/restore-storage.mjs',stockTransportSHA256:sourcePins['scripts/j4/restore-storage.mjs'],
      stockLogin:'supabase_storage_admin',stockServiceRole:restoreBucketRole,
      historicalStorageService:'ecv_s49_storage_service stays revoked in restore',
      bucketAcl:'One private versioned bucket; SELECT id, public, versioning_status only; temporary role and policy removed on close.',
      nativeRehearsal:'tests/j4-restore-identity.test.mjs',nativeRehearsalSHA256:sourcePins['tests/j4-restore-identity.test.mjs'],
      identityCloseOrder:['drain file requests','close restore read window','stop Stock Storage','stop GoTrue and PostgREST','disable login roles','clear sessions','observe closure'],
      assetService:'scripts/j4/restore-asset-service.mjs',assetServiceSHA256:sourcePins['scripts/j4/restore-asset-service.mjs'],
      nativeStorage:'lib/assets/native-storage.node.mjs',nativeStorageSHA256:sourcePins['lib/assets/native-storage.node.mjs'],
      bytesSource:'scripts/j4/file-backup.mjs',bytesSHA256:sourcePins['scripts/j4/file-backup.mjs'],
      databaseTarget:'scripts/j1-a/target.mjs',databaseTargetSHA256:sourcePins['scripts/j1-a/target.mjs'],
      target:'restore only',windowSeconds:120,authority:'Fresh exact Owner/SID/Grant/proof/generation; matching catalog and byte witnesses.',
      catalogRpc:'site_api.j4_restored_catalog()',content:'Versioned Stock Storage GET via Users Worker',browserStaticCeiling:320},
    restoredContent:'Old upload Session, Permit and source XIDs stay historical. The restored Owner must satisfy a newly issued and independently closed read authority.',
  }:{
    source:'scripts/j3/text-window.mjs',sha256:sourcePins['scripts/j3/text-window.mjs'],rpc:textRpcSignatures,
    nativeFoundation:{source:'scripts/j3/native-driver.mjs',sha256:sourcePins['scripts/j3/native-driver.mjs']},
    setupSiteKeys:{alice:randomUUID(),bob:randomUUID()},
    runProgram:{source:'scripts/j3/program.mjs',sha256:sourcePins['scripts/j3/program.mjs']},
    browserFlow:{source:'scripts/j3/browser-flow.mjs',sha256:sourcePins['scripts/j3/browser-flow.mjs']},
    browserWrites:{source:'scripts/j3/browser-writes.mjs',sha256:sourcePins['scripts/j3/browser-writes.mjs'],
      commands:'One successful profile form save per Owner, one stale Chrome tab on Alice. Capture original request before dispatch and verify independent receipt.'},
    browserSessions:'Two prepared Owner Sessions, then one browser form login per Owner. Confirm native logout before removing stale Grant; mint only a scoped replacement for a new bound SID.',
    receiptObservation:{source:'scripts/j3/observe-receipts.mjs',sha256:sourcePins['scripts/j3/observe-receipts.mjs']},
    order:['closed schema-cache exposure','bound owner and grant probe','timed text window','close and revoke','drain services','clear sessions','independent observation'],
    beforeOpen:'Bind exact cluster fingerprint, two existing Owner/Site pairs, matching live sessions, Grant and issuance proof.',
  },
};
const binding={version:1,profile,run,scope:files?j4Scope:'J3-OWNER-TEXT-AND-PRIVATE-PREVIEW',
  sourceHead:native.binding.head,main:native.binding.baseline,worker:{...native.binding.worker,...built},workerFiles:native.workerFiles,
  workerRuntime:native.binding.workerRuntime,lockfile:native.binding.lockfile,tools:native.binding.tools,browser,
  sql:{installationPlan:plan.sha256,entries:sql,executionOrder:sql.map(entry=>entry.id),m7:plan.manifest.originalM7,
    selectedSql:sha256(JSON.stringify(sql)),transportPatches:{
      source:closedTransport(native.sql.entries,run,targets.source.unixSocketDirectory),
      ...(files?{restore:closedTransport(native.sql.entries,run,targets.restore.unixSocketDirectory,'restore')}:{})
    }},
  ...(files?{storage:{...stockStorageInputs(config.storageSource).binding,environment:{TENANT_ID:run,GLOBAL_S3_BUCKET:run,
      TUS_USE_FILE_VERSION_SEPARATOR:'false',STORAGE_BACKEND:'file'}},backupTools:recoveryTools(native.binding.tools.psql)}:
    {storage:{version:'1.98.0',disposition:'BASELINE_ONLY_NO_STORAGE_PROCESS'}}),
  sourcePins,targets,...(files?{
    runInputs,node:native.binding.node,workerd:native.binding.workerd,packages:native.binding.packages,
    config:{path:join(directory,'inputs-recovery.json'),sha256:sha256(checkedFile(join(directory,'inputs-recovery.json')))},
    safariDownloadDirectory:join(app,'.runtime/s3-s4-joint/J4',run,'downloads'),
  }:{}),authority:futureAuthority,scenario,disk:{startupGiB:startup,operatingGiB:6},
  approval:{fields:['authorization','scope','bindingSHA','run','expiresAt',files?'runInputsSHA':'siteKeys'],
    authorization:files?j4Authorization:'APPROVED_TO_START_ONE_LOCAL_REAL_'+profile},
  readiness:files?j4Ready:'INSPECT_ONLY_PENDING_EXECUTION_PREFLIGHT'};
const result={binding,bindingSHA:sha256(JSON.stringify(binding)),realRun:'NOT_RUN'};
process.stdout.write(JSON.stringify(result,null,2)+'\n');
