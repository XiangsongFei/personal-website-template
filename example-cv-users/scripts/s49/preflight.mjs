import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../',import.meta.url));
const archivalText = '/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/supplement/s37-independent/historical/supabase/candidates/s36-text-only/01-text-publication.sql';
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const sql = [
  ...readdirSync(resolve(root,'supabase/migrations')).filter(path=>path.endsWith('.sql')).sort().map(path=>'supabase/migrations/'+path),
  ...readdirSync(resolve(root,'supabase/candidates/s47')).filter(path=>path.endsWith('.sql')).sort().map(path=>'supabase/candidates/s47/'+path),
  'supabase/candidates/s49/01-private-assets-closed.sql',
].map(path=>({path,sha256:hash(resolve(root,path))}));
const nativeCandidate='supabase/candidates/s49/02-native-binding-review.sql';
sql.push({path:nativeCandidate,sha256:hash(resolve(root,nativeCandidate)),status:'review-only'});
sql.splice(7,0,{path:'archived s36-text-only/01-text-publication.sql',sha256:hash(archivalText)});

const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const budget = {
  businessMinutes:20,
  totalProtectedHttp:240, closeAndOriginalKeyReserve:40,
  operationEntrances:14, storageCreates:6, storageOwnerReadsAndVerifierReads:32,
  originalKeyReads:12, independentSqlObservations:28, passwordLogins:4,
  shortGrants:4, workerPermits:6, generations:1, cloudCostUsd:0,
};
const componentPath=resolve(root,'.runtime/s4-9/closed-storage-component/receipt.json');
const component=existsSync(componentPath)?JSON.parse(readFileSync(componentPath,'utf8')):undefined;
const componentVerified=component?.result==='STORAGE_COMPONENT_CLOSED_PASS'&&component.health===200&&
  component.db?.objects===0&&component.db.buckets===0&&component.protectedHttp===0&&
  component.objectCreates===0&&component.businessGateOpened===false&&
  component.storageExited&&component.databaseStopped&&component.listenerClosed&&component.temporaryRootRemoved;
const missing = [
  'Exact formal run target and Storage launch binding',
  'Exact reviewed S3.5 SQL/role manifest for this target',
  'Same-run Owner, delegated Worker, Grant and Permit binding for all three commands',
  'Native request/role/version correlation for authenticated create, verify and owner read',
  'Authoritative adapter repository, original-key observation and independent close wiring',
];
const state = {
  mode:'offline-preflight',
  head:git('rev-parse','HEAD'),
  clean:git('status','--porcelain')==='',
  node:process.version,
  workerEntrySha256:hash(resolve(root,'dist/server/index.js')),
  sql,
  budget,
  gate:'BLOCKED_UNBOUND',
  missing,
  formalRunsStarted:0,
  closedStorageComponent:componentVerified?{
    sourceCommit:component.upstream,storageRelease:component.storageRelease,node:component.node,
    postgres:component.postgres,storageEntrySha256:component.storageEntrySha256,receiptSha256:hash(componentPath),
  }:null,
};
process.stdout.write(JSON.stringify(state,null,2)+'\n');
