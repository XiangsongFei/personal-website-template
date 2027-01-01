// No network or credentials. Exercise the same SQL and source validation as workerd.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID as id}from'node:crypto'
import {createTrialStore}from'../lib/recruitment-review/trial-engine.mjs'
import {available,carry,configuredTrial,jobs,trialOrg as org,validateTrial,sample}from'../lib/recruitment-review/trial.mjs'
import {editorEnabled}from'../lib/recruitment-review/workspace-gateway.mjs'
import {simulatedMaterials}from'./fixtures/material-adapter.mjs'
import {tasks}from'../lib/recruitment-prompts/instructions.mjs'

const rate={model:'gpt-6.2-sol',priceId:'fictional-only',inputRate:1,outputRate:2,maxInput:50000,maxOutput:5000}
const make=()=>({
 org,owner:id(),hr:id(),reviewer:id(),until:Date.now()+600000,mode:'provider',hold:60000,requests:12,cap:720000,
 rate,funding:{ticket:id(),verifiedPrices:true,exclusive:true,openingCalls:32,openingHeld:3544528000,approvedTotal:3545248000}
})
function sqlite(t){
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 return {db,storage:{
  sql:{exec:(s,...values)=>({toArray:()=>db.prepare(s).all(...values)})},
  transactionSync(fn){
   db.exec('BEGIN IMMEDIATE')
   try{const out=fn();db.exec('COMMIT');return out}
   catch(error){db.exec('ROLLBACK');throw error}
  },
  async sync(){assert.equal(db.isTransaction,false)}
 }}
}
const fake=async(body,change=()=>{})=>{
 const req=JSON.parse(body)
 const src=JSON.parse(req.input)
 const answer=await simulatedMaterials().generate(src)
 change(answer)
 return Response.json({id:'test-'+id(),service_tier:'default',status:'completed',model:req.model,
  usage:{input_tokens:100,output_tokens:10},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]})
}
async function opened(t,p=make()){
 const {db,storage}=sqlite(t)
 assert.ok(validateTrial(p))
 let engine=createTrialStore(storage)
 const call=(actor,cmd,provider)=>engine(p,actor,{org,...cmd},[9,10,11],provider)
 const control=async(actor,action,s)=>call(actor,{op:'trialReview',action,expected:s?.version,stamp:s?.stamp,confirmed:true})
 const first=await control(p.owner,'status')
 const submitted=await control(p.owner,'submit',first.body)
 const grant=await control(p.reviewer,'grant',submitted.body)
 assert.equal(grant.body.state,'test_only')
 const cmd={op:'reviewMaterial',action:'generate',request:id(),expected:0,language:'en',
  task:'JD_GENERATE',job:jobs[0].id,version:1}
 return {db,p,cmd,call,control,grant,restart:()=>{engine=createTrialStore(storage)}}
}
test('closed, single transport, grant pins, explicit funding and old holds',()=>{
 const p=make()
 assert.deepEqual(carry,{batch:'third',heldNanoUSD:3544528000,calls:32})
 assert.equal(configuredTrial({}),null)
 assert.equal(configuredTrial({ECV_REVIEW_TRIAL:'not json'}),null)
 for(const change of [{org:id()},{owner:p.reviewer},{hr:p.owner},{mode:'simulated'},{until:0},{requests:69},{hold:50000},
  {funding:null},...([{exclusive:false},{openingCalls:0},{openingHeld:0},{approvedTotal:3000000000},{ticket:null}].map(x=>({funding:{...p.funding,...x}})))]){
  assert.equal(validateTrial({...p,...change}),false)
 }
 const env={ECV_REVIEW_TRIAL:JSON.stringify(p),ECV_REVIEW_STATE:{getByName:()=>{}},
  ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org}
 assert.equal(available(env,p),false)
 const on={...env,ECV_TRIAL_ENTERPRISE_KEY:'test-only',ECV_TRIAL_PROVIDER:p.funding.ticket}
 assert.equal(available(on,p),true)
 for(const diff of [{ECV_REVIEW_SERVICE:{fetch(){throw Error('offline')}}},{ECV_REVIEW_TRANSPORT:{}},
  {ECV_REVIEW_ORGS:org+','+id()},{ECV_REVIEW_MODE:'off'},{ECV_TRIAL_PROVIDER:id()}]){
  assert.equal(available({...on,...diff},p),false)
  assert.equal(editorEnabled({...on,...diff},org),false)
 }
})
test('a pending call reserves the entire cap, duplicate and conflicting requests cannot redispatch',async t=>{
 const {p,call,cmd,db,restart}=await opened(t,{...make(),cap:60000})
 const started=Promise.withResolvers(),proceed=Promise.withResolvers()
 let count=0
 const provider=async body=>{count++;started.resolve();await proceed.promise;return fake(body)}
 const first=call(p.owner,cmd,provider)
 await started.promise
 assert.equal((await call(p.owner,cmd,provider)).status,503)
 assert.equal((await call(p.owner,{...cmd,brief:'Another role.'},provider)).status,409)
 assert.equal((await call(p.hr,{...cmd,request:id()},provider)).status,429)
 proceed.resolve()
 const result=await first
 assert.equal(result.status,200)
 restart()
 assert.deepEqual((await call(p.owner,cmd,provider)).body,result.body)
 assert.equal(count,1)
 assert.equal(db.prepare('SELECT sum(hold) AS h FROM calls').get().h,60000)
 assert.equal(db.prepare('SELECT held FROM prior').get().held,3544528000)
})
test('reviewer stop while generating withholds output, retains commitment and invalidates access',async t=>{
 const {p,call,cmd,control,grant,db}=await opened(t)
 const r=await call(p.owner,cmd,async body=>{
  assert.equal((await control(p.reviewer,'stop',grant.body)).body.state,'stopped')
  return fake(body)
 })
 assert.equal(r.status,409)
 assert.equal((await call(p.owner,{...cmd,action:'load'})).status,403)
 assert.equal(db.prepare("SELECT count(*) n FROM calls WHERE state='stale' AND proposal IS NULL AND hold>0").get().n,1)
})
for(const name of ['lost','bad citation','unsupported benefit','malformed'])test('holds survive '+name,async t=>{
 const {p,call,cmd,restart,db}=await opened(t)
 let sent=0
 const provider=body=>{
  sent++
  if(name==='lost')throw Error('Simulated loss')
  if(name==='malformed')return Response.json({})
  return fake(body,a=>{
   if(name==='bad citation')a.draft[0].sources=['S999']
   else a.draft[0].text+=' Free accommodation provided.'
  })
 }
 const response=await call(p.owner,cmd,provider)
 assert.equal(response.status,['lost','malformed'].includes(name)?504:422)
 restart()
 assert.equal((await call(p.owner,cmd,provider)).status,503)
 assert.equal(sent,1)
 assert.equal(db.prepare('SELECT sum(hold) AS h FROM calls WHERE proposal IS NULL').get().h,p.hold)
})
test('all six wire tasks: mock output participates, no account or secret fields; explicit evidence and human adoption',async t=>{
 const {p,call,cmd,db}=await opened(t)
 for(const [i,task]of Object.keys(tasks).entries()){
  const input={...cmd,task,request:id(),...(i>=3?{card:sample.id,consent:1}:{}),
    ...(i===3?{job:undefined,version:undefined}:{})}
  const r=await call(p.owner,input,body=>{
   for(const v of [org,p.owner,p.reviewer,p.funding.ticket,sample.id])assert.equal(body.includes(v),false)
   return fake(body,a=>{a.draft.push({text:'Review working draft.',sources:['S01']})})
  })
  assert.equal(r.status,200,task)
  assert.match(r.body.suggestion,/Review working draft/)
  assert.equal(r.body.usage.calls,i+1)
  const save={...input,action:'save',proposal:r.body.proposal,request:id(),text:r.body.suggestion+'\n提供免费食宿。'}
  assert.equal((await call(p.owner,save)).status,200)
  assert.equal((await call(p.owner,{...save,action:'adopt',confirmed:true,expected:1,request:id()})).status,422)
 }
 const usage=db.prepare('SELECT * FROM calls').all()
 assert.equal(usage.length,6)
 assert.ok(usage.every(x=>x.hold===60000&&JSON.parse(x.observation).estimate===120))
})

