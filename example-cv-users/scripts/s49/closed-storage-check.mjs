import assert from 'node:assert/strict';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {matchingLogEntries} from '../../lib/assets/local-jsonlog.node.mjs';
import {nativeStorageRegistryRole} from '../../lib/assets/postgres-native-witness.node.mjs';
import {reviewAuthVisibility} from './auth-visibility-review.mjs';
import {prepareGrantBootstrap,s49Issuer,s49Project} from './grant-bootstrap.mjs';
import {reviewOwnerCatalog} from './owner-catalog-review.mjs';
import {createS49RunControl} from './run-control.mjs';
import {withS49IsolatedStack} from './isolated-stack.mjs';

const mode=process.argv[2];
assert.ok(mode===undefined||mode==='--policy-review'||mode==='--services-review'||mode==='--bootstrap-review');
const review=mode!==undefined;
const bootstrapReview=mode==='--bootstrap-review';
const stack=mode==='--services-review'||bootstrapReview;
const diagnostic=process.argv[3];
assert.ok(diagnostic===undefined||(review&&/^r(?:0[2-9]|1[0-5])$/.test(diagnostic)));
const revision=Number(diagnostic?.slice(1)??0);
const name=bootstrapReview?'closed-grant-bootstrap':stack?'closed-native-services':review?'closed-storage-policies':'closed-storage-component';
const label=name+(diagnostic?'-'+diagnostic:'');
const kind=bootstrapReview?'closed-bootstrap-review':stack?'closed-services-review':review?'closed-policy-review':'closed-component-check';
let controller;
const {evidence,failure}=await withS49IsolatedStack({mode:kind,label,async perform({database,sql,evidence,readOnly,cleanupTasks}){
  if(bootstrapReview){
    evidence.bootstrap={stage:'catalog'};
    const bridge=prepareGrantBootstrap(sql);
    evidence.bootstrap.originalBodiesSha256=bridge.originalBodiesSha256;
    evidence.bootstrap.stage='install';
    sql(bridge.install);
    assert.equal(sql(`SELECT project_ref='${s49Project}' AND auth_issuer='${s49Issuer}' AND NOT enabled
      AND NOT proof_verifier_ready FROM site_private.business_runtime;`),'t');
    evidence.bootstrap.stage='restore';
    sql(bridge.closeOperations);
    sql(bridge.restoreIdentity);
    const after=prepareGrantBootstrap(sql);
    assert.equal(bridge.originalBodiesSha256,after.originalBodiesSha256);
    assert.equal(sql(`SELECT (SELECT count(*) FROM s49_bootstrap.scopes)=0
      AND (SELECT count(*) FROM s49_bootstrap.contexts)=0
      AND (SELECT count(*) FROM site_private.business_session_grants)=0
      AND (SELECT count(*) FROM auth.sessions)=0
      AND (SELECT count(*) FROM site_private.s49_native_permits)=0
      AND NOT has_schema_privilege('authenticated','s49_bootstrap','USAGE');`),'t');
    evidence.bootstrap.stage='restored';
    if(diagnostic){
      controller=createS49RunControl({sql,readOnly,countObservation:()=>{}});
      cleanupTasks.push(()=>controller.revoke());
    }
    if(revision>=3)evidence.authVisibility=reviewAuthVisibility(sql);
    if(revision>=4)evidence.ownerCatalog=reviewOwnerCatalog(sql,{delegated:revision>=7});
    if(revision>=14){
      const observedFile=sql("SELECT pg_current_logfile('jsonlog');");
      assert.match(observedFile,/^log\/postgresql-[0-9_-]+[.]json$/);
      const marker='S49_NATIVE_REGISTRY ';
      const {trace,version,key,uid}=evidence.ownerCatalog.registryFixture;
      let records=[];
      for(let attempt=0;attempt<20&&!records.length;attempt++){
        records=await matchingLogEntries(join(database,observedFile),trace,entry=>entry.message?.startsWith(marker));
        if(!records.length)await wait(25);
      }
      assert.equal(records.length,1);
      const [record]=records;
      const row=JSON.parse(record.message.slice(marker.length));
      // The rollback fixture connects as the fixture admin before changing SQL
      // session authorization. A real Storage request starts as the Storage login.
      evidence.registryWitnessOrigin={severity:record.error_severity,login:record.user,database:record.dbname};
      assert.deepEqual(evidence.registryWitnessOrigin,{severity:'LOG',login:'supabase_admin',database:'ecv_s49_r02'});
      assert.deepEqual(row,{trace,version,key,uid,bucket:'users-site-assets-private',
        sessionUser:'supabase_storage_admin',effectiveRole:nativeStorageRegistryRole,xid:row.xid});
      assert.match(row.xid,/^[1-9][0-9]{0,19}$/);
      const status=readOnly(`SELECT pg_xact_status('${row.xid}'::xid8)
        WHERE NOT EXISTS(SELECT FROM storage.objects);`);
      assert.equal(status,'aborted');
      evidence.registryWitness={...row,transactionStatus:status};
    }
    if(controller)evidence.bucketFixture=controller.prepareBucket();
  }
  return bootstrapReview?'NATIVE_GRANT_BOOTSTRAP_CLOSED_PASS':stack?'NATIVE_STACK_CLOSED_PASS':review?'STORAGE_POLICY_CLOSED_PASS':'STORAGE_COMPONENT_CLOSED_PASS';
},verifyBeforeDatabaseStop({evidence}){
  if(controller)evidence.revoked=controller.observeRevoked();
}});
if(failure)process.exitCode=1;
console.log(JSON.stringify({...evidence,migrations:evidence.migrations.length}));
