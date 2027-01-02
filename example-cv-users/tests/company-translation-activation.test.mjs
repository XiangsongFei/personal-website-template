import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id,createHash} from 'node:crypto';
import {inspect} from '../scripts/company-translation-preflight.mjs';
import {planStamp,trialOrg as org} from '../lib/recruitment-review/trial.mjs';
import {translationPlan} from '../lib/company/translation.mjs';
import {selection,choiceKey,chosenFields,explicitSource} from '../lib/company/translation-scope.ts';
import {emptyCompany,newItem} from '../lib/company/model.ts';

function metadata(){
 const now=Date.now(),owner=id(),until=now+600000;
 const trial={org,owner,mode:'simulated',until,requests:5,hold:1,cap:60,
  simulatedReviewer:{id:id(),appointment:id(),expiresAt:until}};
 const lease={mode:'virtual-site-v1',org,owner,receipt:id(),approval:id(),epoch:1,issuedAt:now-1000,validUntil:until,confirmed:true,slug:'fictional-studio'};
 const stamp=createHash('sha256').update(JSON.stringify(planStamp(trial))).digest('hex');
 const status={org,role:'owner',mode:'simulated',synthetic:true,certified:false,state:'test_only',stamp,version:2,
  receipt:{org,id:lease.receipt,at:now-3000,mode:'simulated',certified:false,action:'grant',stamp,version:2,state:'test_only'}};
 const translation={org,actor:owner,mode:'provider',cap:4,until,epoch:1,model:'gpt-6.2-sol'};
 return {trial,status,lease,translation,preview:{mode:'synthetic-owner-v1',owner,until},
  approval:{...translation,purpose:'company-translation-v1',ticket:id(),approval:lease.approval,issuedAt:now,state:'active'},
  bindings:['ECV_COMPANY_STORE','ECV_COMPANY_ADDRESSES','ECV_REVIEW_STATE','ECV_COMPANY_TRANSLATION_KEY'],used:1,requested:3};
}
test('offline metadata is not activation, never returns a ticket or editor identity',()=>{
 const m=metadata();
 assert.deepEqual(inspect(m),{activation:false,offlineOnly:true,code:'METADATA_MATCH_ONLY',remainingBeforeBatch:3});
 assert.equal(inspect({...m,ECV_COMPANY_TRANSLATION_KEY:'not-a-key'}).code,'MANIFEST');
});
for(const [code,patch] of [
 ['BINDINGS',m=>m.bindings.pop()],['LEASE_OR_REVIEWER',m=>m.trial.simulatedReviewer.expiresAt=10],
 ['LEASE_OR_REVIEWER',m=>m.preview.owner=id()],['DECISION',m=>m.status.receipt.action='stop'],
 ['DECISION',m=>m.status.version++],['DECISION',m=>m.trial.requests++],
 ['TICKET_STATE',m=>m.approval.ticket=m.trial.simulatedReviewer.id],['TICKET_STATE',m=>m.approval.state='revoked'],
 ['TRANSLATION_SCOPE',m=>m.approval.cap++],['TRANSLATION_SCOPE',m=>m.translation.actor=id()],
 ['TRANSLATION_SCOPE',m=>m.translation.model='not-approved'],['CAP',m=>m.requested++],['CAP',m=>m.used=-1]
])test('preflight rejects '+String(patch),()=>{
 const m=metadata();patch(m);assert.equal(inspect(m).code,code);
});
test('engine denies future, pre-lease, stopped and revoked approvals without issuing a request',()=>{
 const m=metadata();
 const gate=patch=>translationPlan({ECV_COMPANY_TRANSLATION_KEY:'offline-only',
  ECV_COMPANY_TRANSLATION:JSON.stringify(m.translation),ECV_COMPANY_TRANSLATION_APPROVAL:JSON.stringify({...m.approval,...patch})},
  {...m.lease,virtual:true},m.lease.owner);
 assert.ok(gate({}));
 for(const patch of [{issuedAt:0},{issuedAt:Date.now()+30000},{state:'stopped'},{state:'revoked'},{state:null}])assert.equal(gate(patch),undefined);
});
test('culture, office, join can be selected, private sections and saved manual targets stay out',()=>{
 const base=emptyCompany(),doc=emptyCompany();
 for(const key of ['culture','office','join','team','contact','founded'])doc.zh[key]='合成说明';
 for(const key of ['culture','office','join'])assert.equal(explicitSource(doc,base,key,null,'zh'),'合成说明');
 for(const key of ['team','contact','founded'])assert.equal(explicitSource(doc,base,key,null,'zh'),undefined);
 base.en.join='Manual';assert.equal(explicitSource(doc,base,'join',null,'zh'),undefined);
 doc.en.name='Garden';assert.equal(explicitSource(doc,base,'name',null,'en'),'Garden');
 doc.zh.office='a@example.invalid';assert.equal(explicitSource(doc,base,'office',null,'zh'),undefined);
});
test('select before dispatch: blank by default, exact source only, stable across reordering',()=>{
 const base=emptyCompany();base.items.push(newItem('product'),newItem('case'));
 const doc=structuredClone(base);
 for(const item of doc.items)item.zh.name='样例';
 const list=()=>selection(doc,base,'identity','zh','site');
 assert.equal(list().length,2);
 const keys=list().map(choiceKey);
 assert.deepEqual(chosenFields(list(),[]),[]);
 doc.items.reverse();
 assert.equal(chosenFields(list(),[keys[0]])[0].item,base.items[0].id);
 doc.items[1].zh.name='改写';
 assert.equal(chosenFields(list(),keys).length,1);
 doc.items[0].en.name='Manual';
 assert.equal(chosenFields(list(),keys).length,0);
});

