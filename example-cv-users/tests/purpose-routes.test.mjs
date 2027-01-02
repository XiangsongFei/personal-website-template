import {createHash} from 'node:crypto';
import {planStamp} from '../lib/recruitment-review/trial.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {routeName,decodeRoutes} from '../lib/ai/purpose-routes.mjs';
import {translationPlan,translateCompany} from '../lib/company/translation.mjs';
import {personalPlan} from '../lib/matching/guidance-server.mjs';
import {trialOrg as org,available,validateTrial} from '../lib/recruitment-review/trial.mjs';
import {emptyCompany} from '../lib/company/model.ts';
import {digestText} from '../lib/company/translation-fields.ts';
const textName='USERS_OWNER_AI_OPENAI_KEY', hiringName='ECV_RECRUITMENT_AI_KEY';
function setup(){
 const actor=id(),personal=id(),now=Date.now(),until=now+300000;
 const routes={layout:'by-purpose-v1',translation:id(),enterprise:id(),seeker:id()};
 const plan={owner:actor,org,epoch:3,validUntil:until,approval:id(),receipt:id(),issuedAt:now-3000,virtual:true};
 const trans={actor,org,epoch:3,until,cap:1,mode:'provider',model:'gpt-6.2-sol'};
 const ticket={...trans,purpose:'company-translation-v1',approval:plan.approval,ticket:routes.translation,credentialPurpose:'text-v1',state:'active',issuedAt:now-2000};
 const rate={model:'gpt-6.2-sol',priceId:'offline-fixture-only',inputRate:1,outputRate:2,maxInput:50000,maxOutput:5000};
 const batch={policy:'independent-pilot-v2',batchId:routes.enterprise,approvedNanoUSD:360000,requestLimit:6,approvalDigest:'a'.repeat(64),approved:true,enabled:true};
 const hiring={org,owner:actor,reviewer:id(),until,mode:'provider',hold:60000,requests:6,cap:360000,rate,providerBatch:batch,providerReview:{exclusive:true,verifiedPrices:true,syntheticOnly:true,verifiedSubjects:true}};
 const personalGrant={mode:'personal-guide-v1',actor:personal,ticket:routes.seeker,until,budgetNanoUSD:120000,limit:2,rate};
 const trial={org,owner:actor,hr:id(),mode:'simulated',until,requests:5,hold:1,cap:60,simulatedReviewer:{id:id(),appointment:id(),expiresAt:until}};
 const env={ECV_REVIEW_TRIAL:JSON.stringify(trial),ECV_AI_PURPOSE_ROUTES:JSON.stringify(routes),[textName]:'synthetic-text-only',[hiringName]:'synthetic-jobs-only',
   ECV_COMPANY_TRANSLATION:JSON.stringify(trans),ECV_COMPANY_TRANSLATION_APPROVAL:JSON.stringify(ticket),
   ECV_SEEKER_GUIDE:JSON.stringify(personalGrant),ECV_SEEKER_METER:{getByName(){throw Error('offline');}},
   ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_TRIAL_PROVIDER:batch.batchId,
   ECV_TRIAL_ALLOCATION_DIGEST:batch.approvalDigest,ECV_REVIEW_STATE:{getByName(){throw Error('offline');}}};
 return {env,routes,plan,actor,personal,ticket,trans,hiring};
}
test('two explicit binding names, three independent grants; no response contains credentials',()=>{
 const {env,routes,plan,actor,personal,hiring}=setup();
 assert.equal(routeName(env,'translation',routes.translation),textName);
 for(const lane of ['enterprise','seeker'])assert.equal(routeName(env,lane,routes[lane]),hiringName);
 assert.ok(validateTrial(hiring));assert.ok(available(env,hiring));
 assert.ok(translationPlan(env,plan,actor));assert.ok(personalPlan(env,personal));
 assert.ok(!personalPlan(env,actor));assert.ok(!translationPlan(env,plan,personal));
 assert.doesNotMatch(JSON.stringify([translationPlan(env,plan,actor),personalPlan(env,personal)]),/synthetic-(jobs|text)-only/);
});
test('no fallback when route policy absent',()=>{
 const {env,plan,actor,personal,hiring}=setup();delete env.ECV_AI_PURPOSE_ROUTES;
 assert.ok(!translationPlan(env,plan,actor));assert.ok(!personalPlan(env,personal));assert.ok(!available(env,hiring));
});
for(const type of ['collision','typo','missing','aliased-ticket','non-id','broken','extra','wrong-version']){
 test('close ambiguous policy: '+type,()=>{
  const {env,routes,plan,actor,personal,hiring}=setup();
  switch(type){
   case 'collision':env[hiringName]=env[textName];break;
   case 'typo':routes.hire=routes.enterprise;delete routes.enterprise;break;
   case 'missing':delete routes.seeker;break;
   case 'aliased-ticket':routes.seeker=routes.translation;break;
   case 'non-id':routes.translation='text';break;
   case 'extra':routes.other='override';break;
   case 'wrong-version':routes.layout='maybe';break;
  }
  env.ECV_AI_PURPOSE_ROUTES=type==='broken'?'{':JSON.stringify(routes);
  assert.ok(!translationPlan(env,plan,actor));assert.ok(!personalPlan(env,personal));assert.ok(!available(env,hiring));
 });
}
for(const lane of ['translation','enterprise','seeker']){
 test('switch off independently: '+lane,()=>{
  const {env,routes,plan,actor,personal,hiring}=setup();
  routes[lane]=null;env.ECV_AI_PURPOSE_ROUTES=JSON.stringify(routes);
  assert.equal(!!translationPlan(env,plan,actor),lane!=='translation');
  assert.equal(!!personalPlan(env,personal),lane!=='seeker');
  assert.equal(!!available(env,hiring),lane!=='enterprise');
 });
}
test('a shared project credential cannot replace a signoff, a staff review record or a personal meter',()=>{
 const {env,plan,actor,personal,hiring}=setup();
 delete env.ECV_COMPANY_TRANSLATION_APPROVAL;delete env.ECV_SEEKER_METER;delete env.ECV_TRIAL_ALLOCATION_DIGEST;
 assert.ok(!translationPlan(env,plan,actor));assert.ok(!personalPlan(env,personal));assert.ok(!available(env,hiring));
});
for(const patch of [{state:'stopped'},{issuedAt:null},{credentialPurpose:'unknown'},{ticket:id()},{actor:id()},{cap:4}]){
 test('wrong or outdated translation permission: '+Object.keys(patch)[0],()=>{
  const {env,plan,actor,ticket}=setup();
  env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify({...ticket,...patch});
  assert.ok(!translationPlan(env,plan,actor));
 });
}
test('synthetic provider only: one approved translation, no retries or contact data, no personal charges',async t=>{
 const {env,plan,actor}=setup(),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const draft=emptyCompany(),state=()=>({draft,version:1,epoch:3});
 const sql=(q,...p)=>db.prepare(q).all(...p);
 let sent=0;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  sent++;assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(init.headers.authorization,'Bearer synthetic-text-only');
  const out=JSON.parse(init.body);assert.equal(out.store,false);assert.equal(JSON.parse(out.input).text,'虚构花园有 2 条步道。');
  return Response.json({status:'completed',model:'gpt-6.2-sol',service_tier:'default',usage:{input_tokens:20,output_tokens:7},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion:'The fictional garden has 2 trails.',change_notes:[],facts_to_confirm:[]})}]}]});
 });
 const cmd={op:'companySite',org,translationMode:'provider',epoch:3,action:'suggestTranslation',expected:1,field:'introduction',item:null,source:'zh',target:'en',text:'虚构花园有 2 条步道。',request:id(),targetDigest:await digestText(''),sourceDigest:await digestText('')};
 const trial=(c=cmd)=>translateCompany(env,plan,actor,c,sql,state,()=>true);
 assert.equal((await trial({...cmd,text:'其他内容'})).status,403);
 assert.equal(sent,0);const r=await trial();assert.equal(r.status,200);
 assert.equal(r.body.text,'The fictional garden has 2 trails.');
 assert.equal((await trial()).status,409);assert.equal(sent,1);
 assert.equal(sql('select count(*) n from company_translations')[0].n,1);
 assert.equal(sql('select status from company_translations')[0].status,'ready');
});
import {check} from '../scripts/ai-purpose-check.mjs';
test('operator dry check: labels only, no credential material, no approval',()=>{
 const {routes,env}=setup(),off={layout:'by-purpose-v1',enterprise:null,translation:null,seeker:null};
 const inactive={routes:off,translation:null,enterprise:null,seeker:null,bindings:[]};
 assert.equal(check(inactive).state,'ALL_OFF');
 assert.equal(check({...inactive,bindings:['junk']}).state,'BLOCKED');
 assert.equal(check({...inactive,routes}).state,'BLOCKED');
 const single={...inactive,routes:{...off,seeker:routes.seeker},bindings:['ECV_RECRUITMENT_AI_KEY','ECV_SEEKER_METER'],seeker:JSON.parse(env.ECV_SEEKER_GUIDE)};
 assert.equal(check(single).state,'METADATA_ONLY');
 assert.equal(check(single).productionApproved,false);
 assert.equal(check({...single,bindings:['USERS_OWNER_AI_OPENAI_KEY']}).state,'BLOCKED');
 assert.equal(check({...single,routes:{...single.routes,seeker:id()}}).state,'BLOCKED');
});
test('billing cap includes history: fail closed, never overwrite it',async t=>{
 const {env,plan,actor}=setup(),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const draft=emptyCompany(),state=()=>({draft,version:1,epoch:3});
 const sql=(q,...p)=>db.prepare(q).all(...p);
 let sent=0;t.mock.method(globalThis,'fetch',async()=>{sent++;return new Response(null,{status:503})});
 const cmd={op:'companySite',org,translationMode:'provider',epoch:3,action:'suggestTranslation',expected:1,field:'introduction',item:null,source:'zh',target:'en',text:'虚构花园有 2 条步道。',request:id(),targetDigest:await digestText(''),sourceDigest:await digestText('')};
 const run=()=>translateCompany(env,plan,actor,cmd,sql,state,()=>true);
 assert.equal((await run()).status,503);assert.equal(sent,1);
 cmd.request=id();assert.equal((await run()).status,409);assert.equal(sent,1);
 assert.equal(sql('SELECT count(*) n FROM company_translations')[0].n,1);
});
test('one-use text plan with no employer grant never authorizes employer or seeker AI',()=>{
 const {env,routes,plan,actor,personal,hiring}=setup();
 delete env.ECV_RECRUITMENT_AI_KEY;
 assert.ok(translationPlan(env,plan,actor));
 assert.ok(!personalPlan(env,personal));assert.ok(!available(env,hiring));
 assert.ok(!routeName(env,'translation',routes.enterprise));
 assert.ok(!routeName(env,'unknown',routes.translation));
});

