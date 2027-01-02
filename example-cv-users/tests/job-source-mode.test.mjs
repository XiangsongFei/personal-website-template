import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID as id} from 'node:crypto';
import {createTrialStore} from '../lib/recruitment-review/trial-engine.mjs';
import {trialOrg as org,jobs,sample} from '../lib/recruitment-review/trial.mjs';
import {editorGateway} from '../lib/recruitment-review/workspace-gateway.mjs';

async function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const storage={sql:{exec:(sql,...args)=>({toArray:()=>db.prepare(sql).all(...args)})},
  transactionSync(fn){db.exec('BEGIN');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}},
  async sync(){assert.equal(db.isTransaction,false);}};
 const p={owner:id(),reviewer:id(),hr:id(),org,until:Date.now()+60000,mode:'simulated',requests:24,hold:10,cap:240};
 let run=createTrialStore(storage);
 const send=(actor,input)=>run(p,actor,{org,...input},[9,10,11],()=>{throw Error('PROVIDER_FORBIDDEN');});
 const control=(actor,action,row)=>send(actor,{op:'trialReview',action,expected:row?.version,stamp:row?.stamp,confirmed:true});
 const initial=await control(p.owner,'status');
 const submitted=await control(p.owner,'submit',initial.body);
 assert.equal((await control(p.reviewer,'grant',submitted.body)).status,200);
 const call=(cmd,actor=p.owner)=>send(actor,{op:'reviewMaterial',task:'JD_GENERATE',language:'zh',action:'generate',request:id(),expected:0,...cmd});
 return {call,hr:p.hr,restart:()=>{run=createTrialStore(storage);},count:()=>db.prepare('SELECT count(*) n FROM calls').get().n};
}
const selected={job:jobs[0].id,version:jobs[0].revision};
test('an explicitly new role cannot inherit the selected job, references or saved private text',async t=>{
 const {call,hr,restart}=await fixture(t);
 const draftJob=id(),brief='音频剪辑师。每周整理录音，需掌握音轨混音。';
 const generated=await call({draftJob,brief});
 assert.equal(generated.status,200);
 const {suggestion,proposal,source}=generated.body;
 assert.equal(source.map(s=>s.text).join(''),brief);
 assert.doesNotMatch(suggestion,/SQL|React|数据记录|原型助理/);
 assert.equal((await call({draftJob,...selected,brief})).status,400);
 const action='save';
 assert.equal((await call({draftJob,action,proposal,text:suggestion})).body.version,1);
 restart();
 const load={action:'load',draftJob};
 assert.equal((await call(load)).body.text,suggestion);
 for(const args of [{draftJob:id()},{task:'JD_OPTIMIZE'},{language:'en'}]){
  assert.equal((await call({...load,...args})).body.version,0);
 }
 assert.equal((await call(load,hr)).body.version,0);
 assert.equal((await call({action:'load',...selected})).body.version,0);
 assert.notEqual((await call({...selected,action,proposal,text:suggestion})).status,200);
 assert.equal((await call({...load,action:'adopt',expected:1,proposal,text:suggestion,confirmed:true})).body.adopted,true);
 assert.equal((await call({...load,action:'undo',expected:2,confirmed:true})).body.adopted,false);
});
test('supplement appends and explicit field changes replace only that field across the three job tasks',async t=>{
 const {call}=await fixture(t);
 for(const task of ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']){
  const brief='Python 为加分项。';
  const added=await call({...selected,task,brief});
  assert.match(added.body.suggestion,/SQL/);
  assert.match(added.body.suggestion,/Python/);
  const replaced=await call({...selected,task,brief,replaceField:'skills'});
  assert.equal(replaced.status,200);
  assert.doesNotMatch(replaced.body.suggestion,/SQL/);
  assert.match(replaced.body.suggestion,/Python/);
  assert.match(replaced.body.suggestion,/数据记录员/);
  for(const line of replaced.body.lines)assert.ok(line.sources.every(key=>replaced.body.source.some(row=>row.id===key&&row.text===line.text)));
 }
});
test('ask instead of dispatching unclear input; no requests consumed',async t=>{
 const {call,count}=await fixture(t);
 for(const cmd of [{draftJob:id()},{draftJob:id(),brief:'  '},{...selected,brief:'新建岗位：市场分析师。'},
   {...selected,brief:'改成深圳。'},{...selected,replaceField:'other',brief:'x'},{draftJob:id(),task:'INVITATION_DRAFT',card:sample.id,consent:1,brief:'x'}]){
  assert.equal((await call(cmd)).status,400);
 }
 assert.equal(count(),0);
});
test('private service receives a fresh basis with no job lookup or old title',async()=>{
 const actor=id(),company=id(),draftJob=id(),request=id();
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:company,ECV_REVIEW_SERVICE:{
  async fetch(url,init){
   const {basis}=JSON.parse(init.body);
   assert.equal(basis.draftJob,draftJob);assert.equal(basis.job,undefined);
   return Response.json({action:'generate',request,version:0});
  }}};
 const r=await editorGateway(env,actor,{op:'reviewMaterial',org:company,draftJob,request,action:'generate',expected:0,
  language:'en',task:'JD_GENERATE',brief:'Fabric planner.'},[9,11],async cmd=>{
   assert.equal(cmd.op,'organizations');
   return [{org:company,role:'owner',state:'approved',revision:3}];
  });
 assert.equal(r.status,200);
});

