// No external transport. Miniflare answers each provider attempt inside its outboundService.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {fixture,facts} from './fixture.mjs';
import {setup} from './worker.mjs';
import {selectedEvidence,evidenceDigest} from '../../lib/matching/guidance.ts';
test('signed self guidance reads own active record twice and meters one local synthetic response',async t=>{
 const f=await fixture(t);await f.open();
 const actor=(await f.account('self')).id;
 const plan={mode:'personal-guide-v1',actor,ticket:randomUUID(),until:Date.now()+120000,budgetNanoUSD:30000,limit:2,
   rate:{model:'gpt-6.2-sol',priceId:'synthetic',inputRate:1,outputRate:2,maxInput:8000,maxOutput:800}};
 let count=0;
 const guide={fixture:f,plan,simulate(payload){
   count++;
   const {rows}=JSON.parse(payload.input);
   assert.deepEqual(rows.map(r=>r.field),['skills']);
   assert.doesNotMatch(payload.input,/shanghai|frontend|react/);
   const text=JSON.stringify({steps:[{id:1,action:'EXAMPLE'}]});
   return Response.json({id:'fixture',status:'completed',service_tier:'default',model:plan.rate.model,
     usage:{input_tokens:20,output_tokens:9},output:[{type:'message',content:[{type:'output_text',text}]}]});
 }};
 const app=await setup(t,undefined,undefined,undefined,false,undefined,undefined,undefined,undefined,undefined,guide);
 const self=await app.session('self',false),other=await app.session('other');
 await f.change('self','saveDraft',{revision:0,spec:facts});
 await f.change('self','publishCard',{revision:1,agree:true,search:true,contact:false,consentVersion:1,show:['roles','skills'],
   preview:{...facts,cities:[],years:null,type:[]}});
 const spec={...facts,skills:['sql']},api='/api/recruitment';
 const snapshot=await (await self.visit(api,{op:'compare',spec})).json();
 assert.equal(snapshot.personalGuidance,true);
 const fields=['skills'];
 const digest=await evidenceDigest(selectedEvidence(spec,snapshot.current,fields));
 const cmd={op:'selfGuide',confirmed:true,spec,language:'en',fields,digest,request:randomUUID()};
 assert.equal((await other.visit(api,cmd)).status,404);
 assert.equal((await self.visit(api,{...cmd,confirmed:false})).status,400);
 const answer=await self.visit(api,cmd);
 assert.equal(answer.status,200);
 assert.deepEqual((await answer.json()).steps,[{id:1,action:'EXAMPLE'}]);
 assert.equal((await self.visit(api,cmd)).status,409);
 await f.change('self','pause',{revision:2});
 assert.equal((await self.visit(api,{...cmd,request:randomUUID()})).status,409);
 assert.equal(count,1);
});
