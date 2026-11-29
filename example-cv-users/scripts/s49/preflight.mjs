import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {s49Budget as budget} from './budget.mjs';
import {s49Project} from './grant-bootstrap.mjs';
import {storageServiceAclReady} from './closed-policy-catalog.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const archivalText = '/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/supplement/s37-independent/historical/supabase/candidates/s36-text-only/01-text-publication.sql';
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const sql = [
  ...readdirSync(resolve(root,'supabase/migrations')).filter(path=>path.endsWith('.sql')).sort().map(path=>'supabase/migrations/'+path),
  ...readdirSync(resolve(root,'supabase/candidates/s47')).filter(path=>path.endsWith('.sql')).sort().map(path=>'supabase/candidates/s47/'+path),
  'supabase/candidates/s49/01-private-assets-closed.sql',
].map(path=>({path,sha256:hash(resolve(root,path))}));
const reviewedCandidates=['02-native-binding-review','03-native-storage-policy-review','04-owner-repository-review',
  '05-verifier-seal-review','06-owner-read-reference-review','07-grant-bootstrap-review'];
for(const name of reviewedCandidates){
  const path='supabase/candidates/s49/'+name+'.sql';
  sql.push({path,sha256:hash(resolve(root,path)),status:'review-only'});
}
sql.splice(7,0,{path:'archived s36-text-only/01-text-publication.sql',sha256:hash(archivalText)});
sql.push({
  path:'supabase/candidates/s49/08-private-text-bridge-review.sql',
  sha256:hash(resolve(root,'supabase/candidates/s49/08-private-text-bridge-review.sql')),
  status:'joint-candidate',
});
const {m7Adaptation}=JSON.parse(readFileSync(resolve(root,'docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json'),'utf8'));
const actualSql=sql.map(row=>{
  const file=row.path.replace(/^(?:supabase\/(?:migrations|candidates)\/|archived )/,'');
  const digest=file===m7Adaptation.file?createHash('sha256').update(
    readFileSync(resolve(root,row.path),'utf8').replace(m7Adaptation.before,m7Adaptation.after)).digest('hex'):row.sha256;
  return {file,sha256:digest};
});

const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const componentPath=resolve(root,'.runtime/s4-9/closed-storage-component/receipt.json');
const component=existsSync(componentPath)?JSON.parse(readFileSync(componentPath,'utf8')):undefined;
const componentVerified=component?.result==='STORAGE_COMPONENT_CLOSED_PASS'&&component.health===200&&
  component.db?.objects===0&&component.db.buckets===0&&component.protectedHttp===0&&
  component.objectCreates===0&&component.businessGateOpened===false&&
  component.storageExited&&component.databaseStopped&&component.listenerClosed&&component.temporaryRootRemoved;
const closedPolicyPath=resolve(root,'.runtime/s4-9/closed-storage-policies-r05/receipt.json');
const closedPolicy=existsSync(closedPolicyPath)?JSON.parse(readFileSync(closedPolicyPath,'utf8')):undefined;
const matchedClosedPolicy=closedPolicy?.result==='STORAGE_POLICY_CLOSED_PASS'&&
  closedPolicy.storagePolicyCatalog?.ownerRpcClosed===true&&closedPolicy.storagePolicyCatalog?.assetsClosed===true&&
  closedPolicy.storagePolicyCatalog?.verifierLogin===false&&closedPolicy.storagePolicyCatalog?.witnessLogin===false&&
  closedPolicy.protectedHttp===0&&closedPolicy.objectCreates===0&&!closedPolicy.businessGateOpened&&
  closedPolicy.listenerClosed&&closedPolicy.databaseStopped&&closedPolicy.storageExited&&closedPolicy.temporaryRootRemoved&&
  sql.filter(file=>/^supabase\/candidates\/s49\/0[1-6]-/.test(file.path)).every(file=>
    closedPolicy.applicationSql?.some(proof=>proof.sha256===file.sha256&&proof.file==='s49/'+file.path.split('/').at(-1)));
