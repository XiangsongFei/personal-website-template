import assert from 'node:assert/strict';
import {lstatSync,mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createBoundBuildDirectory} from '../scripts/j3-j4/artifact.mjs';

for(const profile of ['j3','j4']){
  test(profile+' creates its private build directories on a fresh acceptance workspace',t=>{
    const workspace=mkdtempSync(join(realpathSync(tmpdir()),'ecv-joint-artifact-'));
    t.after(()=>rmSync(workspace,{recursive:true,force:true}));
    const joint=join(workspace,'.runtime','s3-s4-joint');
    mkdirSync(join(joint,'J2'),{mode:0o700,recursive:true});
    const run=profile+'-'+'1'.repeat(16);
    const root=createBoundBuildDirectory(run,workspace);
    assert.equal(root,join(joint,'J3',run+'-bound-build'));
    assert.equal(lstatSync(join(joint,'J3')).mode&0o777,0o700);
    assert.equal(lstatSync(root).mode&0o777,0o700);
    assert.throws(()=>createBoundBuildDirectory(run,workspace),{code:'EEXIST'});
  });
}
