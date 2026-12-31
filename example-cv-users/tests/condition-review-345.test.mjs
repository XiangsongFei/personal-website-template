// Run with Node 24 in example-cv-users after applying the diagnostic reference.

import assert from'node:assert/strict'
import test from'node:test'
const {referenceRequest,professionalRequest}=await import('../lib/recruitment-prompts/professional.mjs')
const {reviewDelta}=await import('../lib/recruitment-prompts/editor-delta.mjs')
const {groupJob}=await import('../lib/recruitment-ai/lanes.mjs')
const actor={membership:()=>({actor:'editor',organization:'sample',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})}
for(const [phrase,kind]of [
 ['A newsletter sample is voluntary.','OPTIONAL'],
 ['An MBA is not a prerequisite.','NOT_REQUIRED'],
 ['Editing is helpful but optional.','OPTIONAL'],
 ['Registration is optional, not a requirement.','OPTIONAL'],
 ['This role requires planning.','REQUIRED'],
 ['文案助理须核对成稿。','REQUIRED'],
 ['图书维护无需提交推荐函。','NOT_REQUIRED'],
 ['书目管理非必需。','NOT_REQUIRED']
])test(phrase,()=>{
 const v=groupJob(actor,phrase,/\p{Script=Han}/u.test(phrase)?'zh':'en','v')
 assert.equal(v.sources[0].kind,kind);assert.equal(v.sources[0].text,phrase);assert.equal(v.applied,false)
})
for(const task of ['INVITATION_DRAFT','AUTHORIZED_PROFILE_SUMMARY'])test(task,()=>{
 const rows=[{scope:'profile',authorized:true,text:'Prepared a project sketch.'}]
 if(task==='INVITATION_DRAFT')rows.unshift({scope:'job',text:'Drafting.'})
 const before=professionalRequest(task,'en','v1',rows)
 const next=referenceRequest(task,'en','v1',rows)
 assert.deepEqual(next.source,before.source);assert.notEqual(before.prompt,next.prompt)
 assert.deepEqual(professionalRequest(task,'en','v1',rows),before)
 const base={org:'local',job:'D',revision:'v1',consent:'active',task,source:before.source.map(x=>({...x,authorized:true})),facts:[{source:before.source.at(-1).id,kind:'RESPONSIBILITY',field:'DUTY',span:'Prepared a project sketch'}],nodes:[{op:'ATOM',args:[0],n:0}],roots:[0],conflicts:[]}
 const v=reviewDelta(base,base,{...base,draft:[{sources:['S01'],text:before.source[0].text}]},['CONFIRM'])
 assert.ok(v.alerts.includes(task==='INVITATION_DRAFT'?'CHECK_PERSONALIZATION':'CHECK_PROFILE_ACTION'))
 assert.deepEqual(v.strict,['CONFIRM']);assert.equal(v.adopted,false);assert.equal(v.autoApply,false)
 assert.throws(()=>referenceRequest(task,'en','v1',rows.map(r=>({...r,authorized:false}))),/CONSENT/)
})
