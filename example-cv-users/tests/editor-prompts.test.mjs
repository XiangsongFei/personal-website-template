import {test}from'node:test'
import assert from'node:assert/strict'
import {professionalRequest,trialRequest}from'../lib/recruitment-prompts/professional.mjs'
import {tasks}from'../lib/recruitment-prompts/instructions.mjs'
test('six opt-in prompt versions, same numbered sources and immutable old request',()=>{
 const versions=new Set()
 for(const task of Object.keys(tasks)){
  const items=task==='AUTHORIZED_PROFILE_SUMMARY'?[{scope:'profile',authorized:true,text:'Organised a map project.'}]:[{scope:'job',text:'Research role. Data skills preferred.'}]
  const prior=professionalRequest(task,'en','version',items)
  const next=trialRequest(task,'en','version',items)
  assert.deepEqual(next.source,prior.source)
  assert.equal(prior.prompt,'p1856/1')
  assert.notEqual(next.instructions,prior.instructions)
  assert.equal(Object.isFrozen(next),true)
  versions.add(next.taskVersion)
 }
 assert.equal(versions.size,6)
})
