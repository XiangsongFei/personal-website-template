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
test('a heading cannot capture a neighboring requirement',()=>{
 const {columns:c}=run('Location: Rome, Python is required.');
 assert.deepEqual(c.location.map(r=>r.text),['Location: Rome']);
 assert.equal(c.qualifications.find(r=>r.text.includes('Python')).kind,'REQUIRED');
});
test('required tools and preferred languages stay separate',()=>{
 const {columns:c}=run('需要 SQL，英语加分。');
 assert.equal(c.skills.find(r=>r.text==='SQL').kind,'REQUIRED');
 assert.ok(!c.tools.some(r=>r.text==='英语'));
 assert.equal(c.languages.find(r=>r.text==='英语').kind,'PREFERRED');
});
test('negative scope takes precedence without affecting the next clause',()=>{
 const r=run('Must not drive. Travel not required. CAD is optional.');
 assert.deepEqual(r.sources.map(x=>x.kind),['PROHIBITED','NOT_REQUIRED','OPTIONAL']);
 assert.equal(r.columns.qualifications[0].kind,'PROHIBITED');
 assert.equal(run('无需 SQL。').sources[0].kind,'NOT_REQUIRED');
});
test('affirmative requirements and minimum alternatives',()=>{
 const job=run('要求掌握Python和SQL。至少具备海报设计或活动组织任一能力。');
 assert.deepEqual(job.sources.map(x=>x.kind),['REQUIRED','REQUIRED']);
 const row=job.columns.qualifications.find(x=>x.text.includes('海报'));
 assert.ok(row.review&&row.logic.includes('OR')&&row.logic.includes('AT_LEAST_N'));
 assert.equal(run('不要求掌握Python。').sources[0].kind,'NOT_REQUIRED');
 assert.equal(run('未要求掌握Python。').sources[0].kind,'UNSPECIFIED');
});
for(const [source,kind] of [['未要求至少掌握 Excel 或 Python 之一。','UNSPECIFIED'],['不要求至少具备一种工具。','NOT_REQUIRED'],['无需至少掌握三种工具。','NOT_REQUIRED'],['No experience with at least two tools is required.','NOT_REQUIRED']]){
 test('negated minimum '+source,()=>{
  const x=run(source);assert.equal(x.sources[0].kind,kind);
  assert.ok(!Object.values(x.columns).flat().some(y=>y.kind==='REQUIRED'||y.strength==='required'));
 });
}
test('threshold and alternatives constrain the group only',()=>{
 const x=run('至少会 Python、SQL、R 中两种。必须掌握 Excel。');
 const items=[...x.columns.skills,...x.columns.tools];
 for(const key of ['Python','SQL','R']){
  const atom=items.find(i=>i.text===key);
  assert.ok(atom);assert.equal(atom.group?.minimum,2);assert.equal(atom.group.kind,'REQUIRED');
  assert.notEqual(atom.kind,'REQUIRED');assert.notEqual(atom.strength,'required');
 }
 assert.equal(items.find(i=>i.text==='Excel').kind,'REQUIRED');
 const en=run('Python or Excel is required.');
 for(const atom of [...en.columns.tools,...en.columns.skills])assert.equal(atom.group.minimum,1);
});
for(const source of ['Tools: Git and Docker.','熟练使用 Git 和 Docker。','Tools: Python or SQL. Tools: C++ and Rust.']){
 test('only original clauses serve as parents: '+source,()=>{
  const r=run(source);
  const leaves=[...r.columns.skills,...r.columns.tools];
  assert.ok(leaves.length>=2);
  for(const leaf of leaves)assert.equal(source.slice(leaf.start,leaf.end),leaf.text);
 });
}
