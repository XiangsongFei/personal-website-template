import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupJob} from '../lib/recruitment-ai/lanes.mjs';
const actor={membership:()=>({organization:'lab',actor:'synthetic',role:'hr',active:true,verified:true,canDraft:true,stages:[9]})};
const read=(text,rev)=>groupJob(actor,text,'zh',rev);
test('replacing the role does not carry over requirements or obsolete source offsets',()=>{
 const first=read('无工作年限要求。Tableau 或 Power BI 至少一种。','a');
 const second=read('英语优先吗？无需编程经验。','b');
 assert.deepEqual(first.sources.map(x=>x.kind),['NOT_REQUIRED','REQUIRED']);
 assert.deepEqual(second.sources.map(x=>x.kind),['AMBIGUOUS','NOT_REQUIRED']);
 assert.ok(second.sources.every(x=>!x.text.includes('Tableau')));
 assert.ok(first.sources[1].review&&first.sources[1].minimum===1);
 for(const token of [...first.columns.skills,...first.columns.tools]){
   assert.ok(token.alternative&&token.strength==='confirm');
 }
});
test('neither questions nor conditional exceptions create an automatic gate',()=>{
 for(const text of ['Python is required, except for students.','是否必须掌握 SQL，或另有安排？','A certificate is not normally required.']){
  const g=read(text,'c');
  assert.ok(g.reviewOnly&&!g.applied);
  assert.ok(g.sources[0].review);
  for(const col of Object.values(g.columns).flat()){
   assert.notEqual(col.kind,'REQUIRED');
   assert.equal(text.slice(col.start,col.end),col.text);
  }
 }
});
test('a repeated citation uses the right span',()=>{
 const text='学历不限。学历不限。';
 const rows=read(text,'d').sources;
 assert.deepEqual(rows.map(x=>x.start),[0,5]);
 assert.ok(rows.every(x=>x.kind==='NOT_REQUIRED'&&x.text===text.slice(x.start,x.end)));
});
