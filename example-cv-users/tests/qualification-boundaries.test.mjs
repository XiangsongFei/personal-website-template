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

for(const [text,expected] of [
 ['相关经验不作为硬性要求。','NOT_REQUIRED'],
 ['资格证书并不视为硬性条件。','NOT_REQUIRED'],
 ['全日制学历不被当作强制性条件。','NOT_REQUIRED'],
 ['销售经验不属于硬性条件。','NOT_REQUIRED'],
 ['普通话被视为硬性条件。','REQUIRED'],
 ['This is a requirements-gathering role.','UNSPECIFIED'],
 ['The deliverable is a requirements document.','UNSPECIFIED'],
 ['This is a requirement analysis project.','UNSPECIFIED'],
 ['They are requirements engineers.','UNSPECIFIED'],
 ['Safety training is a requirement.','REQUIRED'],
 ['A licence is not a prerequisite.','NOT_REQUIRED'],
]){
 test('predicate boundaries · '+text,()=>{
   const r=groupJob(actor,text,/\p{Script=Han}/u.test(text)?'zh':'en','predicate-test').sources[0];
   assert.equal(r.kind,expected);
   if(expected==='NOT_REQUIRED')assert.equal(r.negated,true);
   assert.equal(r.text,text);
 });
}

test('negative subjects are not positive prerequisites and an exception is not a waiver',()=>{
 for(const text of ['Neither a degree nor experience is a prerequisite.','Neither fluency nor a licence is a requirement.','No degree is a prerequisite.']){
   const row=groupJob(actor,text,'en','negative-subject').sources[0];
   assert.equal(row.kind,'NOT_REQUIRED');
   assert.equal(row.negated,true);
   assert.equal(row.text,text);
 }
 for(const text of ['除非硬性条件不满足，否则均可申请。','除非硬性要求变更，否则沿用原规则。']){
   const row=groupJob(actor,text,'zh','conditional').sources[0];
   assert.notEqual(row.kind,'NOT_REQUIRED');
   assert.equal(row.review,true);
   assert.ok(row.logic.includes('CONDITIONAL'));
   assert.equal(row.text,text);
 }
});

test('a negative predicate cannot consume the next qualification and compound waivers remain negative',()=>{
 for(const source of ['Neither a degree nor experience is a prerequisite, but certification is a requirement.',
   'No degree is a prerequisite, and written English is a requirement.']){
  const r=groupJob(actor,source,'en','mixed').sources[0];
  assert.equal(r.kind,'AMBIGUOUS');
  assert.equal(r.review,true);
  assert.equal(r.text,source);
 }
 for(const source of ['经验没有被视为硬性要求。','经验没有列为强制性条件。','实习经历没有作为硬性要求。']){
  const r=groupJob(actor,source,'zh','mixed').sources[0];
  assert.equal(r.kind,'NOT_REQUIRED');
  assert.equal(r.negated,true);
 }
});

test('ambiguous absence demands and negated complements require a person to check the source',()=>{
 for(const text of ['No criminal record is a requirement for this role.',
   'No conflict of interest is a prerequisite.', 'Experience is a prerequisite for neither role.',
   'A licence is a requirement for no position.', 'A qualification is a requirement for some but not all roles.']){
   const g=groupJob(actor,text,'en','manual-review');
   assert.equal(g.sources[0].kind,'AMBIGUOUS');
   assert.equal(g.sources[0].review,true);
   assert.equal(g.sources[0].text,text);
   for(const c of g.columns.qualifications)assert.equal(c.review,true);
 }
});

test('an unresolved qualifier in a following clause keeps the governing requirement under review',()=>{
 for(const source of ['Experience is a prerequisite, but not for this role.',
   'A degree is a requirement, except for internal applicants.',
   'Certification is a prerequisite for this role, unless waived by the team.',
   'Documentation is a requirement, subject to local approval.']){
  const g=groupJob(actor,source,'en','exception');
  assert.equal(g.sources[0].kind,'AMBIGUOUS');
  assert.equal(g.sources[0].review,true);
  const parent=g.columns.qualifications.find(v=>v.text.includes(' is a '));
  assert.ok(parent);
  assert.equal(parent.kind,'AMBIGUOUS');
  assert.equal(parent.review,true);
  assert.equal(source.slice(parent.start,parent.end),parent.text);
 }
});

test('governing prefixes, embedded denials and reported speech stay under human review',()=>{
 for(const source of ['Without experience, a degree is a requirement.',
  'If no internship was completed, a licence is a prerequisite.',
  'It is false that a degree is a requirement.',
  'The client asked whether training is a requirement.',
  'Some staff believe certification is a requirement.',
  'Apparently a degree is a requirement.', 'Is a degree a requirement?']){
  const g=groupJob(actor,source,'en','governing-scope');
  assert.notEqual(g.sources[0].kind,'REQUIRED');
  if(source.includes(' is a '))assert.equal(g.sources[0].review,true);
  assert.ok(g.columns.qualifications.every(r=>r.kind!=='REQUIRED'&&r.review));
 }
});

test('a nested negation stays unresolved on the exact cited column as well as the source',()=>{
 for(const source of ['经验并非没有被视为硬性要求。','资质不是不被视为硬性条件。','资历不能不作为强制性要求。','Training is not optional.']){
  const g=groupJob(actor,source,'zh','double');
  assert.equal(g.sources[0].kind,'AMBIGUOUS');
  const row=Object.values(g.columns).flat().find(v=>v.text===source);
  assert.ok(row);
  assert.equal(row.kind,'AMBIGUOUS');
  assert.equal(row.review,true);
 }
});

test('a Chinese predicate can promote only a standalone qualification without an exception or condition',()=>{
 for(const source of ['经验为硬性要求，但可由培训替代。','证书属于硬性条件，内部岗位除外。','在缺少证书时，经验为硬性要求。','有人认为经验是硬性要求。','经验为硬性要求吗？','经验不是硬性要求，但项目经理除外。']){
   const g=groupJob(actor,source,'zh','cn-scope');
   assert.equal(g.sources[0].kind,'AMBIGUOUS',source);
   assert.equal(g.sources[0].review,true);
   const clause=g.columns.qualifications.find(r=>/硬性/.test(r.text));
   assert.ok(clause?.review,source);
   assert.equal(clause.kind,'AMBIGUOUS');
   assert.equal(source.slice(clause.start,clause.end),clause.text);
 }
});

test('uncertain qualification questions never become asserted obligations',()=>{
 for(const source of ['A degree is a requirement?', 'Experience is a prerequisite?', 'Experience is a prerequisite for this role?', 'SQL is a requirement？', 'A driving licence is not a requirement?', '操作证是硬性要求吗？']){
   const g=groupJob(actor,source,'en','question-scope');
   assert.equal(g.sources[0].kind,'AMBIGUOUS');
   assert.equal(g.sources[0].review,true);
   assert.ok(g.columns.qualifications.length>0);
   assert.ok(g.columns.qualifications.every(r=>r.kind==='AMBIGUOUS'&&r.review));
 }
});