const newBriefs=[
 '招聘数据分析实习生，上海，每周至少四天，Python 必须掌握。',
 '招聘景观设计助理，杭州，需要AutoCAD和SketchUp，不要求编程经验。',
 '需要一名市场营销研究助理，负责问卷数据处理和消费者访谈。',
 '品牌营销专员，深圳，英语优先。','用户研究岗位。负责消费者访谈。',
 'We are hiring a marketing research assistant. No experience required.',
 'English Operations Specialist\nLocation: London\nExperience optional.',
 'Position: AI Product Manager. Remote.','【诚聘】前端工程师，上海。'
];
test('a complete new role is not billed or combined with the previous selection in any job task',async t=>{
 const {call,count}=await fixture(t);
 for(const task of ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']){
  for(const brief of newBriefs){
   const res=await call({...selected,task,brief});
   assert.equal(res.status,400,brief);
  }
 }
 assert.equal(count(),0);
});
test('six simulated tasks round-trip a human edit, adoption, undo and history without crossing the task or actor boundary',async t=>{
 const {call,count,hr,restart}=await fixture(t);
 const profile={card:sample.id,consent:sample.revision};
 for(const [task,input] of Object.entries({JD_GENERATE:selected,JD_OPTIMIZE:selected,REQUIREMENTS_EXTRACT:selected,
    AUTHORIZED_PROFILE_SUMMARY:profile,INTERVIEW_QUESTIONS:{...selected,...profile},INVITATION_DRAFT:{...selected,...profile}})){
  const cmd={task,...input};
  const load={...cmd,action:'load'};
  assert.equal((await call(load)).body.version,0);
  const gen=await call(cmd);
  assert.equal(gen.status,200,task);
  const {proposal,suggestion,source,mode}=gen.body;
  assert.equal(mode,'simulated');
  assert.ok(source.length);
  assert.equal(source.some(s=>s.scope==='profile'),!!input.card);
  assert.equal(source.some(s=>s.scope==='job'),!!input.job);
  const text=suggestion+'\n';
  const save={...cmd,action:'save',proposal,text,request:id()};
  assert.equal((await call(save)).body.version,1);
  assert.equal((await call(save)).body.version,1);
  assert.equal((await call({...save,request:id()})).status,409);
  restart();
  assert.equal((await call(load)).body.text,text);
  assert.equal((await call(load,hr)).body.version,0);
  const adopt={...cmd,action:'adopt',proposal,text,expected:1};
  assert.equal((await call(adopt)).status,422);
  assert.equal((await call({...adopt,confirmed:true})).body.adopted,true);
  assert.equal((await call({...cmd,action:'undo',confirmed:true,expected:2})).body.adopted,false);
  const row=(await call(load)).body;
  assert.equal(row.version,3);
  assert.deepEqual(row.history.map(v=>v.version),[2,1]);
  assert.deepEqual(row.source,source);
 }
 assert.equal(count(),6);
});

