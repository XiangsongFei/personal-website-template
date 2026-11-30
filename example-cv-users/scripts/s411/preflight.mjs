import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {accessSync,constants,readFileSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {previewBuildSHA} from '../s48/binding.mjs';
import {limits,plannedPhases,preflightPublicationBudget,reserves} from './budget.mjs';

const app=fileURLToPath(new URL('../../',import.meta.url));
const parkedSources='/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/supplement/s37-independent/historical/supabase/candidates/s36-text-only';
const authMaterial=resolve(app,'../../s4-9-private-assets-storage-20261129/example-cv-users/.runtime/s4-9/storage-source-v1.98.0/toolchain/gotrue');
const isolatedBin='/private/var/tmp/ecv-s37-pg-build.mjCv9PFm/installed/bin';
const read=path=>readFileSync(path,'utf8');
const sha=value=>createHash('sha256').update(value).digest('hex');
const fileSha=path=>sha(readFileSync(path));
const localExec=(file,args)=>execFileSync(file,args,{cwd:app,encoding:'utf8',timeout:10_000,
  env:{PATH:'/usr/bin:/bin',LC_ALL:'C'},stdio:['ignore','pipe','pipe']}).trim();

export const baseline='c10cb169f6d9f5bbcdfb4030c19c16f2887e0984';
export const reauthorizedPublication=Object.freeze({
  run:'s411-publication-reauth-r01',
  base:'f9df6373a8800899d98ad203cae56b2b25afb5ea',
  prior:'s411-publication-acceptance-r01',
  priorReceiptSha256:'fb31d129e7320737f3747105a0deb55990e4a5a1798135b6f568bdec3d75e2ad',
});
const revalidation=Object.freeze({
  ...reauthorizedPublication,
  run:'s411-publication-reauth-20261130',
  previousReplay:reauthorizedPublication.run,
  previousReplayReceiptSha256:'94a56ebeabafdc92754670c7f9f471fd2a276cdc4d84cb1ac4120f1f60199242',
});
export const publicationTargets=Object.freeze({
  dependencies:'ecv_s49_r02',publication:'ecv_s411_local',
  runs:Object.freeze(['s411-publication-acceptance-r01','s411-publication-acceptance-r02',reauthorizedPublication.run,revalidation.run]),
});
export const publicationSources=Object.freeze([
  's411/01-closed-publication-basis.sql',
  's411/02-closed-publication-transaction.sql',
  's411/03-closed-publication-projection.sql',
  's411/04-closed-publication-history.sql',
]);

export function verifyReauthorizedPublication(project,runtimeDir){
  const scope=[reauthorizedPublication,revalidation].find(item=>item.run===project);
  if(!scope)return undefined;
  localExec('/usr/bin/git',['merge-base','--is-ancestor',scope.base,'HEAD']);
  const priorPath=join(runtimeDir,scope.prior,'receipt.json');
  assert.equal(fileSha(priorPath),scope.priorReceiptSha256);
  const prior=JSON.parse(read(priorPath));
  assert.equal(prior.outcome,'STOPPED_AND_CLEANED');
  assert.equal(prior.securityStop,true);
  assert.equal(prior.publicationPending?.length,1);
  assert.ok(prior.cleanup.dbDirectoryRemoved&&prior.cleanup.postgresSocketRemoved&&prior.cleanup.postgrestExited);
  assert.ok(prior.publicationClosed.publicationClosed&&prior.publicationClosed.publicAndOutboxClosed);
  assert.equal(prior.publicationClosed.activeConnections,0);
  if(scope===revalidation){
    const previousPath=join(runtimeDir,scope.previousReplay,'receipt.json');
    assert.equal(fileSha(previousPath),scope.previousReplayReceiptSha256);
    const previous=JSON.parse(read(previousPath));
    assert.equal(previous.outcome,'LOCAL_PASS_CLEANED');
    assert.ok(previous.cleanup.dbDirectoryRemoved&&previous.cleanup.postgresSocketRemoved&&previous.cleanup.postgrestExited);
    assert.ok(previous.publicationClosed.publicationClosed&&previous.publicationClosed.publicAndOutboxClosed);
    assert.equal(previous.publicationClosed.activeConnections,0);
  }
  return scope;
}

export function verifyPublicationInputs(project){
  assert.equal(realpathSync(process.cwd()),realpathSync(app),'S411_WRONG_WORKING_DIRECTORY');
  assert.equal(process.versions.node,'24.22.1');
  assert.equal(localExec('/usr/bin/git',['branch','--show-current']),'codex/s4-11-publication-and-withdrawal');
  const checkoutOriginMain=localExec('/usr/bin/git',['rev-parse','origin/main']);
  if(project===revalidation.run){
    localExec('/usr/bin/git',['merge-base','--is-ancestor',revalidation.base,checkoutOriginMain]);
    const files=localExec('/usr/bin/git',['diff','--name-only',revalidation.base,'HEAD','--','.']).split('\n');
    assert.ok(files.every(path=>[
      'example-cv-users/scripts/s411/launch.mjs',
      'example-cv-users/scripts/s411/preflight.mjs',
      'example-cv-users/scripts/s47/run-introduction.mjs',
    ].includes(path)), 'S411_APPLICATION_SOURCE_DRIFT');
  }else assert.equal(checkoutOriginMain,baseline);
  localExec('/usr/bin/git',['merge-base','--is-ancestor',baseline,'HEAD']);
  const postgres=join(isolatedBin,'postgres');
  const auth=join(authMaterial,'auth');
  const rest=realpathSync(resolve(app,'../../s35-hosted-acceptance-20261122-58ae9ac7/example-cv-users/.runtime/s37-b-chain-20261126/postgrest'));
  const authArchive=join(authMaterial,'auth.tar.gz');
  const executables=[
    [postgres,['--version'],'postgres (PostgreSQL) 17.12','c01cdac17d86c454bbf87f434133676792686a5d1614000142872d1f36dedde0'],
    [rest,['--version'],'PostgREST 16.6','458c268cd6099659e9ef985520d857000b5c99f5f9076e31a7dc8acfe70dbe92'],
    [auth,['version'],'v2.198.0','0d9fed811548b67c45b6a97306ca4eefcb6714011e5294c836e8abdaacfaeda1'],
  ];
  const services=executables.map(([path,args,version,digest])=>{
    assert.equal(fileSha(path),digest,`S411_BINARY_DRIFT ${path}`);
    assert.equal(localExec(path,args),version,`S411_BINARY_VERSION ${path}`);
    return {path,version,sha256:digest};
  });
  const archiveSha=fileSha(authArchive);
  assert.equal(archiveSha,'c28c3d67476cf1a76b0bff40fe8b839cbb8a68cc81d7b135a18c1081de3c6ba8');
  for(const browser of ['/usr/bin/safaridriver','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'])
    accessSync(browser,constants.X_OK);
  accessSync(process.env.S47_PLAYWRIGHT_MODULE,constants.R_OK);

  const frozen=JSON.parse(read('supabase/candidates/s36-a1/sources.json'));
  const sql=[];
  function bind(path,role,database,expected){
    const digest=fileSha(path);
    if(expected)assert.equal(digest,expected,`S411_SQL_DRIFT ${path}`);
    sql.push({path,role,database,sha256:digest});
  }
  const targets=publicationTargets;
  for(const item of frozen.migrations.filter(row=>row.main_tracked)){
    bind(join('supabase/migrations',item.file),'postgres','postgres',item.sha256);
  }
  const adaptation=JSON.parse(read('docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json')).m7Adaptation;
  const m7=read(join('supabase/migrations',adaptation.file));
  assert.equal(m7.split(adaptation.before).length,2);
  assert.equal(sha(m7.replace(adaptation.before,adaptation.after)),adaptation.newSha256);
  for(const item of frozen.text_sql){
    bind(join(parkedSources,item.source),'postgres',targets.dependencies,item.source_sha256);
  }
  for(const name of ['01-resume-text','02-repeatable-text','03-introduction-receipt'])
    bind('supabase/candidates/s47/'+name+'.sql','postgres',targets.dependencies);
  for(const path of ['s49/01-private-assets-closed.sql','s49/02-native-binding-review.sql','s410/01-owner-history-read.sql'])
    bind('supabase/candidates/'+path,'supabase_admin',targets.dependencies);
  for(const path of publicationSources)
    bind('supabase/candidates/'+path,'supabase_admin',targets.publication);

  return {sourceHead:localExec('/usr/bin/git',['rev-parse','HEAD']),
    worktreeClean:localExec('/usr/bin/git',['status','--porcelain'])==='',baseline,checkoutOriginMain,
    buildSHA256:previewBuildSHA(),services,authArchive:{path:authArchive,sha256:archiveSha},
    targets,sql,m7AdaptedSHA256:adaptation.newSha256,
    budget:{limits,reserves,plannedPhases,total:preflightPublicationBudget()},nativeRunsStarted:0};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(JSON.stringify(verifyPublicationInputs(process.argv[2]),null,2));
