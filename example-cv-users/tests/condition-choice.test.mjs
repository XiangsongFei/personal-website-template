import assert from 'node:assert/strict'
import test from 'node:test'
const {groupJob}=await import('../lib/recruitment-ai/lanes.mjs')
const actor={membership:()=>({actor:'editor',organization:'sample',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})}
const examples=[
 ['申请实训名额，资格证和推荐信中任选一份即可。','REQUIRED',true],
 ['Operators must select one of the available certifications.','REQUIRED',true],
 ['The quarterly statement requires a currency column.','UNSPECIFIED'],
 ['Our invoices require a printed address.','UNSPECIFIED'],
 ['A project manager requires a valid driving licence.','REQUIRED'],
 ['Applicants need not submit proof of work.','NOT_REQUIRED'],
 ['封面颜色可自行选择。','OPTIONAL'],
 ['An optional proof of attendance is allowed.','OPTIONAL'],
 ['An apprenticeship is not required.','NOT_REQUIRED'],
 ['掌握排版或修图者优先。','PREFERRED']
]
for (const [text,kind,group] of examples) test(text,()=>{
 const g=groupJob(actor,text,/\p{Script=Han}/u.test(text)?'zh':'en','v4')
 const r=g.sources[0]
 assert.equal(g.applied,false);assert.equal(g.reviewOnly,true);assert.equal(text.slice(r.start,r.end),text)
 assert.equal(r.kind,kind)
 if(group){assert.ok(r.logic.includes('OR'));assert.equal(r.minimum,1);assert.ok(!r.logic.includes('AND'));assert.equal(r.review,true)}
})
