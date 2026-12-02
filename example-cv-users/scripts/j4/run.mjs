import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {app,checkedFile,inspect,privateRoot,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {recoveryTools} from '../j2/native-recovery.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {closedTransport} from '../j3-j4/closed-transport.mjs';
import {createReceipt,privateJson} from '../shared/joint-local-candidate.mjs';
import {verifyFreshJ4Targets,verifyJ4ExecutionApproval,j4Ports} from './execution-binding.mjs';
import {j4RunPattern} from './run-inputs.mjs';
import {verifyJ4NativeEvidence} from './acceptance-evidence.mjs';
import {verifySafariDownloadDirectory} from './safari-download.mjs';

const git=args=>execFileSync('/usr/bin/git',args,{cwd:app,env:safeEnv,timeout:5000});
async function main([mode,run,approvalSHA,...rest]){
  assert.ok(mode==='--execute'&&rest.length===0&&/^[a-f0-9]{64}$/.test(approvalSHA),'J4_EXECUTE_USAGE');
  assert.match(run,j4RunPattern,'J4_EXECUTE_RUN');
  const root=join(app,'.runtime/s3-s4-joint/J4',run);
  assert.equal(realpathSync(root),root,'J4_EXECUTE_PRIVATE_ROOT');
  const owner=lstatSync(root);
  assert.ok(owner.isDirectory()&&owner.uid===process.getuid()&&!(owner.mode&0o077),'J4_EXECUTE_PRIVATE_ROOT');
  const candidate=privateJson(join(root,'candidate.json'),root);
  const approval=privateJson(join(root,'approval.json'),root,approvalSHA);
  const runInputs=verifyJ4ExecutionApproval(candidate,approval);
  const {binding}=candidate;
  assert.equal(binding.run,run,'J4_EXECUTE_APPROVAL_ROOT');
  assert.equal(existsSync(join(root,run+'.json')),false,'J4_EXECUTE_ALREADY_CONSUMED');
  verifyFreshJ4Targets(binding.targets);
  for(const port of Object.values(j4Ports))assert.ok(await portClosed(port),'J4_EXECUTE_PORT_IN_USE');
  assert.equal(binding.safariDownloadDirectory,join(root,'downloads'),'J4_EXECUTE_DOWNLOAD_ROOT');
  verifySafariDownloadDirectory(binding.safariDownloadDirectory);

  const configRoot=join(app,'.runtime/s3-s4-joint/J2');
  const configPath=join(configRoot,'inputs-recovery.json');
  assert.equal(binding.config.path,configPath,'J4_EXECUTE_CONFIG');
  const config=privateJson(configPath,configRoot,binding.config.sha256);
  assert.equal(config.text,join(privateRoot,'01-text-publication.sql'));
  assert.equal(config.outbox,join(configRoot,'02-text-outbox.sql'));
  const workerRoot=join(app,'.runtime/s3-s4-joint/J3',run+'-bound-build');
  assert.equal(binding.worker.directory,join(workerRoot,'dist'),'J4_EXECUTE_WORKER_PATH');
  assert.equal(binding.worker.log,join(workerRoot,'build.log'),'J4_EXECUTE_BUILD_LOG_PATH');
  checkedFile(binding.worker.log,binding.worker.logSHA256);
  const current=inspect(config,{workerDirectory:binding.worker.directory});
  assert.equal(current.binding.head,binding.sourceHead,'J4_EXECUTE_HEAD');
  assert.equal(git(['rev-parse','HEAD^{tree}']).toString().trim(),binding.worker.sourceTree,'J4_EXECUTE_TREE');
  const paths=git(['ls-files','-z','--','.']).toString().split('\0').filter(Boolean);
  assert.deepEqual(Object.keys(binding.sourcePins),paths,'J4_EXECUTE_SOURCE_INVENTORY');
  for(const path of paths)checkedFile(join(app,path),binding.sourcePins[path]);
  for(const key of ['node','workerd','packages','lockfile','workerRuntime','tools'])
    assert.deepEqual(current.binding[key],binding[key],'J4_EXECUTE_BINDING_'+key);
  for(const key of ['files','entry','sha256'])assert.equal(current.binding.worker[key],binding.worker[key],'J4_EXECUTE_WORKER_'+key);
  assert.deepEqual(current.workerFiles,binding.workerFiles,'J4_EXECUTE_WORKER_FILES');
  assert.deepEqual(browserInputs(binding.browser.playwright.path),binding.browser,'J4_EXECUTE_BROWSERS');
  const plan=loadInstallPlan(config);
  const entries=plan.manifest.entries;
  assert.equal(entries.length,29,'J4_EXECUTE_SQL_COUNT');
  assert.equal(plan.sha256,binding.sql.installationPlan,'J4_EXECUTE_SQL_PLAN');
  assert.equal(sha256(JSON.stringify(entries)),binding.sql.selectedSql,'J4_EXECUTE_SQL_DIGEST');
  assert.deepEqual(entries,binding.sql.entries,'J4_EXECUTE_SQL');
  assert.deepEqual(entries.map(x=>x.id),binding.sql.executionOrder,'J4_EXECUTE_SQL_ORDER');
  assert.deepEqual(plan.manifest.originalM7,binding.sql.m7,'J4_EXECUTE_M7');
  for(const label of ['source','restore']){
    const bridge=closedTransport(current.sql.entries,run,binding.targets[label].unixSocketDirectory,label);
    assert.deepEqual(bridge,binding.sql.transportPatches[label],'J4_EXECUTE_TRANSPORT');
  }
  const backup=recoveryTools(current.binding.tools.psql);
  assert.deepEqual(backup,binding.backupTools,'J4_EXECUTE_BACKUP_TOOLS');
  const stock=stockStorageInputs(config.storageSource);
  const environment={TENANT_ID:run,GLOBAL_S3_BUCKET:run,TUS_USE_FILE_VERSION_SEPARATOR:'false',STORAGE_BACKEND:'file'};
  assert.deepEqual({...stock.binding,environment},binding.storage,'J4_EXECUTE_STORAGE');
  const {runJ4NativeSequence}=await import('./native-sequence.mjs');
  const browser={evidence:join(root,'browser-evidence'),tools:binding.browser,safariDownloadDirectory:binding.safariDownloadDirectory};
  assert.equal(existsSync(browser.evidence),false,'J4_EXECUTE_EXISTING_BROWSER_EVIDENCE');
  // Use only synthetic files and prove the destination by observing Safari's real writes.
  const {runJ4RestoredBrowserFixture}=await import('../../tests/browser/j4-restored-files.mjs');
  const preflightRoot=mkdtempSync(join(root,'safari-system-preflight.'));
  const preflight=await runJ4RestoredBrowserFixture({kind:'safari',mode:'safari-system',
    artifact:binding.worker.directory,playwright:binding.browser.playwright.path,
    out:preflightRoot,safariDownloadDirectory:browser.safariDownloadDirectory});
  assert.ok(preflight.passed&&preflight.closed,'J4_EXECUTE_SAFARI_SYSTEM_PREFLIGHT');
  verifySafariDownloadDirectory(browser.safariDownloadDirectory);
  verifyFreshJ4Targets(binding.targets);
  for(const port of Object.values(j4Ports))assert.ok(await portClosed(port),'J4_EXECUTE_PREFLIGHT_PORT_IN_USE');
  verifyJ4ExecutionApproval(candidate,approval);
  const preflightReceipt=join(preflightRoot,'safari-receipt.json');
  const safariSystemPreflight={receipt:preflightReceipt,sha256:sha256(checkedFile(preflightReceipt))};
  // An exclusive receipt consumes the approval before allocating the formal targets.
  const persist=createReceipt(root,approval,approvalSHA);
  const controller=new AbortController();
  const interrupt=()=>controller.abort();
  process.on('SIGINT',interrupt);
  process.on('SIGTERM',interrupt);
  const journal=[];
  let failure;
  try{
    persist({safariSystemPreflight});
    mkdirSync(browser.evidence,{mode:0o700});
    await runJ4NativeSequence({run,runId:runInputs.sourceRunId,siteKeys:runInputs.siteKeys,runInputs,config,
      tools:{...current.binding.tools,...backup},stock,artifact:binding.worker.directory,browser,
      sourceFileRun:true,restoreRun:true,privateText:true,signal:controller.signal,
      record(change){journal.push(structuredClone(change));persist({journal});}});
    verifyJ4NativeEvidence(journal,runInputs);
  }catch(error){
    failure=error;
    const assertion=typeof error.message==='string'?error.message.split('\n',1)[0]:'';
    persist({failure:{type:error.name,code:error.code??null,assertion:/^[A-Z_]{5,80}$/.test(assertion)?assertion:null}});
  }finally{
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',interrupt);
  }
  const stopped=(await Promise.all(Object.values(j4Ports).map(port=>portClosed(port)))).every(Boolean);
  const dirsCleared=Object.values(binding.targets).every(target=>!existsSync(target.root));
  const systemFilesCleared=readdirSync(binding.safariDownloadDirectory).length===0;
  const sourceCleared=!journal.some(row=>row.sourceStarted)||journal.some(row=>row.sourceClosed?.verified);
  const restoreCleared=!journal.some(row=>row.restoreStarted)||journal.some(row=>row.restoreClosed?.verified);
  const bindingsCleared=sourceCleared&&restoreCleared;
  const clean=stopped&&dirsCleared&&systemFilesCleared&&bindingsCleared;
  const unknown=journal.some(x=>[x.qualificationFailure?.state,x.writeReconciliation?.state,x.projectStop?.outcome,
    x.restoreAttempt?.state].includes('UNKNOWN'));
  const success=!failure&&!controller.signal.aborted&&!unknown;
  const outcome=!clean?(unknown?'UNKNOWN_CLEANUP_UNVERIFIED':'CLEANUP_UNVERIFIED'):
    success?'J4_NATIVE_PASS_CLEANED':unknown?'UNKNOWN_CLEANED':'STOPPED_AND_CLEANED';
  persist({endedAt:new Date().toISOString(),outcome,safeShutdown:{stopped,dirsCleared,systemFilesCleared,bindingsCleared}});
  process.stdout.write(outcome+'\n');
  if(outcome!=='J4_NATIVE_PASS_CLEANED')process.exitCode=1;
}

main(process.argv.slice(2)).catch(error=>{
  process.stderr.write((/^J4_[A-Z_]+$/.test(error.message)?error.message:'J4_EXECUTE_STOP')+'\n');
  process.exitCode=1;
});