import {migration,decide} from '../scripts/trial/native.mjs'
import {readFileSync} from 'node:fs'
test('append once with or without gallery, never replace existing namespaces',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../scripts/trial/native.example.json',import.meta.url)))
 for(const gallery of [false,true]){
  const copy=structuredClone(cfg)
  if(gallery){
   copy.migrations.push({tag:'old-gallery',new_sqlite_classes:['PortfolioGrants']})
   copy.durable_objects.bindings.push({name:'ECV_GALLERY_STATE',class_name:'PortfolioGrants'})
  }
  const {appendMigrations,addBindings,remote}=migration(copy)
  assert.equal(remote,false)
  assert.equal(appendMigrations.length,1)
  assert.deepEqual(appendMigrations[0].new_sqlite_classes,['EnterpriseMaterialTrial'])
  copy.durable_objects.bindings.push(...addBindings);copy.migrations.push(...appendMigrations)
  assert.deepEqual(migration(copy).appendMigrations,[])
  assert.throws(()=>migration({...copy,tag:'drift'}))
  assert.throws(()=>migration({...copy,exports:{RecoveryState:{}}}))
 }
})
test('operator readback requires exact decision and plan, no credential or model',async t=>{
 const {p,call}=await opened(t)
 const reviewer=cmd=>call(p.reviewer,cmd).then(r=>r.body)
 const state=await decide(reviewer,p,'status')
 await assert.rejects(decide(reviewer,p,'stop','stop@0@'+state.stamp),/CHECK_LATEST/)
 const result=await decide(reviewer,p,'stop','stop@'+state.version+'@'+state.stamp)
 assert.equal(result.state,'stopped')
 assert.equal(result.certified,false)
 await assert.rejects(decide(reviewer,{...p,hr:id()},'status'),/WRONG_PLAN/)
})

