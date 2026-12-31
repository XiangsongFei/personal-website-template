import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id}from'node:crypto'
import {trialOrg as org,jobs,sample}from'../../lib/recruitment-review/trial.mjs'
import {tasks}from'../../lib/recruitment-prompts/instructions.mjs'
import {room}from'./trial-fixture.mjs'

test('compiled Users, signed actors, independent test grant, six tasks and persistent drafts', {timeout:240000},async t=>{
 const {app,api,boot,action,owner,hr,other,review,approved}=await room(t)
 const m=await api(owner,{op:'modules'})
 assert.equal(m.testRoom.jobs.length,2)
 assert.equal(m.testRoom.card.id,sample.id)
 assert.equal((await api(other,{op:'modules'})).testRoom,undefined)
 for(const op of ['approve','submitOrg','createOrg','browse','propose','saveJob','inspect','match','star','inbox','newTask']){
  await api(owner,{op,org},403)
 }
 const job=jobs[0].id
 const run=(change={},me=owner,status)=>api(me,{op:'reviewMaterial',org,job,version:1,action:'load',
  request:id(),expected:0,task:'JD_GENERATE',language:'en',...change},status)
 await run({},review,403);await run({},other,403)
 await run({org:id()},owner,403)
 await run({job:id()},owner,409)
 await run({card:id(),consent:1,task:'INTERVIEW_QUESTIONS'},owner,403)
 for(const [i,task]of Object.keys(tasks).entries()){
  const subject={task,...(i>=3?{card:sample.id,consent:1}:{}),...(i===3?{job:undefined,version:undefined}:{})}
  const cmd={...subject,action:'generate',request:id(),...(i<3?{brief:'Weekly reporting.'}:{})}
  const g=await run(cmd)
  assert.equal(g.mode,'simulated');assert.ok(g.suggestion)
  assert.equal(g.usage.calls,i+1)
  for(const line of g.lines)assert.ok(line.sources.some(s=>g.source.find(x=>x.id===s&&line.text===x.text)))
  assert.equal((await run(cmd)).proposal,g.proposal)
  await run({...cmd,language:'zh'},owner,409)
  const save={...subject,proposal:g.proposal,text:g.suggestion,action:'save',request:id()}
  assert.equal((await run(save)).version,1)
  assert.equal((await run(save)).version,1)
  await run({...save,request:id()},owner,409)
  await run({...save,request:id()},hr,403)
  assert.equal((await run(subject,hr)).version,0)
  const adopt={...save,request:id(),action:'adopt',expected:1,confirmed:true}
  await run({...adopt,confirmed:false},owner,422)
  assert.equal((await run(adopt)).adopted,true)
  const undone=await run({...subject,action:'undo',confirmed:true,expected:2})
  assert.equal(undone.adopted,false)
  assert.equal(undone.version,3)
  assert.equal(undone.history.length,2)
  console.log('verified native',task)
 }
 const ledger=await action(review)
 assert.equal(ledger.usage.calls,6)
 assert.equal(ledger.prior.heldNanoUSD,3544528000)
 await app.mf.dispose()
 const next=await boot()
 const returned=await next.session('synthetic-owner',false)
 const reopened=await run({},returned)
 assert.equal(reopened.version,3)
 assert.equal(reopened.usage.calls,6)
 const judge=await next.session('independent',false)
 await action(judge,'stop',200,approved)
 await run({},returned,403)
})
