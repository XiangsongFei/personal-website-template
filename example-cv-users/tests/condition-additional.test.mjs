import {test} from 'node:test'
import assert from 'node:assert/strict'

const {groupJob}=await import('../lib/recruitment-ai/lanes.mjs')
const actor={membership:()=>({actor:'test',organization:'demo',role:'hr',stages:[9],verified:true,active:true,canDraft:true})}
for(const [phrase,kind,flag] of [
 ['Quarterly price sheets require a discount column.','UNSPECIFIED'],
 ['The loading slip needs one of the depot codes.','UNSPECIFIED'],
 ['The weekly schedule requires a signature.','UNSPECIFIED'],
 ['The role requires attention to detail.','REQUIRED'],
 ['Digital sculpting requires proficiency in drawing.','REQUIRED'],
 ['The position requires time management.','REQUIRED'],
 ['The afternoon meeting requires a printed agenda.','UNSPECIFIED'],
 ['Prior retail experience is not required.','NOT_REQUIRED','NOT'],
 ['操作人员不需要会编程。','NOT_REQUIRED','NOT'],
 ['首次投稿无需交费。','NOT_REQUIRED','NOT'],
 ['字典排版经验优先。','PREFERRED'],
 ['Travel arrangements are unspecified.','UNSPECIFIED']
])test(phrase,()=>{
 const g=groupJob(actor,phrase,/\p{Script=Han}/u.test(phrase)?'zh':'en','r1')
 const f=g.sources[0]
 assert.equal(g.reviewOnly,true);assert.equal(g.applied,false)
 assert.equal(f.kind,kind);assert.equal(phrase.slice(f.start,f.end),phrase)
 if(flag)assert.ok(f.logic.includes(flag))
})
for(const [text,kind]of [
 ['This engagement requires fluency in French.','REQUIRED'],
 ['The consulting assignment requires monthly reports.','UNSPECIFIED'],
 ['A technical task requires knowledge of CAD.','REQUIRED'],
 ['This contract requires a signed cover letter.','UNSPECIFIED']
])test(text,()=>{
 const r=groupJob(actor,text,'en','r2')
 assert.equal(r.sources[0].kind,kind)
 assert.equal(r.applied,false);assert.equal(r.reviewOnly,true)
})
