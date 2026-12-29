import test from 'node:test';import assert from 'node:assert/strict';
import {groupJob}from '../lib/recruitment-ai/lanes.mjs';
const actor={membership:()=>({actor:'synthetic',organization:'sample',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})};
const run=x=>groupJob(actor,x,'zh','sample-1');
test('no implicit permission',()=>{
 assert.throws(()=>groupJob({membership:()=>({...actor.membership(),canDraft:false})},'中文要求','zh','x'),/ROLE/);
});
for(const input of ['You must be able to read mechanical drawings. No degree required.','CFA is optional. No prior internship experience is required.','工资未提供。相关实习经验优先，但不作硬性要求。','每周制作简报。我们是合成工作室。提供餐补。','Python 和 SQL 必须掌握，Tableau 或 Power BI 至少会一种。','若驻场，每周 2 天。禁止代签。','Excel required. SQL optional. Excel required.']){
 test(input,()=>{
  const out=run(input);assert.ok(out.reviewOnly&&!out.applied);
  assert.ok(out.sources.length>0);
  for(const row of Object.values(out.columns).flat()){
   assert.equal(input.slice(row.start,row.end),row.text);assert.ok(row.ids.length);
  }
 });
}
test('class and grouping scope',()=>{
 const a=run('CFA is optional. No prior internship experience is required. Pay not specified. SQL required. R preferred.');
 assert.deepEqual(a.sources.map(s=>s.kind),['OPTIONAL','NOT_REQUIRED','UNSPECIFIED','REQUIRED','PREFERRED']);
 assert.equal(run('Python and SQL or Excel required.').sources[0].review,true);
 const b=run('若驻场，每周 2 天。禁止代签。');
 assert.deepEqual(b.sources[0].numbers,['2']);assert.equal(b.sources[0].review,true);assert.equal(b.sources[1].kind,'PROHIBITED');
 assert.equal(run('不要求 Python。').columns.skills.length,0);
});
test('preserve repeated source positions and do not carry data between roles',()=>{
 const r=run('Golang required. Golang required.');assert.equal(r.sources[1].id,'S02');assert.ok(r.sources[1].start>r.sources[0].start);
 assert.doesNotMatch(JSON.stringify(run('Design intern.')),/Golang/);
});
