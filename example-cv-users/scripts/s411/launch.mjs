import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,copyFileSync,mkdirSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {publicationTargets,verifyPublicationInputs,verifyReauthorizedPublication} from './preflight.mjs';

const [project,rehearsalPath]=process.argv.slice(2);
assert.ok(publicationTargets.runs.includes(project)&&rehearsalPath);
const inventory=verifyPublicationInputs(project);
assert.ok(inventory.worktreeClean);
const rehearsal=JSON.parse(readFileSync(realpathSync(rehearsalPath),'utf8'));
assert.equal(rehearsal.kind,'S411_FULL_DRIVER_OFFLINE');
assert.equal(rehearsal.passed,true);
assert.equal(rehearsal.realWrites,0);
assert.equal(rehearsal.sourceHead,inventory.sourceHead);
assert.equal(rehearsal.buildSHA256,inventory.buildSHA256);
assert.deepEqual(rehearsal.browsers,['chrome','safari']);

const runtimeDir=realpathSync('.runtime/s4-11');
verifyReauthorizedPublication(project,runtimeDir);
const stage=join(runtimeDir,project);
mkdirSync(stage,{mode:0o700});
const build=join(stage,'build');
mkdirSync(build,{mode:0o700});
const auth=inventory.services.find(service=>service.version==='v2.198.0');
assert.ok(auth);
copyFileSync(auth.path,join(build,'auth'));
chmodSync(join(build,'auth'),0o700);
execFileSync('/usr/bin/tar',['-xzf',inventory.authArchive.path,'migrations'],{
  cwd:build,env:{PATH:'/usr/bin:/bin'},timeout:15_000,stdio:'pipe',
});
copyFileSync(rehearsalPath,join(stage,'rehearsal.json'));
chmodSync(join(stage,'rehearsal.json'),0o600);
const child=spawn(process.execPath,['scripts/s47/run-introduction.mjs','--publication',project],{stdio:'inherit'});
const forward=signal=>child.kill(signal);
process.on('SIGINT',forward);
process.on('SIGTERM',forward);
try{
  const [status,signal]=await once(child,'exit');
  if(signal||status!==0)process.exitCode=status??1;
}finally{
  process.off('SIGINT',forward);
  process.off('SIGTERM',forward);
}
