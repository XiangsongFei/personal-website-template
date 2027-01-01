import {test}from'node:test'
import assert from'node:assert/strict'
import {randomUUID as id}from'node:crypto'
import {join}from'node:path'
import {mkdtempSync}from'node:fs'
import {tmpdir}from'node:os'
import {DatabaseSync}from'node:sqlite'
import {responsesAdapter,ceiling}from'../scripts/host/responses.mjs'
import {privateEditor}from'../lib/recruitment-review/workspace.node.mjs'
import {simulatedMaterials}from'./fixtures/material-adapter.mjs'
import {tasks}from'../lib/recruitment-prompts/instructions.mjs'
const rate={model:'gpt-6.2-sol',priceId:'fixture-only',inputRate:3,outputRate:5,maxInput:30000,maxOutput:3000}
const org=id(),actor=id()
function fixture(t,mode='ok'){
 const file=join(mkdtempSync(join(tmpdir(),'ecv-batch-')),'q.sqlite')
 const db=new DatabaseSync(file)
 const calls=[]
 async function mock(url,init){
  const body=JSON.parse(init.body),ctx=JSON.parse(body.input)
  calls.push(ctx.task)
  assert.equal(url,'https://api.openai.com/v1/responses')
  assert.equal(init.redirect,'error')
  assert.equal(body.store,false);assert.equal(body.text.format.strict,true)
  assert.ok(!init.body.includes(org)&&!init.body.includes(actor))
  if(mode==='lost')throw Error('SIMULATED_LOSS')
  const result=await simulatedMaterials().generate(ctx)
  result.draft[0].text+=' (edited)'
  return Response.json({id:'sim-'+id(),service_tier:'default',status:'completed',model:body.model,
   usage:{input_tokens:100,output_tokens:20},output:[{type:'message',content:[
    {type:'output_text',text:mode==='invalid'?'{bad':JSON.stringify(result)}]}]})
 }
 const adapter=responsesAdapter({file,rate,transport:mock,apiKey:'test-only'})
 const service=privateEditor({file,adapter,batch:'trial',providerOpening:{calls:25,occupied:2918376000},
  allocations:[{org,owner:actor,cap:99999999,requests:20,hold:ceiling(rate)}]})
 t.after(()=>{service.close();adapter.close();db.close()})
 const cmd=task=>({task,basis:{org,actor,role:'owner',...(task!=='AUTHORIZED_PROFILE_SUMMARY'?{
  job:{title:'Field designer',spec:{roles:['analyst'],cities:[],type:[],skills:['sql'],years:1}}}:{}),
  ...(['INVITATION_DRAFT','INTERVIEW_QUESTIONS','AUTHORIZED_PROFILE_SUMMARY'].includes(task)?{profile:{projects:'Mapped a landscape.'}}:{})},
  language:'en',action:'generate',expected:0,request:id()})
 const run=c=>service.fetch('https://editor.invalid/internal/materials',{method:'POST',body:JSON.stringify(c)})
 return {cmd,calls,run,db}
}
for(const task of Object.keys(tasks))test('offline Responses wire, editable result and unpaid usage '+task,async t=>{
 const {cmd,calls,run,db}=fixture(t)
 const c=cmd(task)
 const r=await run(c);assert.equal(r.status,200)
 const a=await r.json();assert.match(a.suggestion,/edited/)
 assert.equal(a.usage.outstanding,ceiling(rate))
 assert.equal((await run(c)).status,200);assert.equal(calls.length,1)
 const u=db.prepare('select * from enterprise_usage').get()
 assert.equal(u.state,'observed');assert.equal(u.billed,null)
 assert.equal(db.prepare('select estimate from provider_observation').get().estimate,400)
})
for(const mode of ['invalid','lost'])test('reserve survives '+mode,async t=>{
 const {cmd,calls,run,db}=fixture(t,mode)
 const c=cmd('JD_GENERATE')
 assert.equal((await run(c)).status,504)
 assert.notEqual((await run(c)).status,200)
 assert.equal(calls.length,1)
 assert.equal(db.prepare('select billed from enterprise_usage').get().billed,null)
 assert.equal(db.prepare('select count(*) n from editor_results').get().n,0)
})

for(const [state,code] of [['incomplete','OUTPUT_TRUNCATED'],['completed','NO_USABLE_OUTPUT']])
 test('offline private adapter retains usage and previous response classification '+state,async t=>{
  const file=join(mkdtempSync(join(tmpdir(),'ecv-response-')),'snapshot.sqlite')
  const short={...rate,maxOutput:1280}
  let count=0
  const transport=async()=>{
   count++
   return Response.json({id:'synthetic-only',status:state,service_tier:'default',model:rate.model,
    ...(state==='incomplete'?{incomplete_details:{reason:'max_output_tokens'}}:{}),
    usage:{input_tokens:100,output_tokens:1280},output:[]})
  }
  const adapter=responsesAdapter({file,rate:short,transport,apiKey:'offline-only'})
  const service=privateEditor({file,adapter,batch:'lab',providerOpening:{calls:0,occupied:0},
   allocations:[{org,owner:actor,cap:99999999,requests:4,hold:ceiling(short)}]})
  const db=new DatabaseSync(file)
  t.after(()=>{service.close();adapter.close();db.close()})
  const cmd={task:'INTERVIEW_QUESTIONS',basis:{org,actor,role:'owner',profile:{projects:'Built a synthetic log.'},
   job:{title:'Catalog author',spec:{roles:['analyst'],skills:['sql'],cities:[],type:[],years:null}}},
   language:'en',action:'generate',expected:0,request:id()}
  for(let n=0;n<2;n++){
   const response=await service.fetch('https://editor.invalid/internal/materials',{method:'POST',body:JSON.stringify(cmd)})
   assert.equal(response.status,422)
   assert.deepEqual(await response.json(),{unavailable:true,code,retry:false})
  }
  assert.equal(count,1)
  assert.equal(db.prepare('SELECT count(*) n FROM editor_results').get().n,0)
  assert.equal(db.prepare('SELECT billed FROM enterprise_usage').get().billed,null)
  assert.equal(db.prepare('SELECT outputs FROM provider_observation').get().outputs,1280)
 })
