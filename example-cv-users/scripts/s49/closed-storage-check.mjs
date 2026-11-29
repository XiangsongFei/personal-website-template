import assert from 'node:assert/strict';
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
assert.ok(diagnostic===undefined||(review&&/^r(?:0[2-9]|1[0-3])$/.test(diagnostic)));
const name=bootstrapReview?'closed-grant-bootstrap':stack?'closed-native-services':review?'closed-storage-policies':'closed-storage-component';
const label=name+(diagnostic?'-'+diagnostic:'');
const kind=bootstrapReview?'closed-bootstrap-review':stack?'closed-services-review':review?'closed-policy-review':'closed-component-check';
let controller;
const {evidence,failure}=await withS49IsolatedStack({mode:kind,label,perform({sql,evidence,readOnly,cleanupTasks}){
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
    if(['r03','r04','r05','r06','r07','r08','r09','r10','r11','r12','r13'].includes(diagnostic))evidence.authVisibility=reviewAuthVisibility(sql);
    if(['r04','r05','r06','r07','r08','r09','r10','r11','r12','r13'].includes(diagnostic))evidence.ownerCatalog=reviewOwnerCatalog(sql,{delegated:['r07','r08','r09','r10','r11','r12','r13'].includes(diagnostic)});
    if(diagnostic){
      controller=createS49RunControl({sql,readOnly,countObservation:()=>{}});
      cleanupTasks.push(()=>controller.revoke());
      evidence.bucketFixture=controller.prepareBucket();
    }
  }
  return bootstrapReview?'NATIVE_GRANT_BOOTSTRAP_CLOSED_PASS':stack?'NATIVE_STACK_CLOSED_PASS':review?'STORAGE_POLICY_CLOSED_PASS':'STORAGE_COMPONENT_CLOSED_PASS';
},verifyBeforeDatabaseStop({evidence}){
  if(controller)evidence.revoked=controller.observeRevoked();
}});
if(failure)process.exitCode=1;
console.log(JSON.stringify({...evidence,migrations:evidence.migrations.length}));