import {trialGateway}from'../lib/recruitment-review/trial-gateway.mjs'
import {planStamp}from'../lib/recruitment-review/trial.mjs'
test('only signed eligibility and empty memberships; trial never performs talent or job queries',async t=>{
 const {p,call,cmd}=await opened(t)
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(p),
  ECV_TRIAL_PROVIDER:p.funding.ticket,ECV_TRIAL_ENTERPRISE_KEY:'test-only',
  ECV_REVIEW_STATE:{getByName:()=>({run:async(actor,stamp,c)=>{
   assert.equal(stamp,planStamp(p))
   return call(actor,c)
  }})}}
 const lookups=[]
 let stages=[9,11],duty=null,member=false
 const read=async c=>{
  lookups.push(c.op)
  if(c.op==='modules')return {stages,duty}
  assert.equal(c.op,'organizations')
  return member?[{}]:[]
 }
 const invoke=(body,who=p.owner)=>trialGateway(env,who,body,read)
 const load={...cmd,org,action:'load'}
 assert.equal((await invoke(load)).status,200)
 assert.deepEqual(lookups,['modules','organizations','modules','organizations'])
 assert.equal((await invoke({op:'modules'})).body.testRoom.card.contact,false)
 member=true
 assert.equal((await invoke(load)).status,403)
 member=false;duty='operations'
 assert.equal((await invoke(load)).status,403)
 duty=null;stages=[9]
 assert.equal((await invoke(load)).status,403)
 stages=[9,10,11]
 assert.equal((await invoke({...load,actor:p.hr})).status,400)
 assert.equal((await invoke({...load,op:'inspect'})).status,403)
 const review={op:'trialReview',org,action:'status'}
 assert.equal((await invoke(review,p.reviewer)).status,403)
 duty='review'
 assert.equal((await invoke(review,p.reviewer)).status,200)
})
test('changed roster or expired plan stops access; declined applications require fresh review',async t=>{
 const {p,call,control,grant,cmd,db}=await opened(t)
 const prior={...p}
 const query={...cmd,action:'load'}
 p.hr=id()
 assert.equal((await call(p.owner,query)).status,403)
 Object.assign(p,prior)
 p.until=Date.now()-1
 assert.equal((await call(p.owner,query)).status,403)
 Object.assign(p,prior)
 const closed=await control(p.reviewer,'stop',grant.body)
 const pending=await control(p.owner,'submit',closed.body)
 const declined=await control(p.reviewer,'decline',pending.body)
 assert.equal(declined.body.state,'declined')
 assert.equal((await control(p.reviewer,'grant',pending.body)).status,409)
 assert.equal((await call(p.owner,query)).status,403)
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,0)
})

