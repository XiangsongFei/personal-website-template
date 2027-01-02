import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {trialOrg as org} from '../lib/recruitment-review/trial.mjs';
import {emptyCompany} from '../lib/company/model.ts';
import {refinementAction,refinementPlan,refinementUsage} from '../lib/company/refinement.mjs';
import {copySamples} from '../lib/company/refinement-samples.ts';
import {companyApi,createCompanyEngine} from '../lib/company/service.mjs';
import {virtualPlan} from '../lib/company/virtual.mjs';
import {digestText} from '../lib/company/translation-fields.ts';
import {routeName} from '../lib/ai/purpose-routes.mjs';
function lab(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},transactionSync(fn){db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const now=Date.now(),until=now+60000,owner=id(),epoch=1;
 const trial={org,owner,mode:'simulated',until,requests:5,hold:1,cap:60,simulatedReviewer:{id:id(),appointment:id(),expiresAt:until}};
 const lease={mode:'virtual-site-v1',org,owner,receipt:id(),approval:id(),epoch,issuedAt:now-2000,validUntil:until,confirmed:true,slug:'fictional-studio'};
 const status={org,role:'owner',mode:'simulated',synthetic:true,certified:false,state:'test_only',stamp:'local-fixture',version:2,
  receipt:{org,id:lease.receipt,at:now-3000,mode:'simulated',certified:false,action:'grant',stamp:'local-fixture',version:2,state:'test_only'}};
 const routes={layout:'by-purpose-v1',translation:id(),copy:id(),enterprise:null,seeker:null};
 const grant={purpose:'company-refinement-v1',credentialPurpose:'text-v1',ticket:routes.copy,approval:lease.approval,actor:owner,org,
  epoch,model:'gpt-6.2-sol',issuedAt:now-1000,until,state:'active',cap:1,priceId:'fixture',inputNanoUSDPerToken:1,outputNanoUSDPerToken:2,maxNanoUSD:50000};
 let engine=createCompanyEngine(storage),calls=0,reply='虚构花园设有 2 条步道。';
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(trial),
  ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner,until}),ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),
  ECV_AI_PURPOSE_ROUTES:JSON.stringify(routes),USERS_OWNER_AI_OPENAI_KEY:'offline-text-fixture',ECV_RECRUITMENT_AI_KEY:'offline-jobs-fixture',
  ECV_COMPANY_REFINEMENT_APPROVAL:JSON.stringify(grant),
  ECV_COMPANY_ADDRESSES:{getByName:()=>({directory:()=>null})},
  ECV_REVIEW_STATE:{getByName:()=>({run:()=>({status:200,body:status})})},
  ECV_COMPANY_STORE:{getByName:()=>({run:(team,actor,cmd)=>refinementAction(cmd.action)?
   engine.refine(env,virtualPlan(env),actor,team,cmd):engine.run(virtualPlan(env),actor,team,cmd,'')})}};
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls++;assert.equal(init.headers.authorization,'Bearer offline-text-fixture');
  const input=JSON.parse(JSON.parse(init.body).input);assert.equal(input.mode,'refine');assert.equal(input.target,input.source);
  assert.equal(input.text,copySamples[input.source]);
  const chosen=typeof reply==='function'?await reply():reply;
  if(chosen instanceof Error)throw chosen;
  return Response.json({status:'completed',model:grant.model,service_tier:'default',usage:{input_tokens:100,output_tokens:20},
   output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion:chosen,change_notes:[],facts_to_confirm:[]})}]}]});
 });
 const send=(action,fields={},actor=owner)=>companyApi(env,actor,{op:'companySite',org,action,request:id(),...fields},()=>assert.fail('no real lookup'),status);
 const draft=emptyCompany();draft.zh.introduction=copySamples.zh;draft.en.introduction=copySamples.en;
 const cmd=async(lang='zh')=>({request:id(),epoch,expected:1,lang,confirm:true,sourceDigest:await digestText(draft[lang].introduction)});
 return {db,env,owner,lease,grant,routes,status,draft,cmd,send,calls:()=>calls,reply:v=>reply=v,restart:()=>engine=createCompanyEngine(storage)};
}
test('separate text lane, default off, no translation grant reuse or credential fallback',t=>{
 const f=lab(t),plan=virtualPlan(f.env);assert.ok(refinementPlan(f.env,plan,f.owner));
 for(const patch of [{purpose:'company-translation-v1'},{ticket:f.routes.translation},{state:'stopped'},{actor:id()},{until:0},{cap:2},{maxNanoUSD:1}]){
  f.env.ECV_COMPANY_REFINEMENT_APPROVAL=JSON.stringify({...f.grant,...patch});
  assert.equal(refinementPlan(f.env,plan,f.owner),undefined);
 }
 delete f.env.ECV_COMPANY_REFINEMENT_APPROVAL;assert.equal(refinementPlan(f.env,plan,f.owner),undefined);
 assert.equal(routeName({...f.env,ECV_AI_PURPOSE_ROUTES:JSON.stringify({...f.routes,copy:f.routes.translation})},'copy',f.routes.translation),undefined);
 assert.equal(routeName({...f.env,ECV_AI_PURPOSE_ROUTES:undefined},'copy',f.routes.copy),undefined);
 assert.equal(f.calls(),0);
});
for(const lang of ['zh','en'])test('saved fictional '+lang+' copy: explicit request, verify, manually save and reopen; no automatic draft or publication',async t=>{
 const f=lab(t);assert.equal((await f.send('save',{draft:f.draft,expected:0})).status,200);
 const cmd=await f.cmd(lang);
 if(lang==='en')f.reply('The fictional garden features 2 paths.');
 for(const bad of [{confirm:false},{sourceDigest:await digestText('different')},{expected:0},{text:'not allowed'}])
  assert.notEqual((await f.send('suggestRefinement',{...cmd,...bad})).status,200);
 assert.equal((await f.send('suggestRefinement',cmd,id())).status,403);
 const r=await f.send('suggestRefinement',cmd);assert.equal(r.status,200);assert.equal(r.body.mode,'provider');
 assert.equal(r.body.estimatedNanoUSD,140);assert.equal(f.calls(),1);
 const before=(await f.send('load')).body;assert.equal(before.draft[lang].introduction,copySamples[lang]);assert.equal(before.published,null);
 const check={...cmd,suggestionDigest:await digestText(r.body.text)};
 assert.equal((await f.send('checkRefinement',check)).body.verified,cmd.request);
 const next=structuredClone(before.draft);next[lang].introduction=r.body.text;
 assert.equal((await f.send('save',{draft:next,expected:1})).status,200);
 f.restart();assert.equal((await f.send('load')).body.draft[lang].introduction,r.body.text);
 assert.ok(!(await f.send('load')).body.published);
 assert.notEqual((await f.send('suggestRefinement',{...cmd,request:id()})).status,200);
 assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT count(*) n FROM company_refinements').get().n,1);
 assert.deepEqual(refinementUsage((q,...a)=>f.db.prepare(q).all(...a),refinementPlan(f.env,virtualPlan(f.env),f.owner)),{used:1,cap:1,status:'ready',heldNanoUSD:33000,inputTokens:100,outputTokens:20});
 assert.equal(f.db.prepare("SELECT count(*) n FROM company_copy").get().n,0);
});
for(const reply of ['虚构花园设有 3 条步道。','虚构花园有 2 条步道，获得了国际认证。',new Error('offline loss')])test('invalid or unknown answer consumes only its own slot and cannot resend: '+String(reply),async t=>{
 const f=lab(t);await f.send('save',{draft:f.draft,expected:0});f.reply(reply);const cmd=await f.cmd();
 assert.equal((await f.send('suggestRefinement',cmd)).status,503);
 f.restart();assert.equal((await f.send('suggestRefinement',{...cmd,request:id()})).status,409);assert.equal(f.calls(),1);
 assert.equal((await f.send('load')).body.draft.zh.introduction,copySamples.zh);
});
test('stopped ticket blocks usage and acceptance of an existing suggestion',async t=>{
 const f=lab(t);await f.send('save',{draft:f.draft,expected:0});const cmd=await f.cmd();
 const r=await f.send('suggestRefinement',cmd);assert.equal(r.status,200);
 f.env.ECV_COMPANY_REFINEMENT_APPROVAL=JSON.stringify({...f.grant,state:'stopped'});
 assert.equal((await f.send('checkRefinement',{...cmd,suggestionDigest:await digestText(r.body.text)})).status,403);
 assert.equal(f.calls(),1);
});

