import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {app,checkedFile,nativeBinaries} from '../j1-a/inputs.mjs';
import {runJ2NativeBusinessScene} from '../j2/joint-business-scene.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {j5SceneBuild} from '../j5/scene-build.mjs';
import {privateJson} from '../shared/joint-local-candidate.mjs';
import {mediaInputs,mediaProfile,mediaRun} from './media-execution-binding.mjs';
import {verifyMediaApproval} from './media-preauthorization.mjs';
import {openJ6BJournal} from './media-scene-evidence.mjs';
import {runJ7NativeLedgerScene} from '../j7/native-ledger-scene.mjs';
import {createJ6BSceneMeter} from './media-scene-budget.mjs';
import {runJ6CNativeScene} from './native-share-scene.mjs';
import {runJ6BScene} from './native-media-scene.mjs';

const {run,directory,mode,build,expectedStock,safariDownloadDirectory,expectedRecoveryTools,approvalSHA}=JSON.parse(readFileSync(0,'utf8'));
assert.match(run,mediaRun);
const profile=mediaProfile(run);
const snapshot=dirname(app);
assert.equal(dirname(snapshot),directory,'J6_B_STAGED_LOCATION');
assert.match(basename(snapshot),/^frozen-execution\.[A-Za-z0-9]+$/);
if(mode==='FORMAL'){
  const approval=privateJson(join(directory,'approval.json'),directory,approvalSHA);
  const candidate=privateJson(join(directory,'candidate.json'),directory);
  const ledger=verifyMediaApproval(candidate,approval,dirname(directory));
  const active=privateJson(join(ledger,'formal-active.json'),ledger);
  const claim=privateJson(join(ledger,profile.ledger+'-0'+approval.attempt+'.claim.json'),ledger);
  assert.deepEqual(active,claim,'J6_B_STAGED_LEDGER');
  const receipt=privateJson(join(directory,run+'.json'),directory);
  assert.equal(receipt.controllerPid,process.ppid);
  assert.equal(receipt.outcome,'IN_PROGRESS');
  assert.equal(receipt.run,run);
  assert.equal(receipt.approvalSHA,approvalSHA);
  assert.equal(claim.approvalSHA,approvalSHA);
  assert.equal(claim.attempt,approval.attempt);
  assert.equal(claim.authorizationSource,approval.authoritySource);
  assert.equal(claim.run,run);
  assert.equal(receipt.bindingSHA,candidate.bindingSHA);
  assert.deepEqual(await mediaInputs(run),candidate.binding.inputs);
  assert.deepEqual(build,{sourceHead:candidate.binding.sourceHead,...candidate.binding.pinnedRuntime.worker});
  assert.deepEqual(expectedStock,candidate.binding.stock);
  assert.equal(safariDownloadDirectory,candidate.binding.safariDownloadDirectory);
  assert.deepEqual(expectedRecoveryTools,candidate.binding.recoveryTools);
}else{
  assert.equal(mode,'DEVELOPMENT');
  assert.ok(approvalSHA===undefined&&basename(directory).includes('.development.'));
}
const controller=new AbortController();
const stop=()=>controller.abort();
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
let journal;
try{
  const artifact=join(snapshot,'dist');
  assert.deepEqual(j5SceneBuild(artifact,build.sourceHead),build);
  const {binding:prior}=JSON.parse(checkedFile(join(snapshot,'services.json')));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(prior.tools).map(([name,tool])=>[name,tool.path])));
  const stock=stockStorageInputs(prior.storage.source);
  assert.deepEqual(stock.binding,expectedStock);
  journal=openJ6BJournal(directory,run);
  journal.record('build',{build,mode});
  const scene={run,tools,stock,candidateBase:join(snapshot,'foundation'),artifact,record:journal.record,signal:controller.signal};
  if(profile.j2){
    await runJ2NativeBusinessScene({run,priorConfig:join(snapshot,'services.json'),candidateBase:scene.candidateBase,
      directory,artifact,signal:scene.signal,formalRecord:scene.record,expectedRecoveryTools});
  }else if(profile.j7){
    const meter=createJ6BSceneMeter({signal:scene.signal,budget:profile.budgets,stage:'J7'});
    await runJ7NativeLedgerScene({run,priorConfig:join(snapshot,'services.json'),candidateBase:scene.candidateBase,
      evidenceDirectory:directory,artifact,nativeBrowsers:true,signal:scene.signal,formalRecord:scene.record,formalMeter:meter});
    assert.equal(meter.fault(),undefined,'J7_STAGED_METER_FAULT');
  }else if(profile.share){
    const meter=createJ6BSceneMeter({signal:scene.signal,budget:profile.budgets,stage:'J6_C'});
    await runJ6CNativeScene({...scene,browserBinding:prior.browser,evidenceDirectory:directory,safariDownloadDirectory,
      charge:meter.take,freeze:meter.freeze,meter});
    assert.equal(meter.fault(),undefined,'J6_C_STAGED_METER_FAULT');
  }else await runJ6BScene(scene);
  controller.signal.throwIfAborted();
}catch(error){
  const reason=/^(?:J6_(?:B|C|MEDIA)|J7)_[A-Z0-9_]+$/.test(error.message)?error.message:'J6_B_STAGED_STOP';
  journal?.record('staged-failure',{reason});
  process.stderr.write(reason+'\n');
  process.exitCode=1;
}finally{
  journal?.close();
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
}