const closedServicesPath=resolve(root,'.runtime/s4-9/closed-grant-bootstrap-r15/receipt.json');
const closedServices=existsSync(closedServicesPath)?JSON.parse(readFileSync(closedServicesPath,'utf8')):undefined;
const matchedClosedServices=closedServices?.result==='NATIVE_GRANT_BOOTSTRAP_CLOSED_PASS'&&
  closedServices.auth?.version==='v2.198.0'&&closedServices.postgrest?.version==='16.6'&&
  closedServices.postgrest?.schema==='site_api'&&closedServices.postgrest?.login===true&&
  closedServices.postgrest?.ownerRpcOpen===false&&closedServices.postgrest?.globalBusinessOpen===false&&
  closedServices.storagePolicyCatalog?.bootstrapScopes===0&&closedServices.storagePolicyCatalog?.bootstrapContexts===0&&
  closedServices.storagePolicyCatalog?.browserCanBootstrap===false&&closedServices.storagePolicyCatalog?.authSessions===0&&
  closedServices.db?.objects===0&&closedServices.db?.buckets===0&&
  closedServices.protectedHttp===0&&closedServices.objectCreates===0&&!closedServices.businessGateOpened&&
  closedServices.closedNativeServices?.authClosed&&closedServices.closedNativeServices?.restClosed&&
  closedServices.closedNativeServices?.temporaryLoginClosed&&closedServices.storageExited&&
  closedServices.databaseStopped&&closedServices.listenerClosed&&closedServices.temporaryRootRemoved&&
  sql.filter(file=>/^supabase\/candidates\/s49\/0[1-7]-/.test(file.path)).every(file=>
    closedServices.applicationSql?.some(proof=>proof.sha256===file.sha256&&proof.file==='s49/'+file.path.split('/').at(-1)));
const bootstrapPath=resolve(root,'.runtime/s4-9/closed-grant-bootstrap-r15/receipt.json');
const bootstrap=existsSync(bootstrapPath)?JSON.parse(readFileSync(bootstrapPath,'utf8')):undefined;
const delegatedChecks=['boundCreateAllowed','ownerCreateDenied','wrongTraceDenied','overwriteDenied',
  'wrongPathDenied','pendingReadDenied','missingRegistryDenied','expiredWorkerDenied','fixturesRolledBack',
  'stockBucketAndRegistry','stockInvalidWritesDenied'];
const matchedBootstrap=bootstrap?.result==='NATIVE_GRANT_BOOTSTRAP_CLOSED_PASS'&&bootstrap.bootstrap?.stage==='restored'&&
  bootstrap.authVisibility?.active===true&&bootstrap.authVisibility?.expired===false&&
  bootstrap.authVisibility?.wrongAccount===false&&bootstrap.authVisibility?.fixturesRolledBack===true&&
  bootstrap.ownerCatalog?.validOwner===true&&bootstrap.ownerCatalog?.unboundWorkerDenied===true&&
  bootstrap.ownerCatalog?.expiredWorkerDenied===true&&bootstrap.ownerCatalog?.revokedGrantDenied===true&&
  bootstrap.ownerCatalog?.fixturesRolledBack===true&&
  bootstrap.ownerCatalog?.projectReference?.stableAfterRenameAndReorder===true&&
  bootstrap.ownerCatalog?.projectReference?.methodIdDenied===true&&
  bootstrap.ownerCatalog?.projectReference?.hiddenAfterRemoval===true&&
  bootstrap.ownerCatalog?.projectReference?.historicalReferenceRetained===true&&
  bootstrap.ownerCatalog?.originalWrites?.referenceHistoryMatched===true&&
  bootstrap.ownerCatalog?.originalWrites?.uploadWithoutNativeObjectUnconfirmed===true&&
  delegatedChecks.every(check=>bootstrap.ownerCatalog?.delegatedPolicy?.[check]===true)&&
  bootstrap.registryWitness?.effectiveRole===bootstrap.storagePolicyCatalog?.storageServiceAcl?.role&&
  bootstrap.registryWitness?.transactionStatus==='aborted'&&
  bootstrap.bucketFixture?.private===true&&bootstrap.bucketFixture?.versioning==='ENABLED'&&
  bootstrap.bucketFixture?.objects===0&&bootstrap.revoked?.closed===true&&bootstrap.revoked?.activeConnections===0&&
  bootstrap.revoked?.storagePolicyExecute===false&&bootstrap.revoked?.storageServiceAccess===false&&bootstrap.cleanupPassed===true&&
  bootstrap.protectedHttp===0&&bootstrap.objectCreates===0&&bootstrap.businessGateOpened===false&&
  bootstrap.closedNativeServices?.temporaryLoginClosed&&bootstrap.databaseStopped&&bootstrap.storageExited&&bootstrap.temporaryRootRemoved&&
  sql.filter(file=>/^supabase\/candidates\/s49\/0[1-7]-/.test(file.path)).every(file=>
    bootstrap.applicationSql?.some(proof=>proof.sha256===file.sha256&&proof.file==='s49/'+file.path.split('/').at(-1)));
