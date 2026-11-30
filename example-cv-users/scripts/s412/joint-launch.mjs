import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {previewBuildSHA} from '../s48/binding.mjs';
import {checkJointPlan,jointRun,targetedRun} from './joint-budget.mjs';
import {sqlPath,verifyJointPreflight} from './native-acceptance.mjs';

const command=process.argv[2];
assert.ok(['--check','--run'].includes(command));
const run=process.argv[3]??jointRun;
assert.ok([jointRun,targetedRun].includes(run)&&process.argv.length<=4);
const env={PATH:'/usr/bin:/bin',LC_ALL:'C'};
const execute=(binary,args,options={})=>execFileSync(binary,args,{env,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe'],...options}).trim();
const git=(...args)=>execute('/usr/bin/git',args);
const sha=value=>createHash('sha256').update(value).digest('hex');
const head=git('rev-parse','HEAD');
assert.equal(git('rev-parse','origin/main'),'05f94be89c349ae0772f5fd7b846b1f1d2d30723');
assert.equal(git('branch','--show-current'),'codex/s4-12-ai-assistant');
git('merge-base','--is-ancestor','5b8a09af504d1db7c8fbc4b812c7a866ad64b60a',head);
assert.equal(git('status','--porcelain'),'');
const authMaterial=realpathSync('../../s4-9-private-assets-storage-20261129/example-cv-users/.runtime/s4-9/storage-source-v1.98.0/toolchain/gotrue');
const paths={
  postgres:'/private/var/tmp/ecv-s37-pg-build.mjCv9PFm/installed/bin/postgres',
  postgrest:realpathSync('../../s35-hosted-acceptance-20261122-58ae9ac7/example-cv-users/.runtime/s37-b-chain-20261126/postgrest'),
  auth:join(authMaterial,'auth'),
};
const binary=Object.entries({
  postgres:['--version','postgres (PostgreSQL) 17.12','c01cdac17d86c454bbf87f434133676792686a5d1614000142872d1f36dedde0'],
  postgrest:['--version','PostgREST 16.6','458c268cd6099659e9ef985520d857000b5c99f5f9076e31a7dc8acfe70dbe92'],
  auth:['version','v2.198.0','0d9fed811548b67c45b6a97306ca4eefcb6714011e5294c836e8abdaacfaeda1'],
}).map(([name,[arg,version,digest]])=>{
  assert.equal(execute(paths[name],[arg]),version);
  assert.equal(sha(readFileSync(paths[name])),digest);
  return {name,version,sha256:digest};
});
const archive=join(authMaterial,'auth.tar.gz');
const archiveSha=sha(readFileSync(archive));
assert.equal(archiveSha,'c28c3d67476cf1a76b0bff40fe8b839cbb8a68cc81d7b135a18c1081de3c6ba8');
for(const path of ['/usr/bin/safaridriver','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',process.env.S47_PLAYWRIGHT_MODULE])
  assert.ok(path&&existsSync(path),'Missing browser runtime');
const files={
  'package-lock.json':null, [sqlPath]:null, 'scripts/s47/run-introduction.mjs':null,
  'scripts/s412/native-acceptance.mjs':null,'scripts/s412/joint-budget.mjs':null,'scripts/s412/joint-rehearsal.mjs':null,
  ...(run===targetedRun?{'scripts/s49/browser.mjs':null,'tests/fixtures/ai-assistant.mjs':null}:{}),
  'supabase/candidates/s49/01-private-assets-closed.sql':null,'supabase/candidates/s49/02-native-binding-review.sql':null,
  'supabase/candidates/s410/01-owner-history-read.sql':null,
  'supabase/candidates/s47/01-resume-text.sql':null,'supabase/candidates/s47/02-repeatable-text.sql':null,
  'supabase/candidates/s47/03-introduction-receipt.sql':null,
};
for(const path of Object.keys(files))files[path]=sha(readFileSync(path));
const build=previewBuildSHA();
const inventory={run,sourceHead:head,buildSHA256:build,binary,archiveSha,files,budget:checkJointPlan(run),
  nativeRunsBeforeLaunch:0,externalAI:0,cloudCost:0,target:{database:'ecv_s49_r02',listener:'local sockets only',owners:2}};
const root=realpathSync('.runtime/s4-12');
const rehearsalPath=join(root,run===targetedRun?'joint-targeted-rehearsal':'joint-rehearsal','rehearsal.json');
const rehearsal=JSON.parse(readFileSync(rehearsalPath,'utf8'));
assert.equal(rehearsal.sourceHead,head);
assert.equal(rehearsal.buildSHA256,build);
assert.deepEqual(rehearsal.browsers,['chrome','safari']);
assert.ok(rehearsal.complete&&rehearsal.nativeRuns===0&&rehearsal.externalCalls===0);
if(run===targetedRun)assert.equal(rehearsal.targeted,true);
if(command==='--check'){
  console.log(JSON.stringify(inventory,null,2));
  process.exit(0);
}
const stage=join(root,run);
mkdirSync(stage,{mode:0o700});
const authBuild=join(stage,'build');
mkdirSync(authBuild,{mode:0o700});
copyFileSync(paths.auth,join(authBuild,'auth'));
chmodSync(join(authBuild,'auth'),0o700);
execute('/usr/bin/tar',['-xzf',archive,'migrations'],{cwd:authBuild});
copyFileSync(rehearsalPath,join(stage,'rehearsal.json'));
writeFileSync(join(stage,'preflight.json'),JSON.stringify(inventory,null,2)+'\n',{flag:'wx',mode:0o600});
verifyJointPreflight(stage,head,build,run);
const child=spawn(process.execPath,['scripts/s47/run-introduction.mjs','--ai-joint',run],{stdio:'inherit'});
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
