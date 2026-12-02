import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {app} from '../j1-a/inputs.mjs';
import {runJ5NativeScene} from './native-scene.mjs';

const {run,directory,sourceHead}=JSON.parse(readFileSync(0,'utf8'));
const frozen=dirname(app);
assert.equal(dirname(frozen),directory,'J5_STAGED_RUN_ROOT');
assert.match(basename(frozen),/^frozen-execution\.[A-Za-z0-9]{6}$/,'J5_STAGED_RUN_LOCATION');
assert.equal(app,join(frozen,'app'),'J5_STAGED_RUN_LOCATION');
const controller=new AbortController();
const stop=()=>controller.abort();
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try{
  const result=await runJ5NativeScene({run,directory,pinnedHead:sourceHead,nativeBrowsers:true,
    priorConfig:join(frozen,'services.json'),candidateBase:join(frozen,'foundation'),
    artifact:join(frozen,'dist'),signal:controller.signal});
  assert.ok(result.removed&&!controller.signal.aborted,'J5_STAGED_RUN_INCOMPLETE');
}catch(error){
  process.stderr.write((/^J5_[A-Z_]+$/.test(error.message)?error.message:'J5_STAGED_RUN_STOP')+'\n');
  process.exitCode=1;
}finally{
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
}
