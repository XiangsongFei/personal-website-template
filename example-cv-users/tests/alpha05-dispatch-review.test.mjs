import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {alignedAlpha05Dispatch,renderAlpha05DispatchReview} from '../scripts/s36-hosted/render-alpha05-dispatch-review.mjs';
const options={projectRef:'makwjnbubmrmopjhzror',serverVersionNum:170012};
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
test('Alpha 0.5 signed dispatcher review adds exactly one static branch with exact predecessor rollback',()=>{
  const {before,after,rollback,beforeSha256,afterSha256}=renderAlpha05DispatchReview(options);
  assert.notEqual(beforeSha256,afterSha256);
  assert.equal(rollback,before);
  const diff=after.match(/   WHEN 'private_text_history' THEN[^;]+;\n/g);
  assert.equal(diff.length,1);
  assert.equal(after.replace(diff[0],''),before);
  assert.match(after,/WHEN 'owner_ai_admission' THEN/);
  assert.match(after,/WHEN 'save_resume_text'/);
  assert.doesNotMatch(diff[0],/publish|withdraw|EXECUTE|GRANT/);
  for(const f of ['01-upgrade','02-rollback']){
    const sql=read('../supabase/candidates/admin-ai-beta/'+f+'.review.sql');
    assert.ok(sql.includes("dispatcher_sha='"+beforeSha256+"'"), 'existing AI runbook pins exact predecessor');
    assert.ok(!sql.includes(afterSha256), 'history must roll back before old AI SQL can run');
  }
});
test('unverified or already patched signed dispatchers are rejected, rather than regenerated over',()=>{
  const {before,after}=renderAlpha05DispatchReview(options);
  for(const candidate of ['',before+' ',before.replace('owner_ai_admission','unknown'),after]){
    assert.throws(()=>alignedAlpha05Dispatch(candidate),/ALPHA05_DISPATCH_BASELINE_MISMATCH/);
  }
});
