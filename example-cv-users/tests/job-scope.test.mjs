import test from 'node:test'
import assert from 'node:assert/strict'
import {groupJob} from '../lib/recruitment-ai/lanes.mjs'
const authority={membership:()=>({actor:'editor',organization:'org',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})}
for(const [text,kind] of [
 ['Engineering experience is preferred but not required.','PREFERRED'],
 ['项目沟通经验优先，但不作硬性要求。','PREFERRED'],
 ['Mandarin is optional but not required.','OPTIONAL'],
 ['Ruby is preferred but SQL is not required.','AMBIGUOUS'],
 ['Certification is not optional.','AMBIGUOUS'],
 ['A degree is not unnecessary.','AMBIGUOUS'],
 ['并非不需要行业经验。','AMBIGUOUS'],
 ['The assignment requires two signed receipts.','UNSPECIFIED'],
 ['We do not require a cover letter.','NOT_REQUIRED'],
 ['Night work is not specified.','UNSPECIFIED'],
 ['No courses are required.','NOT_REQUIRED'],
 ['Office hours are flexible unless working abroad.','UNSPECIFIED'],
])test(text,()=>{
 const g=groupJob(authority,text,/\p{Script=Han}/u.test(text)?'zh':'en','sample')
 const s=g.sources[0]
 assert.equal(s.kind,kind);assert.equal(s.text,text)
 if(kind==='AMBIGUOUS')assert.equal(s.review,true)
 if(text.includes('unless'))assert.ok(s.logic.includes('CONDITIONAL')&&s.review)
 assert.equal(g.reviewOnly,true);assert.equal(g.applied,false)
})
test('scope never leaks between sentences',()=>{
 const g=groupJob(authority,'Linux is mandatory. A diploma is preferred but not required. Docker or Podman is optional.','en','r')
 assert.deepEqual(g.sources.map(x=>x.kind),['REQUIRED','PREFERRED','OPTIONAL'])
 assert.ok(!g.sources[0].logic.includes('OR'))
 assert.ok(g.sources[2].logic.includes('OR'))
})