for(const which of ['id','appointment','hr']){
 test('a reviewer appointment or HR identity is not a translation grant: '+which,()=>{
  const {env,plan,routes,ticket,actor}=setup(),trial=JSON.parse(env.ECV_REVIEW_TRIAL);
  const reuse=which==='hr'?trial.hr:trial.simulatedReviewer[which];
  env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify({...ticket,ticket:reuse});
  env.ECV_AI_PURPOSE_ROUTES=JSON.stringify({...routes,translation:reuse});
  assert.ok(!translationPlan(env,plan,actor));
 });
}
for(const which of ['org','owner','reviewer','hr']){
 test('a formal hiring batch is not an identity: '+which,()=>{
  const {env,routes,hiring}=setup();hiring.hr=id();
  const reuse=hiring[which];hiring.providerBatch.batchId=reuse;
  env.ECV_AI_PURPOSE_ROUTES=JSON.stringify({...routes,enterprise:reuse});
  env.ECV_TRIAL_PROVIDER=reuse;
  assert.ok(!available(env,hiring));
 });
}
test('no expired or absent appointment for shared translation in the virtual workspace',()=>{
 const {env,plan,actor}=setup(),trial=JSON.parse(env.ECV_REVIEW_TRIAL);
 trial.simulatedReviewer.expiresAt=Date.now()-1000;
 env.ECV_REVIEW_TRIAL=JSON.stringify(trial);assert.ok(!translationPlan(env,plan,actor));
 delete env.ECV_REVIEW_TRIAL;assert.ok(!translationPlan(env,plan,actor));
});

