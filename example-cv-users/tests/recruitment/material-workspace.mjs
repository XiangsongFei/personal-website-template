import { workspaceFixture } from './material-fixture.mjs';
import { randomUUID as id } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { tasks } from '../../lib/recruitment-prompts/instructions.mjs';
test('six tasks via compiled Worker, scoped sources and readback', {timeout:160000},async t=>{
  const {worker:f,teams,restart}=await workspaceFixture(t);
  const api=async (me,cmd,status=200)=>{
    const r=await me.visit('/api/recruitment',cmd);
    assert.equal(r.status,status,cmd.op+' '+cmd.action+' '+cmd.task);
    return r.json();
  };
  const actor=await f.session('team-a',false), user=await f.session('test-author',false);
  const {org,job}=teams[0];
  const jobs=await api(actor,{op:'jobs',org});
  assert.equal(jobs[0].assistant,true);
  const [hit]=(await api(actor,{op:'browse',org,page:0})).items;
  const inspect={op:'inspect',org,id:hit.id,revision:hit.revision};
  assert.equal((await api(actor,inspect)).items[0].assistant,true);
  const run=(extra,me=actor,status)=>api(me,{op:'reviewMaterial',org,job,version:1,language:'zh',
    action:'load',expected:0,request:id(),task:'JD_GENERATE',...extra},status);
  await run({},user,403);
  await run({org:teams[1].org,job:teams[1].job},actor,403);
  const second=await f.session('team-b',false);
  assert.equal((await run({org:teams[1].org,job:teams[1].job},second)).version,0);
  for(const [index,task] of Object.keys(tasks).entries()){
    const subject={task,...(index>2?{card:hit.id,consent:hit.revision}:{}),
      ...(index===3?{job:undefined,version:undefined}:{})};
    const r=await run({...subject,action:'generate'});
    assert.equal(r.mode,'simulated');
    const saved=await run({...subject,action:'save',text:r.suggestion,proposal:r.proposal});
    assert.equal(saved.version,1);
    assert.equal(saved.adopted,false);
    assert.equal((await run({...subject,action:'adopt',text:r.suggestion,proposal:r.proposal,
      confirmed:true,expected:1})).adopted,true);
    assert.equal((await run({...subject,action:'undo',confirmed:true,expected:2})).adopted,false);
    console.log('checked',task);
  }
  assert.deepEqual(await api(actor,{op:'jobs',org}),jobs);
  restart();
  assert.equal((await run({},await f.session('team-a',false))).version,3);
  await f.change('test-author','withdraw',{revision:2,agree:true});
  await run({task:'INTERVIEW_QUESTIONS',card:hit.id,consent:hit.revision},actor,403);
});
