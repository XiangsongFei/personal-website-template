import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupJob} from '../lib/recruitment-ai/lanes.mjs';
const actor={membership:()=>({organization:'lab',actor:'owner',role:'owner',active:true,verified:true,canDraft:true,stages:[9]})};
for(const [text,expected] of [
 ['An accounting degree is not a required qualification.','NOT_REQUIRED'],
 ['French is not an essential skill.','NOT_REQUIRED'],
 ['GIS is not a mandatory tool.','NOT_REQUIRED'],
 ['A driving licence is a prerequisite for this job.','REQUIRED'],
 ['Forklift certification is a mandatory prerequisite.','REQUIRED'],
 ['夜班调度岗位，操作证为必备条件。','REQUIRED'],
 ['有效操作资格属于硬性要求。','REQUIRED'],
 ['平台使用经验并不是强制性条件。','NOT_REQUIRED'],
 ['Experience with ticketing tools is considered a plus.','PREFERRED'],
 ['Parking is an employee benefit.','UNSPECIFIED'],
 ['SQL is not a required skill, but Python is required.','AMBIGUOUS'],
]){
 test('qualification boundaries · '+text,()=>{
   const g=groupJob(actor,text,/\p{Script=Han}/u.test(text)?'zh':'en','qualification-v2');
   const row=g.sources[0];
   assert.equal(row.kind,expected);
   assert.equal(text.slice(row.start,row.end),row.text);
   assert.ok(g.reviewOnly&&!g.applied);
 });
}
