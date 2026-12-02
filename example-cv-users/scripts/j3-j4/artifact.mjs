import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {closeSync,lstatSync,mkdirSync,mkdtempSync,openSync,realpathSync,renameSync,rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {app,checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';

const git = (args,options={}) => execFileSync('/usr/bin/git',args,{
  cwd:app,env:safeEnv,timeout:15000,...options,
});

export function createBoundBuildDirectory(run,workspace=app){
  assert.match(run,/^(?:j[3457]|j6-[abc]|j2-c2)-[a-f0-9]{16}$/,'JOINT_BUILD_RUN');
  assert.equal(realpathSync(workspace),workspace,'JOINT_BUILD_WORKSPACE');
  const stage=run.startsWith('j2-c2-')?'J2-C2':run.startsWith('j6-')?run.slice(0,4).toUpperCase():run.startsWith('j7-')?'J7':run.startsWith('j5-')?'J5':'J3';
  const parent=join(workspace,'.runtime/s3-s4-joint',stage);
  mkdirSync(parent,{mode:0o700,recursive:true});
  const info=lstatSync(parent);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&!(info.mode&0o077)&&realpathSync(parent)===parent,
    'JOINT_BUILD_PRIVATE_PARENT');
  const root=join(parent,run+'-bound-build');
  mkdirSync(root,{mode:0o700});
  return root;
}

export function buildFromCommit(run){
  assert.equal(process.versions.node,'24.22.1');
  assert.equal(git(['status','--porcelain','--untracked-files=normal']).toString(),'','JOINT_BUILD_DIRTY');
  const sourceHead=git(['rev-parse','HEAD']).toString().trim();
  const sourceTree=git(['rev-parse','HEAD^{tree}']).toString().trim();
  const root=createBoundBuildDirectory(run);
  const scratch=mkdtempSync(join(root,'source-'));
  const checkout=join(scratch,'checkout');
  const archive=join(scratch,'source.tar');
  const log=join(root,'build.log');
  mkdirSync(checkout,{mode:0o700});
  try {
    const tar=openSync(archive,'wx',0o600);
    try { git(['archive','--format=tar',sourceHead,'--','.'],{stdio:['ignore',tar,'inherit']}); }
    finally { closeSync(tar); }
    execFileSync('/usr/bin/tar',['-xf',archive,'-C',checkout],{env:safeEnv,timeout:15000});
    assert.deepEqual(checkedFile(join(checkout,'package-lock.json')),checkedFile(join(app,'package-lock.json')),
      'JOINT_BUILD_LOCK');
    // Clone only this worktree's installed dependencies into the unique checkout.
    execFileSync('/bin/cp',['-cR',join(app,'node_modules'),join(checkout,'node_modules')],{env:safeEnv,timeout:60000});
    const output=openSync(log,'wx',0o600);
    try {
      const task=spawnSync(process.execPath,['scripts/run.mjs','build'],{cwd:checkout,
        env:{...safeEnv,PATH:dirname(process.execPath)+':/usr/bin:/bin'},timeout:180000,
        stdio:['ignore',output,output]});
      assert.ifError(task.error);
      assert.equal(task.status,0,'JOINT_BUILD_FAILED: '+log);
    } finally { closeSync(output); }
    const directory=join(root,'dist');
    renameSync(join(checkout,'dist'),directory);
    assert.equal(git(['rev-parse','HEAD']).toString().trim(),sourceHead,'JOINT_BUILD_HEAD_CHANGED');
    return {directory,sourceHead,sourceTree,log,logSHA256:sha256(checkedFile(log))};
  } finally {
    rmSync(scratch,{recursive:true,force:true});
  }
}
