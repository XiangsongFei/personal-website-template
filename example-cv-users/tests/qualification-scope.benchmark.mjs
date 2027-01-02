import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupJob} from '../lib/recruitment-ai/lanes.mjs';
const actor={membership:()=>({organization:'lab',actor:'synthetic',role:'hr',active:true,verified:true,canDraft:true,stages:[9]})};
const samples=[
 ['无工作年限要求。','NOT_REQUIRED'],
 ['工作经验不限。','NOT_REQUIRED'],
 ['不限制学历。','NOT_REQUIRED'],
 ['Tableau 或 Power BI 至少一种。','REQUIRED',1],
 ['SQL 或 R 至少两项。','REQUIRED',2],
 ['Python 和 SQL 必须，英语优先。','AMBIGUOUS'],
 ['必须掌握 Python 吗？','AMBIGUOUS'],
 ['是否需要编程经验？','AMBIGUOUS'],
 ['英语优先吗？','AMBIGUOUS'],
 ['经验不是硬性要求，但外派人员必须具备。','AMBIGUOUS'],
 ['是否要求具有实习经历。','AMBIGUOUS'],
 ['A degree is not necessarily required.','AMBIGUOUS'],
 ['Python is not always mandatory.','AMBIGUOUS'],
 ['A licence is required, unless exempt.','AMBIGUOUS'],
 ['Is a degree compulsory?','AMBIGUOUS'],
 ['SQL is needed?','AMBIGUOUS'],
 ['Travel is forbidden.','PROHIBITED'],
 ['薪资面议。','UNSPECIFIED'],
 ['Python 或 SQL 优先。','PREFERRED'],
 ['奖金至少一种。','UNSPECIFIED'],
 ['无需掌握 Python 或 SQL。','NOT_REQUIRED'],
 ['A degree is a requirement.','REQUIRED'],
 ['SQL is optional.','OPTIONAL'],
 ['Housing is a benefit.','UNSPECIFIED'],
];
const holdout=[
 ['无实习经历要求。','NOT_REQUIRED'],
 ['相关工作经验不限。','NOT_REQUIRED'],
 ['不限制工作年限。','NOT_REQUIRED'],
 ['Lua 或 Rust 至少一门。','REQUIRED',1],
 ['CAD 或 GIS 至少一项。','REQUIRED',1],
 ['是否必须具备行业经验。','AMBIGUOUS'],
 ['英语加分吗？','AMBIGUOUS'],
 ['是否需要精通 Houdini？','AMBIGUOUS'],
 ['Is proficiency necessary?','AMBIGUOUS'],
 ['Is training obligatory?','AMBIGUOUS'],
 ['Certification is not normally essential.','AMBIGUOUS'],
 ['Fluency is not generally required.','AMBIGUOUS'],
 ['A certificate is mandatory, except for trainees.','AMBIGUOUS'],
 ['补贴至少两项。','UNSPECIFIED'],
 ['双语报告优先。','PREFERRED'],
 ['无需参加值班。','NOT_REQUIRED'],
 ['You must not record the call.','PROHIBITED'],
 ['工龄不限薪资。','UNSPECIFIED'],
 ['岗位名称未说明。','UNSPECIFIED'],
 ['A portfolio is optional.','OPTIONAL']
];
// The original frozen set remains 19/20 end-to-end. One source is an
// instruction blocked at ingestion. Record that boundary explicitly; the
// admissible equivalent below is a regression, not a new held-out score.
const blockedSource='You must not record the call.';
const acceptedHoldout=holdout.filter(([text])=>text!==blockedSource);
test('frozen holdout: instruction rejected before classification',()=>{
 assert.equal(holdout.length,20);
 assert.equal(acceptedHoldout.length,19);
 assert.throws(()=>groupJob(actor,blockedSource,'en','quality-v1'),{message:'CHECK_JOB'});
});
const regression=[['Recording the call is prohibited.','PROHIBITED']];
for(const [id,rows] of [['diagnostic',samples],['held-out',acceptedHoldout],['prohibition regression',regression]])for(const [text,kind,min] of rows)test(id+' '+text,()=>{
 const result=groupJob(actor,text,/\p{Script=Han}/u.test(text)?'zh':'en','quality-v1');
 const [s]=result.sources;
 assert.equal(s.kind,kind);
 assert.equal(s.text,text);
 assert.ok(result.reviewOnly&&!result.applied);
 if(kind==='NOT_REQUIRED')assert.ok(s.negated);
 if(kind==='AMBIGUOUS')assert.ok(s.review);
 if(min){assert.equal(s.minimum,min);assert.ok(s.review&&s.logic.includes('OR')&&s.logic.includes('AT_LEAST_N'))}
 for(const row of Object.values(result.columns).flat()){
  assert.equal(text.slice(row.start,row.end),row.text);
  assert.deepEqual(row.ids,[s.id]);
  if(kind==='AMBIGUOUS'&&row.text===text)assert.equal(row.kind,'AMBIGUOUS');
 }
});
