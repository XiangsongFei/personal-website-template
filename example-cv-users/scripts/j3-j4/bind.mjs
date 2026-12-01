import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,readdirSync,realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename,dirname,join} from 'node:path';
import {app,checkedFile,freeGiB,inspect,privateRoot,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {issuer,project} from '../j1-a/sql.mjs';
import {buildFromCommit} from './artifact.mjs';
import {textRpcSignatures} from '../j3/text-window.mjs';
import {closedTransport} from './closed-transport.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {recoveryTools} from '../j2/native-recovery.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {privateJson} from '../shared/joint-local-candidate.mjs';
import {acceptancePlan} from './plan.mjs';

const [mode,profile,run,playwright]=process.argv.slice(2);
assert.ok(mode==='--inspect'&&process.argv.length===6&&['J3','J4'].includes(profile),'JOINT_ACCEPTANCE_INSPECT_ONLY');
const files=profile==='J4';
assert.match(run,new RegExp('^'+profile.toLowerCase()+'-[a-f0-9]{16}$'),'JOINT_ACCEPTANCE_RUN');
const directory=join(app,'.runtime/s3-s4-joint/J2');
const config=privateJson(join(directory,'inputs-recovery.json'),directory);
assert.equal(config.text,join(privateRoot,'01-text-publication.sql'));
assert.equal(config.outbox,join(directory,'02-text-outbox.sql'));
const plan=loadInstallPlan(config);
assert.equal(plan.sha256,'232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5');
const sql=files?plan.manifest.entries:plan.manifest.entries.slice(0,12);
assert.equal(files?29:12,sql.length);
const scenario=acceptancePlan(profile);
const ports=files?{worker:19441,auth:19442,storage:19443,safari:19444,postgresSocket:55474}:
  {worker:19341,auth:19342,safari:19343,postgresSocket:55473};
function target(label){
  const root='/private/tmp/ecv-'+run+(label==='source'?'':'-restore');
  assert.equal(existsSync(root),false,'JOINT_ACCEPTANCE_TARGET_EXISTS');
  return {root,marker:label==='source'?run:run+'-restore',postgresData:join(root,'pg'),unixSocketDirectory:join(root,'pgsock'),
    postgrestSocket:join(root,'rest.sock'),storageData:files?join(root,'objects'):undefined,
    host:'127.0.0.1',ports,pgTcpListen:false};
}
const startup=files?10:8;
assert.ok(freeGiB(app)>=startup&&freeGiB('/private/tmp')>=startup,'JOINT_ACCEPTANCE_DISK_FLOOR');
const targets=files?{source:target('source'),restore:target('restore'),
  backup:{root:'/private/tmp/ecv-'+run+'-backup',objects:'/private/tmp/ecv-'+run+'-backup/objects'}}:{source:target('source') };
if(files)assert.equal(existsSync(targets.backup.root),false,'JOINT_ACCEPTANCE_BACKUP_EXISTS');
const playwrightEntry=realpathSync(playwright);
const requirePlaywright=createRequire(playwrightEntry);
const browserPackagePins=Object.fromEntries(['playwright','playwright-core'].map(name=>{
  const packageJson=realpathSync(requirePlaywright.resolve(name+'/package.json'));
  const directory=dirname(packageJson);
  const info=JSON.parse(checkedFile(packageJson));
  assert.equal(info.name,name,'JOINT_PLAYWRIGHT_PACKAGE');
  assert.ok(name!=='playwright'||dirname(playwrightEntry)===directory&&basename(playwrightEntry)==='index.mjs',
    'JOINT_PLAYWRIGHT_ENTRY');
  const files=Object.fromEntries(readdirSync(directory,{recursive:true,withFileTypes:true})
    .filter(entry=>!entry.isDirectory()).map(entry=>join(entry.parentPath,entry.name).slice(directory.length+1))
    .sort().map(path=>[path,sha256(checkedFile(join(directory,path)))]));
  return [name,{directory,version:info.version,count:Object.keys(files).length,sha256:sha256(JSON.stringify(files))}];
}));
const browser = {playwright:{path:playwrightEntry,packages:browserPackagePins},
  chrome:{path:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',version:execFileSync(
    '/usr/libexec/PlistBuddy',['-c','Print :CFBundleShortVersionString','/Applications/Google Chrome.app/Contents/Info.plist'],
    {encoding:'utf8',env:safeEnv,timeout:5000}).trim()},
  safari:{path:'/usr/bin/safaridriver',version:execFileSync('/usr/bin/safaridriver',['--version'],
    {encoding:'utf8',env:safeEnv,timeout:5000}).trim()}};
