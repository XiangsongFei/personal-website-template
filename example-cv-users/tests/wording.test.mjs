import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupJob} from '../lib/recruitment-ai/lanes.mjs';
const actor={membership:()=>({actor:'sample',organization:'demo',active:true,verified:true,canDraft:true,role:'hr',stages:[9]})}
for(const [s,kind] of [
 ['录音员无须掌握灯光技术。','NOT_REQUIRED'],
 ['助理毋须自备设备。','NOT_REQUIRED'],
 ['校对岗位须熟悉术语库。','REQUIRED'],
 ['You don’t need to own a laptop.','NOT_REQUIRED'],
 ['Transfer coordinators do not need to provide a car.','NOT_REQUIRED'],
 ['Applicants must not disclose internal notes.','PROHIBITED'],
 ['普通话水平未说明。','UNSPECIFIED'],
 ['Video editing is optional.','OPTIONAL'],
 ['Experience with events preferred.','PREFERRED'],
 ['Venue managers must know the exit plan.','REQUIRED']
]){
 test(s,()=>{
 const result=groupJob(actor,s,/^[A-Z]/.test(s)?'en':'zh','demo-1')
 assert.equal(result.sources[0].kind,kind)
 assert.equal(result.sources[0].text,s)
 assert.equal(result.applied,false)
 })
}
for(const [phrase,kind] of [
 ["Certification isn't mandatory.",'NOT_REQUIRED'],['References aren’t required.','NOT_REQUIRED'],
 ["Assistants needn't have prior experience.",'NOT_REQUIRED'],['A permit is not essential.','NOT_REQUIRED'],
 ["Delegates mustn't contact customers.",'PROHIBITED'],['Applicants must provide a sample.','REQUIRED']
])test('local contraction '+phrase,()=>{
 const r=groupJob(actor,phrase,'en','v2');
 assert.equal(r.sources[0].kind,kind);
 assert.equal(r.sources[0].text,phrase);
 assert.equal(r.applied,false);
});