test('metadata preflight accepts one separately ticketed translation and blocks expired or pending history',()=>{
 const {env,plan,actor,ticket,trans}=setup(),trial=JSON.parse(env.ECV_REVIEW_TRIAL);
 const lease={...plan,mode:'virtual-site-v1',confirmed:true,slug:'fictional-studio'};delete lease.virtual;
 const stamp=createHash('sha256').update(JSON.stringify(planStamp(trial))).digest('hex');
 const status={org,role:'owner',mode:'simulated',synthetic:true,certified:false,state:'test_only',stamp,version:2,
  receipt:{org,id:lease.receipt,at:lease.issuedAt-1000,mode:'simulated',certified:false,action:'grant',stamp,version:2,state:'test_only'}};
 const input={routes:{layout:'by-purpose-v1',translation:ticket.ticket,seeker:null,enterprise:null},
 bindings:[textName],enterprise:null,seeker:null,translation:{trial,preview:{mode:'synthetic-owner-v1',owner:actor,until:trans.until},
  lease,status,translation:trans,approval:ticket,bindings:['ECV_COMPANY_STORE','ECV_COMPANY_ADDRESSES','ECV_REVIEW_STATE',textName],used:0,requested:1}};
 const r=check(input);assert.equal(r.state,'METADATA_ONLY');assert.equal(r.dispatches,0);
 input.translation.used=1;assert.equal(check(input).state,'BLOCKED');
 input.translation.used=0;ticket.state='revoked';assert.equal(check(input).state,'BLOCKED');
});
test('independent staged hiring allocation; no activation of translation or automatic execution',()=>{
 const {env,hiring,routes}=setup();
 const projection={mode:'private-v1',workspace:org,bindingName:hiringName,batchId:routes.enterprise,
   allocationDigest:hiring.providerBatch.approvalDigest,dedicatedRecruitmentBindingRecorded:true,
   independentApprovalRecorded:true,formalReviewSeatRecorded:true,isolated:true,noExternalContact:true,remainingCalls:6,remainingNanoUSD:360000};
 const input={routes:{...routes,translation:null,seeker:null},bindings:[hiringName],enterprise:{plan:hiring,projection},seeker:null,translation:null};
 assert.equal(check(input).state,'METADATA_ONLY');
 input.routes.translation=routes.translation;assert.equal(check(input).state,'BLOCKED');
 input.routes.translation=null;projection.formalReviewSeatRecorded=false;assert.equal(check(input).state,'BLOCKED');
});

test('active copy grant never appears as all-off in three-lane preflight',()=>{
 const cfg={layout:'by-purpose-v1',enterprise:null,translation:null,seeker:null,copy:id()};
 const payload={routes:cfg,bindings:[],translation:null,enterprise:null,seeker:null};
 assert.equal(check(payload).state,'BLOCKED');
 assert.equal(check(payload).copy,'SEPARATE_COPY_REVIEW_REQUIRED');
 cfg.copy=null;
 assert.equal(check(payload).state,'ALL_OFF');
});