import {resumeDraft,rememberDraft} from '../lib/recruitment-review/draft-navigation.mjs';
test('draft navigation restores the correct task per language, keeps only handles and accepts legacy UUIDs',()=>{
 const rows=new Map();
 const store={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)};
 const ptr='virtual',first=id(),second=id();
 rememberDraft(store,ptr,'zh','JD_OPTIMIZE',first);
 rememberDraft(store,ptr,'en','REQUIREMENTS_EXTRACT',second);
 assert.deepEqual([...rows.values()],['JD_OPTIMIZE:'+first,'REQUIREMENTS_EXTRACT:'+second]);
 assert.deepEqual(resumeDraft(store,ptr,'zh','JD_GENERATE'),{task:'JD_OPTIMIZE',id:first});
 assert.deepEqual(resumeDraft(store,ptr,'en','JD_GENERATE'),{task:'REQUIREMENTS_EXTRACT',id:second});
 assert.equal(resumeDraft(store,'other','zh','JD_GENERATE'),null);
 store.setItem('legacy',first);
 assert.deepEqual(resumeDraft(store,'legacy','zh','JD_GENERATE'),{task:'JD_GENERATE',id:first});
 store.setItem(ptr+':v2:zh','INVITATION_DRAFT:'+first);
 assert.equal(resumeDraft(store,ptr,'zh','JD_GENERATE'),null);
 assert.throws(()=>rememberDraft(store,ptr,'zh','JD_GENERATE','not an id'));
});
test('ordinary duty notes remain supplements; each independent job uses the supplied text only',async t=>{
 const {call}=await fixture(t);
 for(const brief of ['协助市场分析师。','招聘经验优先。','Work with a data analyst.','Python 为加分项。']){
  const r=await call({...selected,brief});
  assert.equal(r.status,200,brief);
  assert.match(r.body.suggestion,/SQL/);
 }
 for(const brief of newBriefs){
  const r=await call({draftJob:id(),brief});
  assert.equal(r.status,200,brief);
  assert.doesNotMatch(r.body.suggestion,/SQL|数据记录员|React/);
  assert.equal(r.body.source.map(v=>v.text).join('').replace(/\s/gu,''),brief.replace(/\s/gu,''));
 }
});
import {jobTitle,alteredTitle} from '../lib/recruitment-review/job-claims.mjs';
test('an English sentence after the role does not become the title or allow a role change',()=>{
 const title=brief=>jobTitle({task:'JD_GENERATE',basis:{draftJob:id()},brief});
 const result=title('Position: AI Product Manager. Remote. No prior experience required.');
 assert.equal(result,'AI Product Manager');
 assert.equal(alteredTitle(result,'Position: AI Product Manager.'),false);
 assert.equal(alteredTitle(result,'Position: Product Analyst.'),true);
 assert.equal(title('Job title: Sr. Manager'),'Sr. Manager');
 assert.equal(title('Role: U.S. Operations Specialist'),'U.S. Operations Specialist');
 assert.equal(title('Role: .NET Engineer. No experience required.'),'.NET Engineer');
});

test('a field replacement cannot be used to mix a pasted complete vacancy with a previous role',async t=>{
 const {call,count}=await fixture(t);
 for(const task of ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']){
  for(const replaceField of ['title','roles','skills','cities','type','years']){
   for(const brief of newBriefs){
    assert.equal((await call({...selected,task,brief,replaceField})).status,400,replaceField+': '+brief);
   }
  }
 }
 assert.equal(count(),0);
});
test('a bare title and explicit isolated single-field edits still work',async t=>{
 const {call}=await fixture(t);
 for(const [replaceField,brief] of [['title','市场营销研究助理'],['roles','景观设计助理'],['skills','Python 必须掌握。'],['cities','改成深圳。'],['type','远程'],['years','不要求经验。']]){
  const res=await call({...selected,replaceField,brief});
  assert.equal(res.status,200,replaceField+': '+brief);
  if(replaceField==='skills')assert.doesNotMatch(res.body.suggestion,/SQL/);
  if(replaceField==='title')assert.doesNotMatch(res.body.suggestion,/数据记录员/);
 }
});