test('non-sample saved introduction and unsaved text are not sent',async t=>{
 const f=lab(t);
 f.draft.zh.introduction='另一段文字';
 await f.send('save',{draft:f.draft,expected:0});
 const cmd=await f.cmd();
 assert.equal((await f.send('suggestRefinement',cmd)).status,409);
 assert.equal(f.calls(),0);
});
test('concurrent requests, late suspension and restart keep the reservation frozen',async t=>{
 const f=lab(t);await f.send('save',{draft:f.draft,expected:0});
 const started=Promise.withResolvers(),hold=Promise.withResolvers();
 f.reply(()=>{started.resolve();return hold.promise;});
 const cmd=await f.cmd(),pending=f.send('suggestRefinement',cmd);
 await started.promise;
 assert.equal((await f.send('suggestRefinement',{...cmd,request:id()})).status,409);
 f.env.ECV_COMPANY_REFINEMENT_APPROVAL=JSON.stringify({...f.grant,state:'revoked'});
 hold.resolve('虚构花园设有 2 条步道。');
 assert.equal((await pending).status,403);
 f.restart();
 assert.equal((await f.send('suggestRefinement',{...cmd,request:id()})).status,403);
 assert.equal(f.calls(),1);
 assert.equal((await f.send('load')).body.draft.zh.introduction,copySamples.zh);
});