const historicalPath=resolve(root,'.runtime/s4-9/s49-private-assets-acceptance-r01/receipt.json');
const historicalR01=existsSync(historicalPath)?JSON.parse(readFileSync(historicalPath,'utf8')):undefined;
const checkedR01=historicalR01?.result==='STOPPED_AND_CLEANED'&&historicalR01.caseResults?.nativePng==='UNKNOWN'&&
  historicalR01.objectCreates===0&&historicalR01.cleanupPassed===true&&
  hash(historicalPath)==='397752779af5a0d6289a378e50087e468608ec887f532e1cf44dc8dcd3788127';
const recentHistory=resolve(root,'.runtime/s4-9/s49-private-assets-acceptance-r02/receipt.json');
const historicalR02=existsSync(recentHistory)?JSON.parse(readFileSync(recentHistory,'utf8')):undefined;
const checkedR02=historicalR02?.result==='STOPPED_AND_CLEANED'&&historicalR02.caseResults?.ownerDirectory==='PASS'&&
  historicalR02.caseResults?.nativePng==='UNKNOWN'&&historicalR02.cleanupPassed===true&&
  hash(recentHistory)==='f0f8abd3a54d9f48f0b20b6b7587ca5e1970ef95fb03d66f3071d88db7f510d3';
const r03Path=resolve(root,'.runtime/s4-9/s49-private-assets-acceptance-r03/receipt.json');
const checkedR03=existsSync(r03Path)&&hash(r03Path)==='29b1f14af0c73ea0486208962e2ddc3675550aebda67739a71d158d31215a90a';
const formalPath=resolve(root,'.runtime/s4-9',s49Project);
const formalReceiptPath=resolve(formalPath,'receipt.json');
const formalReceipt=existsSync(formalReceiptPath)?JSON.parse(readFileSync(formalReceiptPath,'utf8')):undefined;
const missing=formalReceipt?[
  ...(formalReceipt.caseResults?.ownerDirectory==='PASS'?[]:['Native Owner directory evidence']),
  ...(!matchedBootstrap?['Validate the stock Storage internal role in the bound closed database']:[]),
  'Native object bytes, version, three permit commands, and persistent operation receipts',
  'Remaining file and delegated browser evidence',
]:[
  'Exact formal run target and Storage launch binding',
  'Bound synthetic rehearsal and independently checked closure',
];
const state = {
  mode:'offline-preflight',
  head:git('rev-parse','HEAD'),
  clean:git('status','--porcelain')==='',
  node:process.version,
  workerEntrySha256:hash(resolve(root,'dist/server/index.js')),
  sql,actualSql,
  budget,
  gate:'BLOCKED_UNBOUND',
  missing,
  formalRunsStarted:Number(existsSync(formalPath)),
  historicalR01Verified:checkedR01,
  historicalR02Verified:checkedR02,
  historicalR03Verified:checkedR03,
  nativeStorageServiceAclReady:matchedClosedServices&&storageServiceAclReady(closedServices.storagePolicyCatalog.storageServiceAcl),
  formalReceipt:formalReceipt?{status:formalReceipt.result,sha256:hash(formalReceiptPath),caseResults:formalReceipt.caseResults}:null,
  closedGrantBootstrap:matchedBootstrap?{
    status:bootstrap.result,receiptSha256:hash(bootstrapPath),originalBodiesSha256:bootstrap.bootstrap.originalBodiesSha256,
    ownerCatalog:bootstrap.ownerCatalog,
  }:null,
  closedNativeStack:matchedClosedServices?{
    status:closedServices.result,receiptSha256:hash(closedServicesPath),
    authVersion:closedServices.auth.version,restVersion:closedServices.postgrest.version,
    restFunctions:closedServices.postgrest.functions,
  }:null,
  closedPolicyCatalog:matchedClosedPolicy?{
    receiptSha256:hash(closedPolicyPath),status:closedPolicy.result,
  }:null,
  closedStorageComponent:componentVerified?{
    sourceCommit:component.upstream,storageRelease:component.storageRelease,node:component.node,
    postgres:component.postgres,storageEntrySha256:component.storageEntrySha256,receiptSha256:hash(componentPath),
  }:null,
};
process.stdout.write(JSON.stringify(state,null,2)+'\n');
