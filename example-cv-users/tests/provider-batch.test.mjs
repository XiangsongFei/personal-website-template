// Offline, synthetic rate-card and in-memory response bodies only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {available,configuredTrial,jobs,planStamp,trialOrg as org,validateTrial} from '../lib/recruitment-review/trial.mjs';
import {createTrialStore} from '../lib/recruitment-review/trial-engine.mjs';
import {simulatedMaterials} from './fixtures/material-adapter.mjs';

const hash=v=>createHash('sha256').update(v).digest('hex');
const make=()=>({
 org,owner:id(),hr:id(),reviewer:id(),until:Date.now()+600000,mode:'provider',hold:60000,requests:100,cap:5000000000,
 rate:{model:'gpt-6.2-sol',priceId:'offline-fixture',inputRate:1,outputRate:2,maxInput:50000,maxOutput:5000},
 providerBatch:{batchId:id(),approvedNanoUSD:5000000000,requestLimit:100,accountedDigest:hash('synthetic legacy closure'),approved:true,enabled:true},
 providerReview:{exclusive:true,verifiedPrices:true,syntheticOnly:true,verifiedSubjects:true,sourceDigests:[hash('Concert stage staff.')]},
});
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const sql={exec:(q,...a)=>({toArray:()=>db.prepare(q).all(...a)})};
 const storage={sql,transactionSync(fn){db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}},
  async sync(){assert.equal(db.isTransaction,false);}};
 let engine=createTrialStore(storage);
 const call=(p,actor,x,mock)=>engine(p,actor,{org,...x},[9,10,11],mock);
 const control=(p,actor,action,s)=>call(p,actor,{op:'trialReview',action,confirmed:true,expected:s?.version,stamp:s?.stamp});
 const grant=async p=>{
  const pre=await control(p,p.owner,'status');
  assert.equal(pre.status,200);
  const applied=await control(p,p.owner,'submit',pre.body);
  assert.equal(applied.status,200);
  const yes=await control(p,p.reviewer,'grant',applied.body);
  assert.equal(yes.body.state,'test_only');
  return yes.body;
 };
 return {call,control,grant,db,restart(){engine=createTrialStore(storage);}};
}
const command=()=>({op:'reviewMaterial',task:'JD_GENERATE',job:jobs[0].id,version:1,action:'generate',language:'en',request:id(),expected:0});
async function result(raw,attempt,input=100){
 if(attempt!==undefined)assert.match(attempt,/^[0-9a-f-]{36}$/);
 const {model,input:body}=JSON.parse(raw);
 const answer=await simulatedMaterials().generate(JSON.parse(body));
 return Response.json({id:'offline-'+id(),status:'completed',service_tier:'default',model,usage:{input_tokens:input,output_tokens:20},
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
}
test('a separate signed-off configuration is required; legacy funding remains sealed',()=>{
 const p=make();
 assert.equal(validateTrial(p),true);
 for(const change of [{mode:'simulated'},{cap:5000000001},{requests:101},{funding:{}},{simulatedReviewer:{}},{providerReview:undefined}]){
  assert.equal(validateTrial({...p,...change}),false);
 }
 for(const change of [{approved:false},{enabled:false},{accountedDigest:'n/a'},{requestLimit:101},{approvedNanoUSD:5000000001}]){
  assert.equal(validateTrial({...p,providerBatch:{...p.providerBatch,...change}}),false);
 }
 for(const change of [{syntheticOnly:false},{exclusive:false},{verifiedPrices:false},{verifiedSubjects:false},{sourceDigests:['bad']}]){
  assert.equal(validateTrial({...p,providerReview:{...p.providerReview,...change}}),false);
 }
 const env={USERS_MODE:'production',ECV_REVIEW_MODE:'private-v1',ECV_TRIAL_ENTERPRISE_KEY:'offline-only',
  ECV_REVIEW_TRIAL:JSON.stringify(p),ECV_REVIEW_ORGS:org,ECV_REVIEW_STATE:{getByName(){throw Error('not called');}},
  ECV_TRIAL_ACCOUNTED_DIGEST:p.providerBatch.accountedDigest,ECV_TRIAL_PROVIDER:p.providerBatch.batchId};
 assert.ok(available(env,configuredTrial(env)));
 for(const change of [{ECV_TRIAL_ACCOUNTED_DIGEST:'invalid'},{ECV_TRIAL_PROVIDER:id()},{ECV_TRIAL_ENTERPRISE_KEY:''}]){
  assert.equal(available({...env,...change},p),false);
 }
 const old={...p,requests:2,cap:120000,funding:{ticket:id(),exclusive:true,verifiedPrices:true,
    openingCalls:32,openingHeld:3544528000,approvedTotal:3550000000}};
 delete old.providerBatch;delete old.providerReview;
 assert.equal(validateTrial(old),true);
 assert.equal(available({...env,ECV_TRIAL_PROVIDER:old.funding.ticket},old),false);
 assert.notEqual(planStamp(p),planStamp(old));
});
test('fresh formal review, single batch identity and separate immutable historical counts',async t=>{
 const p=make(),{call,control,grant,db,restart}=fixture(t);
 const simulation={...p,mode:'simulated',cap:1000000};
 delete simulation.providerBatch;delete simulation.providerReview;delete simulation.rate;
 await grant(simulation);
 const cmd=command();
 const forbidden=()=>{throw Error('Must not execute');};
 assert.equal((await call(p,p.owner,cmd,forbidden)).status,403);
 assert.equal((await control(p,p.reviewer,'status')).body.state,'unreviewed');
 const live=await grant(p);
 assert.equal((await call(p,p.owner,cmd,result)).status,200);
 restart();
 assert.equal((await call(p,p.owner,cmd,forbidden)).status,200);
 const totals=await control(p,p.reviewer,'status');
 assert.equal(totals.body.usage.calls,1);assert.equal(totals.body.usage.outstanding,60000);
 assert.equal(totals.body.usage.estimated,140);
 assert.equal(totals.body.prior.heldNanoUSD,3544528000);
 assert.equal(db.prepare('select calls from prior').get().calls,32);
 const another={...p,providerBatch:{...p.providerBatch,batchId:id()}};
 assert.equal((await control(another,p.owner,'status')).status,403);
 assert.equal((await control(p,p.reviewer,'stop',live)).status,200);
 assert.equal((await call(p,p.owner,command(),forbidden)).status,403);
 await grant(p);
 assert.equal((await control(p,p.reviewer,'status')).body.usage.calls,1);
});
test('unlisted free text is not dispatched or counted; attested synthetic inputs pass',async t=>{
 const p=make(),{call,grant,db}=fixture(t);
 await grant(p);
 const cmd={...command(),draftJob:id(),job:undefined,version:undefined};
 assert.equal((await call(p,p.owner,{...cmd,brief:'Unapproved content.'},result)).status,403);
 assert.equal(db.prepare('select count(*) n from calls').get().n,0);
 assert.equal((await call(p,p.owner,{...cmd,brief:'Concert stage staff.'},result)).status,200);
});
test('100 attempts shared by both approved actors; changing the model cannot reset the count',async t=>{
 const p=make(),{call,grant,control,restart}=fixture(t);
 await grant(p);
 for(let i=0;i<99;i++)assert.equal((await call(p,i%2?p.owner:p.hr,command(),result)).status,200);
 const q={...p,rate:{...p.rate,model:'gpt-6.3-astra',priceId:'offline-second'}};
 assert.equal((await control(q,p.owner,'status')).body.state,'unreviewed');
 await grant(q);restart();
 assert.equal((await call(q,p.owner,command(),result)).status,200);
 assert.equal((await call(q,p.hr,command(),result)).status,429);
 assert.equal((await control(q,q.reviewer,'status')).body.usage.calls,100);
});
test('unknown receipt, redirect and late reply preserve the full reservation',async t=>{
 const p={...make(),hold:1500000000}, {grant,call,db,control,restart}=fixture(t);
 const yes=await grant(p);
 const lost=command();
 assert.equal((await call(p,p.owner,lost,()=>{throw Error('offline');})).status,504);
 restart();
 assert.equal((await call(p,p.owner,lost,result)).status,503);
 assert.equal((await call(p,p.owner,command(),()=>new Response(null,{status:307}))).status,504);
 const stale=await call(p,p.owner,command(),async body=>{
  assert.equal((await control(p,p.reviewer,'stop',yes)).status,200);
  return result(body);
 });
 assert.equal(stale.status,409);
 await grant(p);
 assert.equal((await call(p,p.owner,command(),result)).status,429);
 assert.equal(db.prepare('SELECT count(*) n FROM calls WHERE proposal IS NOT NULL').get().n,0);
 const status=await control(p,p.reviewer,'status');
 assert.equal(status.body.usage.outstanding,4500000000);
 assert.equal(status.body.usage.unknown,2);assert.equal(status.body.usage.stale,1);
});
test('a rate overrun holds the batch for investigation, even if capacity remains',async t=>{
 const p=make(),{grant,call,db,control,restart}=fixture(t);
 await grant(p);
 const r=await call(p,p.owner,command(),(body,attempt)=>result(body,attempt,70000));
 assert.equal(r.status,422);
 assert.equal((await control(p,p.reviewer,'status')).body.usage.overrun,1);
 restart();
 assert.equal((await call(p,p.owner,command(),result)).status,429);
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,1);
});
test('in-flight duplicate, changed input, simultaneous cap and shutdown after durable reserve',async t=>{
 const p={...make(),cap:60000}, {grant,call,control,restart,db}=fixture(t);
 await grant(p);
 const start=Promise.withResolvers(),release=Promise.withResolvers();
 const cmd=command();
 let outgoing=0;
 const slow=async(raw,attempt)=>{outgoing++;start.resolve();await release.promise;return result(raw,attempt);};
 const initial=call(p,p.owner,cmd,slow);
 await start.promise;
 assert.equal(db.prepare("select state from calls").get().state,'reserved');
 assert.equal((await call(p,p.owner,cmd,result)).status,503);
 assert.equal((await call(p,p.owner,{...cmd,brief:'Concert stage staff.'},result)).status,409);
 assert.equal((await call(p,p.hr,command(),result)).status,429);
 restart();
 assert.equal((await control(p,p.reviewer,'status')).body.usage.pending,1);
 assert.equal((await call(p,p.owner,cmd,result)).status,503);
 release.resolve();assert.equal((await initial).status,200);
 assert.equal(outgoing,1);
 const audit=db.prepare('SELECT model,price_id,hold FROM provider_attempts').get();
 assert.equal(audit.model,p.rate.model);assert.equal(audit.price_id,p.rate.priceId);assert.equal(audit.hold,p.hold);
});

function standalone(count=2,amount=120000){
 const p=make();
 return {...p,cap:amount,requests:count,providerBatch:{
  policy:'independent-pilot-v2',batchId:id(),approvalDigest:hash('local separate approval'),
  requestLimit:count,approvedNanoUSD:amount,approved:true,enabled:true
 }};
}
test('an independently approved pilot has finite explicit caps, no legacy reconciliation flag or inherited review',async t=>{
 const p=standalone();
 const env={USERS_MODE:'production',ECV_REVIEW_MODE:'private-v1',ECV_TRIAL_ENTERPRISE_KEY:'offline-only',
  ECV_REVIEW_TRIAL:JSON.stringify(p),ECV_REVIEW_ORGS:org,ECV_REVIEW_STATE:{getByName(){throw Error('not called')}},
  ECV_TRIAL_PROVIDER:p.providerBatch.batchId,ECV_TRIAL_ALLOCATION_DIGEST:p.providerBatch.approvalDigest};
 assert.equal(validateTrial(p),true);
 assert.ok(available(env,configuredTrial(env)));
 for(const v of [undefined,hash('an old approval')])
  assert.equal(available({...env,ECV_TRIAL_ALLOCATION_DIGEST:v},p),false);
 for(const limits of [[0,120000],[1,59999],[1,Infinity],[0.5,120000],[1,Number.MAX_SAFE_INTEGER+1]])
  assert.equal(validateTrial(standalone(...limits)),false);
 assert.equal(validateTrial(standalone(101,5000000001)),true);
 for(const change of [{requestLimit:1},{approvedNanoUSD:119999},{approved:false},{enabled:false},{accountedDigest:hash('old')},{policy:'unknown'},{approvalDigest:''}])
  assert.equal(validateTrial({...p,providerBatch:{...p.providerBatch,...change}}),false);
 const {call,grant,restart,control}=fixture(t);
 const fail=()=>{throw Error('not permitted');};
 const x=command();
 assert.equal((await call(p,p.owner,x,fail)).status,403);
 await grant(p);
 assert.equal((await call(p,p.owner,x,result)).status,200);
 assert.equal((await call(p,p.owner,x,fail)).status,200);
 assert.equal((await call(p,p.hr,command(),fail)).status,504);
 restart();
 assert.equal((await call(p,p.owner,command(),fail)).status,429);
 const report=(await control(p,p.reviewer,'status')).body;
 assert.equal(report.usage.outstanding,120000);
 assert.equal(report.usage.unknown,1);
 assert.equal(report.prior.calls,32);
 assert.equal(report.prior.heldNanoUSD,3544528000);
 for(const changed of [{approvalDigest:hash('other')},{batchId:id()}])
  assert.equal((await control({...p,providerBatch:{...p.providerBatch,...changed}},p.owner,'status')).status,403);
});

test('separate review for interactive fictional briefs, owner consent, isolation and recovery',async t=>{
 const p=standalone(3,180000),{call,grant,control,restart,db}=fixture(t);
 await grant(p);
 const next={...p,providerReview:{...p.providerReview,interactive:'owner-fictional-v1'}};
 assert.equal(validateTrial(next),true);
 assert.equal((await control(next,next.owner,'status')).body.state,'unreviewed');
 const cmd={...command(),draftJob:id(),job:undefined,version:undefined,brief:'Landscape documentation assistant.'};
 const deny=()=>assert.fail('no provider allowed');
 assert.equal((await call(next,p.owner,{...cmd,confirmed:true},deny)).status,403);
 await grant(next);
 for(const [actor,fields] of [[p.hr,{}],[p.owner,{confirmed:false}],[p.owner,{brief:'Contact lab@example.invalid'}],
  [p.owner,{brief:'Telephone +1 213 555 0101'}],[p.owner,{brief:'https://example.invalid'}]]){
  assert.equal((await call(next,actor,{...cmd,confirmed:true,...fields},deny)).status,403);
 }
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,0);
 const generate={...cmd,confirmed:true};
 const r=await call(next,p.owner,generate,(raw,attempt)=>{
   const {source}=JSON.parse(JSON.parse(raw).input);
   assert.deepEqual(source.map(s=>s.text),[cmd.brief]);
   return result(raw,attempt);
 });
 assert.equal(r.status,200);
 restart();
 assert.equal((await call(next,p.owner,generate,deny)).status,200);
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,1);
 assert.equal(validateTrial({...make(),providerReview:next.providerReview}),false);
});
