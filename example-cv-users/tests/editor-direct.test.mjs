import test from'node:test'
import assert from'node:assert/strict'
import {randomUUID as id}from'node:crypto'
import {editorGateway,editorEnabled}from'../lib/recruitment-review/workspace-gateway.mjs'
const org=id(),actor=id(),job=id(),request=id()
const origin='https://editor.example.invalid:9443'
const cmd={op:'reviewMaterial',org,task:'JD_GENERATE',language:'zh',job,version:1,request,action:'load',expected:0}
const lookup=async q=>q.op==='organizations'?[{org,role:'hr',state:'approved',revision:1}]:
 [{id:job,title:'Designer',revision:1,spec:{roles:['analyst'],skills:['sql'],cities:[],type:[],years:null}}]
const config={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_ORIGIN:origin}
test('one existing editor certificate, no public or browser-selected forwarding',async()=>{
 let called=0
 const env={...config,ECV_REVIEW_TRANSPORT:{async fetch(url,init){
  called++
  assert.equal(url,origin+'/editor/internal/materials')
  assert.deepEqual(Object.keys(init.headers),['Content-Type'])
  assert.equal(init.redirect,'manual')
  return Response.json({action:'load',request,version:0})
 }}}
 for(const settings of [{ECV_REVIEW_ORIGIN:'http://localhost'},{ECV_REVIEW_ORIGIN:origin+'/other'},
    {ECV_REVIEW_MODE:'off'},{ECV_REVIEW_ORGS:org+','},{ECV_REVIEW_SERVICE:env.ECV_REVIEW_TRANSPORT}])
  assert.equal(editorEnabled({...env,...settings},org),false)
 assert.equal(editorEnabled(env,id()),false)
 assert.equal((await editorGateway(env,actor,cmd,[9,11],lookup)).status,200)
 assert.equal(called,1)
})