const appPaths=execFileSync('/usr/bin/git',['ls-files','-z','--','.'],{cwd:app,env:safeEnv,timeout:5000})
  .toString().split('\0').filter(Boolean);
const sourcePins=Object.fromEntries(appPaths.map(path=>[path,sha256(checkedFile(join(app,path)))]));
const built=buildFromCommit(run);
const native=inspect(config,{workerDirectory:built.directory});
assert.equal(native.binding.head,built.sourceHead,'JOINT_WORKER_SOURCE_CHANGED');
const futureAuthority={
  authIssuer:issuer,project,
  identities:['alice','bob',...(files?['delegated-storage-worker']:[])].map(name=>({name,email:run+'-'+name+'@example.invalid'})),
  sessions:'Issue short-lived local GoTrue tokens; bind exact UID, SID, Owner, site, role and Grant in private pre-open witness; no external Auth.',
  grants:'Business only, exact site and session; no history, publish, PDF share, Outbox or AI.',
  expectedC2:'J2_C1 FOUNDATION proves DB metadata only. J2_C2 remains NOT_RUN.',
  qualification:files?{
    beforeOpen:'Bind source run UUID, both Owners, Storage Worker, exact issued proof and generation on the local database.',
    recoveryObservation:{source:'scripts/j4/catalog-recovery.mjs',sha256:sourcePins['scripts/j4/catalog-recovery.mjs']},
    restoredContent:'Existing native read still requires the original upload Session/Permit and committed command XIDs. New read authority is required on the restore cluster.',
  }:{
    source:'scripts/j3/text-window.mjs',sha256:sourcePins['scripts/j3/text-window.mjs'],rpc:textRpcSignatures,
    nativeFoundation:{source:'scripts/j3/native-driver.mjs',sha256:sourcePins['scripts/j3/native-driver.mjs']},
    setupSiteKeys:{alice:randomUUID(),bob:randomUUID()},
    runProgram:{source:'scripts/j3/program.mjs',sha256:sourcePins['scripts/j3/program.mjs']},
    receiptObservation:{source:'scripts/j3/observe-receipts.mjs',sha256:sourcePins['scripts/j3/observe-receipts.mjs']},
    order:['closed schema-cache exposure','bound owner and grant probe','timed text window','close and revoke','drain services','clear sessions','independent observation'],
    beforeOpen:'Bind exact cluster fingerprint, two existing Owner/Site pairs, matching live sessions, Grant and issuance proof.',
  },
};
const binding={version:1,profile,run,scope:files?'J4-PRIVATE-NATIVE-FILES-AND-BYTE-RESTORE':'J3-OWNER-TEXT-AND-PRIVATE-PREVIEW',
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
  sourcePins,targets,authority:futureAuthority,scenario,disk:{startupGiB:startup,operatingGiB:6},
  approval:{fields:['authorization','scope','bindingSHA','run','expiresAt',...(files?[]:['siteKeys'])],authorization:'APPROVED_TO_START_ONE_LOCAL_REAL_'+profile},
  readiness:'INSPECT_ONLY_PENDING_EXECUTION_PREFLIGHT'};
const result={binding,bindingSHA:sha256(JSON.stringify(binding)),realRun:'NOT_RUN'};
process.stdout.write(JSON.stringify(result,null,2)+'\n');
