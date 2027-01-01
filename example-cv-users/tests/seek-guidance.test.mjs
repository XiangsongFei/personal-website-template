import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID as id} from 'node:crypto';
import {personalPlan,selfGuide,guideRoom,guideRun} from '../lib/matching/guidance-server.mjs';
import {selectedEvidence,evidenceDigest} from '../lib/matching/guidance.ts';
import {empty} from '../lib/matching/model.ts';

async function setup(t){
 const actor=id(), ticket=id(), db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const config={mode:'personal-guide-v1',actor,ticket,until:Date.now()+60000,budgetNanoUSD:30000,limit:2,
   rate:{model:'gpt-6.2-sol',priceId:'synthetic',inputRate:1,outputRate:2,maxInput:8000,maxOutput:800}};
 const state={current:{...empty(),skills:['sql','react'],cities:['beijing'],years:5}};
 const spec={...empty(),skills:['sql','go'],cities:['shanghai']};
 const rows=selectedEvidence(spec,state.current,['skills']);
 const cmd={op:'selfGuide',confirmed:true,language:'zh',request:id(),spec,fields:['skills'],digest:await evidenceDigest(rows)};
 const storage={sql:{exec:(q,...values)=>({toArray:()=>db.prepare(q).all(...values)})},async sync(){}};
 const calls=[];
 const output={steps:[{id:1,action:'EXAMPLE'},{id:2,action:'ASK'}]};
 const mock={run:async data=>{
   calls.push(JSON.parse(JSON.parse(data).input));
   return Response.json({status:'completed',id:id(),model:config.rate.model,service_tier:'default',
     usage:{input_tokens:24,output_tokens:9},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]});
 }};
 const env={ECV_SEEKER_KEY:'in-process-only',ECV_SEEKER_GUIDE:JSON.stringify(config),
   ECV_SEEKER_METER:{getByName(name){
    assert.equal(name,guideRoom(actor));
    return {guide:(owner,grant,req,data)=>{
      assert.equal(owner,actor);assert.equal(grant,ticket);
      return guideRun(storage,personalPlan(env,actor),req,data,mock.run);
    }};
   }}};
 const run=(extra={},who=actor)=>selfGuide(env,who,{...cmd,...extra},async q=>{
   assert.deepEqual(q,{op:'compare',spec});
   return state;
 });
 return {run,mock,output,env,calls,db,state};
}
test('only explicitly chosen current evidence, no private prose, no duplicate dispatch',async t=>{
 const {run,calls,db}=await setup(t);
 for(const extra of [{confirmed:false},{privateText:'unsent'},{fields:['profile']},{org:id()},{digest:'0'.repeat(64)}])
   assert.ok((await run(extra)).status>=400);
 assert.equal((await run({},id())).status,404);
 assert.equal(calls.length,0);
 assert.equal((await run()).status,200);
 assert.equal((await run()).status,409);
 assert.equal((await run({request:id()})).status,409);
 assert.equal(calls.length,1);
 assert.doesNotMatch(JSON.stringify(calls),/react|beijing|shanghai|years|profile/);
 assert.equal(db.prepare('SELECT hold FROM personal_guidance').get().hold,9600);
});
test('authorization changes during a response discard the suggestion',async t=>{
 const {run,state,mock}=await setup(t);
 const send=mock.run;
 mock.run=async body=>{state.current=null;return send(body);};
 assert.equal((await run()).status,409);
});
test('unknown holds personal meter and cannot become zero or trigger a second request',async t=>{
 const {run,mock,db}=await setup(t);
 let calls=0;
 mock.run=()=>{calls++;throw Error('synthetic timeout');};
 assert.equal((await run()).status,503);
 assert.equal((await run({language:'en',request:id()})).status,429);
 assert.equal(calls,1);
 assert.equal(db.prepare('SELECT state FROM personal_guidance').get().state,'unknown');
});
test('wrong evidence, extra prose or a ranking never become a suggestion',async t=>{
 const {run,output}=await setup(t);
 output.steps[1].action='EXAMPLE';
 assert.equal((await run()).status,422);
 output.steps[1].action='ASK';output.score=45;
 assert.equal((await run({language:'en',request:id()})).status,422);
});
test('missing personal bindings never use a company allocation',async t=>{
 const {run,env,calls}=await setup(t);
 delete env.ECV_SEEKER_KEY;
 env.ECV_TRIAL_ENTERPRISE_KEY='not-used';
 env.ECV_COMPANY_TRANSLATION_KEY='not-used';
 assert.equal((await run()).status,404);
 assert.equal(calls.length,0);
});