import {DatabaseSync} from 'node:sqlite';
import {createCompanyEngine,companyApi} from '../lib/company/service.mjs';
import {virtualPlan} from '../lib/company/virtual.mjs';
import {translationAction} from '../lib/company/translation.mjs';
import {digestText} from '../lib/company/translation-fields.ts';
import {place} from '../lib/company/translation-scope.ts';

test('virtual tenant contract, stub transport: suggest, confirm, edit, persist, reopen and revoke',async t=>{
 const m=metadata(),actor=m.lease.owner;
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},transactionSync(fn){
  db.exec('BEGIN');try{const out=fn();db.exec('COMMIT');return out;}catch(error){db.exec('ROLLBACK');throw error;}
 }};
 let engine=createCompanyEngine(storage),calls=0;
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
   calls++;
   const input=JSON.parse(JSON.parse(options.body).input);
   assert.equal(input.text,'绘制花园');
   return Response.json({status:'completed',model:m.translation.model,usage:{input_tokens:32,output_tokens:12},
    output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
      suggestion:'Draw a garden',change_notes:[],facts_to_confirm:[]})}]}]});
 });
 const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(m.trial),
   ECV_ENTERPRISE_PREVIEW:JSON.stringify(m.preview),ECV_VIRTUAL_PUBLISHER:JSON.stringify(m.lease),
   ECV_COMPANY_TRANSLATION_KEY:'offline-test-only',ECV_COMPANY_TRANSLATION:JSON.stringify(m.translation),
   ECV_COMPANY_TRANSLATION_APPROVAL:JSON.stringify(m.approval),
   ECV_COMPANY_ADDRESSES:{getByName:()=>({directory:()=>null})},
   ECV_REVIEW_STATE:{getByName:()=>({run:()=>({status:200,body:m.status})})},
   ECV_COMPANY_STORE:{getByName:()=>({run:(team,who,cmd)=>translationAction(cmd.action)?
    engine.translate(env,virtualPlan(env),who,team,cmd):engine.run(virtualPlan(env),who,team,cmd,'')})}};
 const send=(action,extra={})=>companyApi(env,actor,{op:'companySite',org,request:id(),action,...extra},
   ()=>assert.fail('ordinary team lookup'),m.status);
 const draft=emptyCompany();
 assert.equal((await send('save',{draft,expected:0})).status,200);
 const blank=await digestText('');
 const cmd={translationMode:'provider',epoch:1,item:null,field:'culture',source:'zh',target:'en',text:'绘制花园',
   expected:1,request:id(),sourceDigest:blank,targetDigest:blank};
 const offer=await send('suggestTranslation',cmd);
 assert.equal(offer.status,200);assert.equal(offer.body.text,'Draw a garden');
 const check={...cmd,suggestionDigest:await digestText(offer.body.text)};
 assert.equal((await send('checkTranslation',check)).body.verified,cmd.request);
 const original=(await send('load')).body.draft;
 assert.equal(original.en.culture,'');
 original.zh.culture=cmd.text;
 const updated=place(original,cmd,'zh',offer.body.text);updated.en.culture+=' manually';
 assert.equal((await send('save',{expected:1,draft:updated})).status,200);
 engine=createCompanyEngine(storage);
 const readback=(await send('load')).body;
 assert.equal(readback.draft.en.culture,'Draw a garden manually');assert.ok(!readback.published);
 env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify({...m.approval,state:'revoked'});
 assert.equal((await send('checkTranslation',check)).status,403);
 assert.equal(calls,1);
});

