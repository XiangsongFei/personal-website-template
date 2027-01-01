import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {fixture} from './company/translation-fixture.mjs';
import {translationPlan} from '../lib/company/translation.mjs';

test('a publisher approval is never a translation grant, bind the separate trial to the exact lease',t=>{
 const {plan,actor,env,config}=fixture(t);
 plan.virtual=true;plan.approval=id();
 env.ECV_COMPANY_TRANSLATION_KEY='test-only';
 const provider={...config,mode:'provider'};
 env.ECV_COMPANY_TRANSLATION=JSON.stringify(provider);
 assert.equal(translationPlan(env,plan,actor),undefined);
 const grant={purpose:'company-translation-v1',ticket:id(),approval:plan.approval,...provider};
 for(const wrong of [{purpose:'recruitment'},{actor:id()},{org:id()},{epoch:2},{until:0},{cap:2000},{approval:id()},{ticket:plan.approval}]){
   env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify({...grant,...wrong});
   assert.equal(translationPlan(env,plan,actor),undefined);
 }
 env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify(grant);
 assert.equal(translationPlan(env,plan,actor)?.mode,'provider');
 delete env.ECV_COMPANY_TRANSLATION_KEY;
 assert.equal(translationPlan(env,plan,actor),undefined);
});
test('explicit provider contract through an in-process synthetic transport only, with no mock fallback',async t=>{
 const f=fixture(t);
 const calls=[];
 t.mock.method(globalThis,'fetch',async (_url,init)=>{
   const body=JSON.parse(init.body);
   calls.push(body);
   if(calls.length===2)return new Response(null,{status:503});
   return Response.json({status:'completed',model:f.config.model,usage:{input_tokens:112,output_tokens:15},
    output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
      suggestion:'Harbor Studio',change_notes:[],facts_to_confirm:[]})}]}]});
 });
 f.env.ECV_COMPANY_TRANSLATION_KEY='fixture-only';
 f.env.ECV_COMPANY_TRANSLATION=JSON.stringify({...f.config,mode:'provider',glossary:[{zh:'晴港',en:'Harbor Studio'}]});
 const q=await f.suggest({translationMode:'provider',text:'晴港'});
 assert.equal((await f.send(q)).body.text,'Harbor Studio');
 assert.deepEqual(JSON.parse(calls[0].input).glossary,[{zh:'晴港',en:'Harbor Studio'}]);
 assert.equal(calls[0].store,false);
 const second=await f.suggest({translationMode:'provider',text:'另一个样本'});
 assert.equal((await f.send(second)).status,503);
 assert.equal((await f.send(second)).status,409);
 assert.equal(calls.length,2);
 assert.equal(f.calls.length,0);
 assert.deepEqual(f.rows().map(r=>[r.status,r.input_tokens]),[['ready',112],['unknown',null]]);
});
test('keep brands, repeated amounts, dates, percentages and paragraph boundaries intact',async t=>{
 const f=fixture(t);
 f.env.ECV_COMPANY_TRANSLATION=JSON.stringify({...f.config,glossary:[{zh:'晴港',en:'Harbor Studio'}]});
 for(const [text,reply] of [['晴港','Somewhere else'],['价格 $20','Price €20'],['每项 8%，两次 8%','Each 8%'],['2025-03-06 发布','Released 2025-06-03'],['第一行\n\n第二行','First second']]){
   f.adapter.reply=()=>reply;
   assert.equal((await f.send(await f.suggest({text}))).status,503,text);
 }
});
