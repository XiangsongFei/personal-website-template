import assert from 'node:assert/strict';
import {withS49IsolatedStack} from './isolated-stack.mjs';
import {reviewOwnerCatalog} from './owner-catalog-review.mjs';
import {preparePrivateTextScope,privateTextCandidate} from './private-text-scope.mjs';
import {s49SourceManifest} from './binding-manifest.mjs';

const label=process.argv[2];
assert.match(label,/^closed-private-text-matrix-r(?:0[89]|10)-[a-z0-9-]+$/);
const binding=s49SourceManifest();
assert.ok(binding.clean);
const {evidence,failure}=await withS49IsolatedStack({mode:'closed-bootstrap-review',label,async perform(stack){
  const {sql,readOnly,evidence}=stack;
  const scope=preparePrivateTextScope(stack);
  scope.install();
  evidence.candidateSha256=privateTextCandidate().sha256;
  try{
    evidence.privateTextSchema=await stack.reloadPrivateTextSchema();
    evidence.closedBridge=JSON.parse(readOnly(`SELECT json_build_object(
      'contexts',(SELECT count(*) FROM s49_text_bridge.contexts),'windows',(SELECT count(*) FROM s49_text_bridge.windows),
      'contextsForcedRls',(SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='s49_text_bridge.contexts'::regclass),
      'browserAcl',(SELECT bool_or(has_function_privilege(role,'site_api.s49_private_text(text,jsonb)','EXECUTE')
          OR has_schema_privilege(role,'s49_text_bridge','USAGE')) FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role));`));
    assert.deepEqual(evidence.closedBridge,{contexts:0,windows:0,contextsForcedRls:true,browserAcl:false});
    for(const [stmt,code] of [
      ['SELECT * FROM site_private.business_identity();','PT503'],
      ["SELECT site_api.s49_private_text('get_my_site','{}');",'42501'],
      ["SELECT site_api.s49_private_text('publish_site','{}');",'42501'],
      ["SET SESSION AUTHORIZATION ecv_s3_internal_api_login; SET ROLE authenticated; SELECT site_api.s49_private_text('get_my_site','{}');",'42501'],
    ])assert.throws(()=>sql(stmt),{code:'SQLSTATE_'+code});
    evidence.matrix=reviewOwnerCatalog(sql,{privateText:true,delegated:true});
  }finally{scope.restore();}
  assert.deepEqual(s49SourceManifest(),binding);
  evidence.binding=binding;
  return 'S49_PRIVATE_TEXT_MATRIX_PASS';
}});
console.log(JSON.stringify({result:evidence.result,candidateSha256:evidence.candidateSha256,
  matrix:evidence.matrix?.privateText,restore:evidence.privateTextRestored,cleanup:evidence.cleanupPassed}));
if(failure)process.exitCode=1;
