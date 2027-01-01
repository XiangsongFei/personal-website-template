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
