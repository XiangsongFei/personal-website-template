import test from 'node:test'
import assert from 'node:assert/strict'
import {groupJob} from '../lib/recruitment-ai/lanes.mjs'
const editor={membership:()=>({actor:'test',organization:'sample',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})}
for(const [phrase,kind]of [
 ['A publication is optional, not mandatory.','OPTIONAL'],
 ['An internship is not essential, but is desirable.','PREFERRED'],
 ['Prior editing is not required but would be an advantage.','PREFERRED'],
 ['Retail work is a plus, not essential.','PREFERRED'],
 ['Korean is preferred, but Mandarin is not essential.','AMBIGUOUS'],
 ['Office skills are preferred but not required for field roles only.','AMBIGUOUS'],
 ['主持经验加分，但不要求英文主持经验。','AMBIGUOUS'],
 ['不强制，但有则加分。','PREFERRED'],
 ['有校报经验优先，非必需。','PREFERRED'],
 ['录音样本可选，不作硬性要求。','OPTIONAL'],
 ['轮岗不是必需，但是展会经验优先。','AMBIGUOUS']
])test(phrase,()=>{
 const g=groupJob(editor,phrase,/\p{Script=Han}/u.test(phrase)?'zh':'en','v')
 assert.equal(g.sources[0].kind,kind)
 assert.equal(g.sources[0].review,true)
 assert.ok(g.sources[0].logic.includes('NOT'))
 assert.equal(g.sources[0].text,phrase)
 assert.equal(g.applied,false)
})
