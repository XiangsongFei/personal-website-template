import {test} from 'node:test'
import assert from 'node:assert/strict'
import {serialize,receive} from '../lib/recruitment-review/responses-wire.mjs'
import {decode,edition} from '../lib/recruitment-review/interview-wire.mjs'
import {trialRequest} from '../lib/recruitment-prompts/professional.mjs'
import {reviewedOutput} from '../lib/recruitment-review/workspace-core.mjs'
const role='INTERVIEW_QUESTIONS'
const rate={model:'gpt-6.2-sol',priceId:'offline',inputRate:1,outputRate:2,maxInput:50000,maxOutput:1280}
const sources=[{scope:'job',text:'Studio assistant. SQL or Excel required. Python preferred.'},
 {scope:'profile',authorized:true,text:'Documented a fictional catalog.'}]
const ctx=trialRequest(role,'en','test-rev',sources)
const {contract,task,revision}=ctx
const example={contract,task,revision,
 facts:[{source:'S01',span:'Studio assistant',field:'TITLE',kind:'BACKGROUND'},
  ...['SQL','Excel'].map(span=>({source:'S02',span,field:'SKILL',kind:'REQUIRED'})),
  {source:'S03',span:'Python',field:'SKILL',kind:'PREFERRED'},
  {source:'S04',span:'fictional catalog',field:'EXPERIENCE',kind:'BACKGROUND'}],
 nodes:[{op:'OR',args:[1,2],n:0}],roots:[0,5,3,4],
 draft:[{sources:['S02','S04'],text:'How would you check a catalog using SQL or Excel?'}],review:[],conflicts:[]}
const accept=x=>reviewedOutput(ctx,decode(JSON.stringify(x),ctx,rate),{task,request:'local'})
test('compact interview leaves all numbered sources and grouped conditions intact',()=>{
 const req=JSON.parse(serialize(ctx,rate))
 assert.equal(req.text.format.name,edition)
 assert.equal(req.max_output_tokens,1280)
 assert.deepEqual(JSON.parse(req.input).source,ctx.source)
 assert.equal(req.text.format.schema.properties.draft.maxItems,2)
 const row=accept(example)
 assert.equal(row.nodes.length,6)
 assert.deepEqual(row.nodes.at(-1),{op:'OR',args:[1,2],n:0})
 assert.deepEqual(row.source,ctx.source)
 assert.deepEqual(row.facts,example.facts)
 assert.deepEqual(row.roots,example.roots)
 const before=Buffer.byteLength(JSON.stringify({...example,nodes:row.nodes}))
 const after=Buffer.byteLength(JSON.stringify(example))
 assert.ok(after<before)
 console.log('SYNTHETIC_JSON_BYTES',before,after)
})
for(const [key,change]of [
 ['wrong revision',x=>x.revision='different'],
 ['lost source',x=>x.facts.pop()],
 ['false quotation',x=>x.facts[0].span='Fictional CEO'],
 ['required downgraded',x=>x.facts.forEach(f=>f.kind='BACKGROUND')],
 ['source tail',x=>x.draft[0].sources=['S07']],
 ['unreachable',x=>x.roots.pop()],
 ['invented amount',x=>x.draft[0].text='How about 5000 dollars?'],
 ['three lines',x=>x.draft.push(x.draft[0],x.draft[0])],
 ['two questions per line',x=>x.draft[0].text+=' Anything more?'],
 ['malformed node',x=>x.nodes[0].args=[1,9]],
 ['missing fact scope',x=>x.facts[3].source='S04']
])test('reject '+key,()=>{
 const x=structuredClone(example);change(x);assert.throws(()=>accept(x),/FORMAT/)
})
test('ordinary job requests and larger archived interviews keep the old format',()=>{
 for(const [c,r] of [[ctx,{...rate,maxOutput:3000}],[trialRequest('JD_GENERATE','en','job',[sources[0]]),rate]]){
  const body=JSON.parse(serialize(c,r));assert.equal(body.text.format.name,'recruitment_material')
  assert.deepEqual(body.text.format.schema,c.schema)
  assert.equal(body.instructions,c.instructions)
 }
})
test('usage and reaching the numeric limit alone never imply truncation',async()=>{
 const msg={id:'synthetic',usage:{input_tokens:250,output_tokens:1280},model:rate.model,service_tier:'default',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(example)}]}],status:'completed'}
 for(const [patch,reason]of [[{},undefined],[{output:[]},'EMPTY_OUTPUT'],[{status:'incomplete'},'INCOMPLETE'],
  [{status:'incomplete',incomplete_details:{reason:'content_filter'}},'INCOMPLETE'],
  [{status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[]},'OUTPUT_TRUNCATED']]){
  const r=await receive(Response.json({...msg,...patch}),rate)
  assert.equal(r.reason,reason)
  assert.equal(r.usable,!reason)
  assert.equal(r.output,1280)
  assert.equal(r.estimate,2810)
  if(reason)assert.equal(r.text,null)
 }
})

test('one-of requirements cannot be strengthened by silently changing the connector',()=>{
 const both=structuredClone(example)
 both.nodes[0].op='AND'
 assert.throws(()=>accept(both),/FORMAT/)
 const mixed=structuredClone(example)
 mixed.nodes[0].args=[1,3]
 mixed.roots=[0,5,2,4]
 assert.throws(()=>accept(mixed),/FORMAT/)
 const exchange=structuredClone(example)
 exchange.draft[0].sources=['S04']
 assert.throws(()=>accept(exchange),/FORMAT/)
})