import {gate,execute} from '../scripts/company-translation-smoke.mjs';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
function isolatedManifest(){
 const m=metadata();m.translation.cap=1;m.approval.cap=1;m.used=0;m.requested=1;
 return {metadata:m,allocation:{purpose:'company-translation-isolated-smoke-v1',id:id(),ticket:m.approval.ticket,
  model:m.translation.model,expires:m.translation.until,dedicated:true,humanApproval:true,isolated:true,
  priceId:'test-only',inputNanoUSDPerToken:10,outputNanoUSDPerToken:20,maxNanoUSD:400000}};
}
test('isolated smoke gate requires separate human allocation, current ticket and conservative receipt budget',()=>{
 const m=isolatedManifest();assert.equal(gate(m).code,'READY_FOR_HUMAN');
 for(const patch of [{dedicated:false},{isolated:false},{humanApproval:false},{expires:1},{maxNanoUSD:1},{ticket:id()}]){
  assert.notEqual(gate({...m,allocation:{...m.allocation,...patch}}).code,'READY_FOR_HUMAN');
 }
 m.metadata.used=1;
 assert.equal(gate(m).code,'SINGLE_USE_TICKET_REQUIRED');
});
test('isolated actual adapter entry with intercepted transport records bounded tokens and no secrets, disallows duplicate and concurrent dispatch',async t=>{
 const path=await mkdtemp(join(process.cwd(),'.translation-smoke-test-'));t.after(()=>rm(path,{recursive:true,force:true}));
 const m=isolatedManifest();let calls=0;const key='synthetic-only-key-not-real';
 const transport=async(url,init)=>{
  calls++;
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer '+key);
  assert.match(JSON.parse(init.body).instructions,/company website field/);
  return Response.json({status:'completed',model:m.allocation.model,service_tier:'default',usage:{input_tokens:100,output_tokens:17},
   output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
    suggestion:'The fictional garden has 2 paths.',change_notes:[],facts_to_confirm:[]})}]}]});
 };
 const result=await Promise.all([execute(m,key,path,transport),execute(m,key,path,transport)]);
 assert.equal(calls,1);
 const out=result.find(r=>r.code==='RESPONSE_VALIDATED');assert.ok(out);assert.equal(out.inputTokens,100);
 assert.equal(out.estimatedNanoUSD,1340);assert.ok(result.some(r=>r.code==='FROZEN_ALREADY_ATTEMPTED'));
 const raw=await readFile(join(path,(await readdir(path))[0]),'utf8');
 assert.ok(!raw.includes(key)&&!raw.includes(m.allocation.ticket));assert.equal(out.suggestion,'The fictional garden has 2 paths.');
 assert.equal((await execute(m,key,path,transport)).code,'FROZEN_ALREADY_ATTEMPTED');
});
test('isolated smoke unknown transport result permanently reserves ticket locally',async t=>{
 const path=await mkdtemp(join(process.cwd(),'.translation-smoke-test-'));t.after(()=>rm(path,{recursive:true,force:true}));
 const m=isolatedManifest();let calls=0;
 const transport=async()=>{calls++;throw Object.assign(Error('synthetic disconnect'),{name:'TimeoutError'});};
 const debug=await execute(m,'synthetic-only-key-not-real',path,transport);assert.equal(debug.code,'timeout',JSON.stringify(debug));
 assert.equal((await execute(m,'synthetic-only-key-not-real',path,transport)).code,'FROZEN_ALREADY_ATTEMPTED');
 assert.equal(calls,1);
});

for(const [label,patch,answer,expected] of [
 ['wrong tier',{service_tier:'priority'},'The fictional garden has 2 paths.','output-invalid'],
 ['missing tier',{service_tier:undefined},'The fictional garden has 2 paths.','output-invalid'],
 ['overlimit usage',{usage:{input_tokens:30001,output_tokens:12}},'The fictional garden has 2 paths.','output-invalid'],
 ['wrong model',{model:'wrong-model'},'The fictional garden has 2 paths.','output-invalid'],
 ['unsafe output',{},'The fictional garden has 2 paths. Contact me at garden@example.invalid','OUTPUT_INVALID'],
 ['control output',{},'The fictional garden has 2 paths.\u001b','output-invalid'],
])test('isolated receipt freezes '+label+' without displaying text or retrying',async t=>{
 const path=await mkdtemp(join(process.cwd(),'.translation-smoke-test-'));t.after(()=>rm(path,{recursive:true,force:true}));
 const m=isolatedManifest();let calls=0;
 const transport=async()=>{
  calls++;
  return Response.json({status:'completed',model:m.allocation.model,service_tier:'default',usage:{input_tokens:100,output_tokens:12},...patch,
   output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
    suggestion:answer,change_notes:[],facts_to_confirm:[]})}]}]});
 };
 const result=await execute(m,'synthetic-only-key-not-real',path,transport);
 assert.equal(result.code,expected);assert.equal(result.suggestion,undefined);
 if(label!=='unsafe output'&&label!=='control output')assert.equal(result.estimatedNanoUSD,undefined);
 const raw=await readFile(join(path,(await readdir(path))[0]),'utf8');assert.ok(!raw.includes(answer));
 assert.equal((await execute(m,'synthetic-only-key-not-real',path,transport)).code,'FROZEN_ALREADY_ATTEMPTED');
 assert.equal(calls,1);
});
