import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewField,privateReview,keys} from '../../lib/matching/private-review.ts';
const run=(j,f={skills:'SQL'},sel=['skills'])=>privateReview(j,f,sel,true,'zh');
const jobs=['Python 或 SQL 必须。Excel 优先。Java 不要求。','React required. SQL optional.'];
test('explicit consent before any evidence read',()=>{
 const fields={get skills(){throw Error('read')}};
 for(const consent of [null,false,undefined,1,'true'])assert.throws(()=>privateReview(jobs,fields,['skills'],consent,'zh'),/CONSENT/);
});
test('empty, unknown, repeated or revoked selections never qualify',()=>{
 for(const s of [[],['skills','skills'],['contact'],['profile'],['__proto__']])assert.throws(()=>run(jobs,{},s),/SOURCE|SELECT/);
 for(const s of ['', '  ', 'a'.repeat(3001)])assert.throws(()=>run(jobs,{skills:s}),/FIELD/);
});
test('two jobs, alternatives, preferred, waived, exact evidence provenance; no other columns',()=>{
 const [a,b]=run(jobs,{skills:'Go\nSQL',get awards(){throw Error('unexpected read')}});
 assert.deepEqual(a.rows.map(r=>r.status),['reference','unknown','waived']);
 assert.equal(a.rows[1].kind,'preferred');assert.deepEqual(a.rows[0].evidence,[{field:'skills',line:2,term:'SQL'}]);
 assert.deepEqual(b.rows.map(r=>r.status),['unknown','reference']);
});
test('complex conditions require manual review; negated prose not a skill; years not inferred',()=>{
 const [a]=run(['SQL AND (Python OR Go)。必须 Python。至少 3 年经验。'],{skills:'不会 Python，JavaScript'});
 assert.equal(a.unparsed.length,1);assert.deepEqual(a.rows.map(x=>x.status),['unknown','unknown']);
});
test('preferences are independent of past jobs; no cross-run reuse',()=>{
 assert.equal(run(['上海'],{experience:'上海'},['experience'])[0].rows[0].status,'unknown');
 assert.equal(run(['上海'],{preferences:'Shanghai'},['preferences'])[0].rows[0].status,'reference');
 assert.equal(run(['上海'])[0].rows[0].status,'unknown');
});
test('scope and section verified before retrieval; stale scope rejected',()=>{
 const read=()=>{throw Error('read')};
 assert.throws(()=>previewField('x','y',read,'skills','en'),/SCOPE/);
 assert.throws(()=>previewField('x','x',read,'links','en'),/SOURCE/);
 assert.throws(()=>previewField('x','x',()=>({scope:'y'}),'skills','en'),/NO_DRAFT/);
});
test('project source projection excludes links, other language, contact and identity',()=>{
 const d={get contact(){throw Error('contact')},projects:[{translations:{zh:{title:'实验',href:'hidden'},en:{title:'hidden'}},methods:{zh:[{value:'SQL'}]}}]};
 assert.equal(previewField('x','x',scope=>({scope,draft:d}),'projects','zh'),'实验\nSQL');
});
test('separate languages; no default bulk import',()=>{
 const draft={skills:['languages','tools'].map((category,i)=>({category,translations:{en:{items:i?'Excel':'English'}}}))};
 const read=scope=>({scope,draft});
 assert.equal(previewField('x','x',read,'skills','en'),'Excel');
 assert.equal(previewField('x','x',read,'languages','en'),'English');
 assert.equal(keys.length,8);
});
test('English evidence, skipped blank, excessive job, valid sibling, ten-job limit',()=>{
 const a=privateReview(['','SQL required. '.repeat(31),'SQL required.'],{skills:'SQL'},['skills'],true,'en');
 assert.deepEqual(a.map(x=>x.error),['empty','limit','']);
 assert.equal(a[2].rows[0].label,'Required · SQL');assert.throws(()=>run(Array(11).fill('SQL')),/JOBS/);
});
test('private path has no direct network, storage, model, card or publication calls',()=>{
 for(const file of ['app/dashboard/recruitment/private-comparison.tsx','lib/matching/private-review.ts']){
  assert.doesNotMatch(readFileSync(file,'utf8'),/\b(fetch|XMLHttpRequest|sendBeacon|sessionStorage|localStorage|indexedDB|readMyComparison|selfGuide|publish|innerHTML|dangerouslySetInnerHTML)\b/);
 }
});