test('1280: explicit interview truncation is not an unknown bill or an invitation to retry',async t=>{
 const {p,cmd,db,call,restart}=await opened(t,{...make(),rate:{...rate,maxOutput:1280}})
 const question={...cmd,task:'INTERVIEW_QUESTIONS',card:sample.id,consent:1}
 let attempts=0
 const model=async raw=>{
  attempts++
  const request=JSON.parse(raw)
  assert.equal(request.max_output_tokens,1280)
  return Response.json({id:'only-fixture',model:rate.model,status:'incomplete',
   incomplete_details:{reason:'max_output_tokens'},service_tier:'default',usage:{input_tokens:352,output_tokens:1280},
   output:[{type:'message',content:[{type:'output_text',text:'{"unfinished":'}]}]})
 }
 const response=await call(p.owner,question,model)
 assert.equal(response.status,422)
 assert.equal(response.body.code,'OUTPUT_TRUNCATED')
 assert.equal(response.body.retry,false)
 assert.equal(response.body.proposal,undefined)
 restart()
 const again=await call(p.owner,question,model)
 assert.equal(again.body.code,'OUTPUT_TRUNCATED')
 assert.equal(attempts,1)
 const rec=db.prepare('SELECT state,hold,observation,proposal FROM calls').get()
 assert.equal(rec.state,'invalid')
 assert.equal(rec.hold,p.hold)
 assert.equal(rec.proposal,null)
 const obs=JSON.parse(rec.observation)
 assert.equal(obs.output,1280)
 assert.equal(obs.input,352)
 assert.equal(obs.estimate,2912)
 assert.equal(obs.reason,'OUTPUT_TRUNCATED')
 assert.ok(!rec.observation.includes('unfinished'))
 assert.equal(db.prepare('select count(*) n from drafts').get().n,0)
})

test('formal operator path separately reads submitted, declined, granted and stopped versions without generating',async t=>{
 const p=make(),{storage,db}=sqlite(t);
 const engine=createTrialStore(storage);
 const commands=[];
 const api=actor=>async cmd=>{
   commands.push(cmd.action);
   const r=await engine(p,actor,cmd,[9,11],()=>assert.fail('provider must stay unused'));
   assert.equal(r.status,200);
   return r.body;
 };
 const owner=api(p.owner),reviewer=api(p.reviewer);
 const token=(action,state)=>[action,state.version,state.stamp].join('@');
 assert.equal(validateTrial({...p,reviewer:p.owner}),false);
 let state=await decide(owner,p,'status');
 assert.equal(state.state,'unreviewed');
 await assert.rejects(decide(owner,p,'grant',token('grant',state)),/ROLE/);
 await assert.rejects(decide(reviewer,p,'submit',token('submit',state)),/ROLE/);
 await assert.rejects(decide(owner,p,'submit'),/CHECK_LATEST_VERSION/);
 for(const [action,expected] of [['submit','submitted'],['decline','declined'],['submit','submitted'],['grant','test_only'],['stop','stopped']]){
   const act=action==='submit'?owner:reviewer;
   const before=state;
   const received=await decide(act,p,action,token(action,before));
   state=await decide(reviewer,p,'status');
   assert.equal(state.state,expected);
   assert.equal(state.version,received.version);
   assert.equal(state.version,before.version+1);
   assert.equal(state.certified,false);
   await assert.rejects(decide(act,p,action,token(action,before)),/CHECK_LATEST_VERSION/);
 }
 assert.deepEqual(commands.filter(k=>k!=='status'),['submit','decline','submit','grant','stop']);
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,0);
});
