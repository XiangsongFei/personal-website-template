import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openJobs} from '../lib/company/visitor.mjs'
const org=randomUUID(),now=Date.parse('2027-01-01T00:00:00Z')
const live={org,jobId:randomUUID(),revision:1,active:true,public:true,approved:true,state:'published',
 validUntil:now+5000,url:'https://jobs.example.invalid/one',title:{zh:'建筑设计师',en:'Architect'}}
const display=(rows,lang='zh')=>openJobs(rows,org,lang,now).map(j=>j.title)
test('a later closure wins over an approved row, including changes after the display cap',()=>{
 for(const state of ['paused','closed','draft','withdrawn','deleted']){
  const close={...live,state,revision:2}
  assert.deepEqual(display([live,close]),[])
  assert.deepEqual(display([close,live]),[])
  assert.deepEqual(display([live,...Array(50).fill(null),close]),[])
 }
})
test('newest same-company revision only; reapproval never reuses a stale listing',()=>{
 const replace={...live,revision:3,title:{zh:'建筑设计主管',en:'Lead architect'}}
 const withdrawn={...live,revision:2,public:false}
 assert.deepEqual(display([withdrawn,replace,live]),['建筑设计主管'])
 assert.deepEqual(display([live,replace,withdrawn],'en'),['Lead architect'])
 assert.deepEqual(display([replace,{...replace,org:randomUUID(),revision:4,state:'deleted'}]),['建筑设计主管'])
 for(const update of [{approved:false},{validUntil:now},{paused:true},{active:false},{deleted:true},{withdrawn:true},{url:'http://example.invalid'},{title:{en:'Missing translation'}}])
  assert.deepEqual(display([live,{...replace,...update}]),[])
})
test('conflicting or incomplete version evidence never falls back to the older posting',()=>{
 assert.deepEqual(display([live,{...live,public:false}]),[])
 assert.deepEqual(display([live,{org,jobId:live.jobId,revision:null}]),[])
 assert.deepEqual(display([live,{...live}]),['建筑设计师'])
 assert.deepEqual(display([live,{...live,revision:2,state:'unknown'}]),[])
})