test('independent review: full headings, inline hiring and multiple replacement fields stop before dispatch',async t=>{
 const {call,count}=await fixture(t);
 const invalid=[
 ['skills','Software Developer\nResponsibilities: Build APIs\nRequirements: Python'],
 ['title','Hiring Data Analyst requires Python'],
 ['skills','技能：SQL\n工作地点：上海'],
 ['skills','技能：SQL；工作地点：上海'],
 ['skills','Data Scientist\nJob responsibilities: Build models\nRequirements: Python'],
 ['skills','市场运营\n工作职责：负责推广活动\n任职要求：本科'],
 ['skills','JAVA开发\n岗位职责：开发系统\n任职要求：熟悉Spring'],
 ['skills','Could you update the role to Software Developer? Responsibilities: Python'],
 ['title','岗位名称：数据分析师\n任职要求：Python'],
 ['title','Job: Graphic Designer; Skills: Figma'],
 ['title','Position: Engineer requires Python'],
 ['cities','Location: Shanghai\nSkills: Python'],
 ];
 for(const task of ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']){
  for(const [replaceField,brief] of invalid)assert.equal((await call({...selected,task,brief,replaceField})).status,400,task+': '+brief);
 }
 assert.equal(count(),0);
});
test('independent review: matching title labels do not become part of the replacement title',async t=>{
 const {call}=await fixture(t);
 for(const [brief,name] of [['岗位名称：数据分析师','数据分析师'],['Job: Graphic Designer','Graphic Designer'],
  ['Position: Software Developer','Software Developer'],['Role title: Product Manager','Product Manager'],['产品经理 / Product Manager','产品经理 / Product Manager']]){
  const gen=await call({...selected,brief,replaceField:'title'});
  assert.equal(gen.status,200,brief);assert.equal(gen.body.source[0].text,name);
  assert.equal(gen.body.sourceTitle,name);
  assert.doesNotMatch(gen.body.suggestion,/数据记录员/);
 }
});

test('structured vacancy headings are rejected in selected supplement mode, but specific supplemental notes stay valid',async t=>{
 const {call,count}=await fixture(t);
 for(const brief of ['Software Developer\nResponsibilities: Build APIs\nRequirements: Python','市场运营\n工作职责：负责推广活动\n任职要求：本科',
 'Could you update the role to Software Developer? Responsibilities: Python']){
  assert.equal((await call({...selected,brief})).status,400,brief);
 }
 assert.equal(count(),0);
 const result=await call({...selected,brief:'技能：Python；工作地点：上海'});
 assert.equal(result.status,200);assert.match(result.body.suggestion,/SQL/);assert.match(result.body.suggestion,/Python/);
});

test('independent second review: explicit Role label and one-line new-role claims require choice',async t=>{
 const {call,count}=await fixture(t);
 for(const task of ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT']){
  for(const brief of ['Role: Data Scientist','Data Analyst requires Python','高级数据分析师需要Python和SQL',
   'Software Developer must know SQL','数据科学家必须掌握Python','AI产品经理需要了解用户研究']){
   assert.equal((await call({...selected,task,brief,replaceField:'skills'})).status,400,brief);
  }
 }
 assert.equal(count(),0);
});
test('common hiring titles and ordinary skills remain accepted',async t=>{
 const {call}=await fixture(t);
 for(const brief of ['Hiring Manager','Hiring Coordinator','招聘经理','Role: Hiring Manager']){
  const r=await call({...selected,brief,replaceField:'title'});
  assert.equal(r.status,200,brief);
  assert.equal(r.body.source[0].text,brief.replace(/^Role:\s*/,''));
 }
 for(const brief of ['Python 必须掌握。','SQL is required.','熟悉数据库开发需要掌握的知识。','Work with a data analyst.']){
  const r=await call({...selected,brief,replaceField:'skills'});
  assert.equal(r.status,200,brief);
 }
});
