import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {app,checkedFile,nativeBinaries,sha256} from '../j1-a/inputs.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {j5SceneBuild} from '../j5/scene-build.mjs';
import {privateJson} from '../shared/joint-local-candidate.mjs';
import {verifyJ6Approval} from './execution-binding.mjs';
import {runJ6Scene} from './native-scene.mjs';
import {checkJ6PrivateDirectory} from './scene-evidence.mjs';
import {j6SceneInputs} from './scene-inputs.mjs';

const {run,directory,mode,build,expectedStock,approvalSHA}=JSON.parse(readFileSync(0,'utf8'));
const snapshot=dirname(app);
assert.equal(dirname(snapshot),directory,'J6_A_STAGED_LOCATION');
assert.match(basename(snapshot),/^frozen-execution\.[A-Za-z0-9]+$/);
checkJ6PrivateDirectory(directory);
checkJ6PrivateDirectory(snapshot);
assert.ok(['DEVELOPMENT','FORMAL'].includes(mode));
const inputs=j6SceneInputs(run);
if(mode==='FORMAL'){
  const approval=privateJson(join(directory,'approval.json'),directory,approvalSHA);
  const candidate=privateJson(join(directory,'candidate.json'),directory);
  verifyJ6Approval(candidate,approval);
  const receipt=privateJson(join(directory,run+'.json'),directory);
  assert.equal(receipt.controllerPid,process.ppid);
  assert.equal(receipt.outcome,'IN_PROGRESS');
  assert.equal(receipt.run,run);
  assert.equal(receipt.approvalSHA,approvalSHA);
  assert.equal(receipt.bindingSHA,candidate.bindingSHA);
  assert.deepEqual(candidate.binding.inputs,inputs);
  assert.deepEqual({sourceHead:candidate.binding.sourceHead,...candidate.binding.pinnedRuntime.worker},build);
  assert.deepEqual(expectedStock,candidate.binding.stock);
}else{
  assert.equal(approvalSHA,undefined);
  assert.ok(basename(directory).includes('.development.'));
}

const controller=new AbortController();
const stop=()=>controller.abort();
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try{
  const artifact=join(snapshot,'dist');
  assert.deepEqual(j5SceneBuild(artifact,build.sourceHead),build);
  const {binding:prior}=JSON.parse(checkedFile(join(snapshot,'services.json')));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(prior.tools).map(([name,tool])=>[name,tool.path])));
  const stock=stockStorageInputs(prior.storage.source);
  assert.deepEqual(stock.binding,expectedStock);
  const browser=browserInputs(prior.browser.playwright.path);
  assert.deepEqual(browser,prior.browser);
  await runJ6Scene({run,directory,inputs,mode,build,artifact,tools,stock,browser,
    candidateBase:join(snapshot,'foundation'),signal:controller.signal});
  controller.signal.throwIfAborted();
}catch(error){
  process.stderr.write((/^J6_A_[A-Z0-9_]+$/.test(error.message)?error.message:'J6_A_STAGED_STOP')+'\n');
  process.exitCode=1;
}finally{
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
}
