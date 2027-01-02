import test from 'node:test';
import assert from 'node:assert/strict';
import {describeClauses} from '../../lib/matching/clause-notes.ts';
import {parseJob,comparisonInput} from '../../lib/matching/job-text.ts';
import {privateReview} from '../../lib/matching/private-review.ts';
const targets=['数据分析师，上海。Python 必须。SQL 必须。Tableau 或 Power BI 至少一种。英语优先。Java 不要求。','品牌营销专员。Excel 优先。R 或 Python 必须。SQL AND (Python OR Go)。不要求工作经验。'];
test('same two complete pasted jobs: separate verbatim notes, preserve nested logic',()=>{
 const [one,two]=targets.map(v=>describeClauses(parseJob(v).unparsed,'zh'));
 assert.deepEqual(one.notes.map(n=>n.tag),['either','preferred']);
 assert.deepEqual(two.notes.map(n=>n.tag),['title','either','waived']);
 assert.deepEqual(two.manual.map(n=>n.quote),['SQL AND (Python OR Go)']);
 const [a,b]=privateReview(targets,{skills:'R, Python, Excel'},['skills'],true,'zh');
 assert.deepEqual(a.annotations,one);assert.deepEqual(b.annotations,two);
 assert.deepEqual(b.rows.flatMap(r=>r.evidence.map(e=>e.term)),['Excel']);
});
for(const [s,tag] of Object.entries({'市场营销研究助理':'title','Brand Marketing Specialist':'title','公司名称：晴港工作室':'company','薪资：18,600 元/月':'pay','Salary: $50,000–$70,000/year':'pay','语言要求：英语六级':'language','每周至少四天':'time','Experience: 3 years':'experience','岗位职责：处理问卷':'duties','硕士或同等学历':'education','工作地点：杭州':'location','不要求工作经验':'waived','工作经验不限':'waived','No work experience required':'waived','英文优先':'preferred','English preferred':'preferred','任职要求：市场研究':'required','R or Python required':'either','Tableau 或 Power BI 至少一种':'either'})){
 test('source only: '+s,()=>{for(const lang of ['zh','en']){
 const o=describeClauses([s],lang);assert.equal(o.notes[0]?.tag,tag);assert.equal(o.notes[0].quote,s);assert.equal(o.manual.length,0);}});
}
for(const s of ['Python 或 SQL 必须且需 R','需 Python 和 SQL 或 R','不是不要求工作经验','不要求三年经验但须一年','不是品牌营销专员','非英语优先','英语并非优先','R 或 R 必须','SQL AND (Python OR Go)','No prior experience required unless specified','Java 不要求，Go 必须','公司名称：待定','不得使用 SQL','非全职','Tableau 或 Power BI 至少两种','薪酬以外的条件（需核实）']){
 test('do not infer: '+s,()=>{const q=describeClauses([s],'zh');assert.equal(q.notes.length,0);assert.equal(q.manual[0].quote,s);});
}
for(const s of ['Python is required unless Java is available','Java 不做要求','Java 不作硬性要求','SQL is required if the position is remote','A degree is required except in special cases','SQL and AWS required','如果出差，必须掌握 SQL','SQL 必须，Python 不做要求','Python 不是硬性要求']){
 test('no ambiguous clause projected into comparison: '+s,()=>{
  const input=comparisonInput(s+'。Excel 优先。');
  assert.deepEqual(input.lines.map(l=>l.quote),['Excel 优先']);
  assert.ok(input.unparsed.includes(s));
 });
}
for(const s of ['不掌握 Python、SQL','I have never used Python, SQL','Plan to learn Java; SQL','未接触过 Python，SQL','Python，SQL，待学习','NO, SQL','SQL (learning), Excel; SQL','暂不具备以下技能：Python、SQL']){
 test('no evidence extracted from a negated or tentative list: '+s,()=>{
  for(const source of ['skills','projects','experience','education','custom']){
   const [r]=privateReview(['SQL required. Excel preferred.'],{[source]:s},[source],true,'en');
   assert.deepEqual(r.rows.map(v=>v.status),['unknown','unknown']);
  }
 });
}
test('line independently stated after narrative is traceable; no impact on explicit multilingual lists',()=>{
 const [r]=privateReview(['SQL required. Excel preferred.'],{skills:'No Python, SQL\nR, Tableau, Excel'},['skills'],true,'en');
 assert.equal(r.rows[0].status,'unknown');
 assert.deepEqual(r.rows[1].evidence,[{field:'skills',line:2,term:'Excel'}]);
});

for(const head of ['尚未掌握的技能：','Skills I plan to learn:','未使用过的技能','I have never used:','下列技术不要求掌握：','以下技术不要求','Skills not required:','学习中的技能：','不会：Python、Excel','不具备的技能：']){
 test('preserve cross-line scope: '+head,()=>{
  const data=head+'\r\nPython\n\nSQL\n已掌握技能：\nExcel';
  const [r]=privateReview(['SQL required. Excel preferred.'],{skills:data},['skills'],true,'en');
  assert.deepEqual(r.rows.map(v=>v.status),['unknown','reference']);
  assert.equal(r.rows[1].evidence[0].line,6);
  const job=comparisonInput(head+'\nPython\nSQL\n必需条件：\nExcel 必须');
  assert.deepEqual(job.lines.map(v=>v.values),[['excel']]);
  assert.ok(job.unparsed.includes('SQL'));
 });
}
