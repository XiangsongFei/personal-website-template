import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decode} from '../lib/recruitment-review/interview-wire.mjs'
import {serialize} from '../lib/recruitment-review/responses-wire.mjs'
import {trialRequest} from '../lib/recruitment-prompts/professional.mjs'
import {reviewedOutput} from '../lib/recruitment-review/workspace-core.mjs'

const task='INTERVIEW_QUESTIONS'
const rate={model:'gpt-6.2-sol',priceId:'fixture',inputRate:1,outputRate:2,maxInput:50000,maxOutput:1280}
const waived='NOT_REQUIRED',hard='REQUIRED'
function sample(text,entries){
 const lang=/[\u4e00-\u9fff]/u.test(text)?'zh':'en'
 const ctx=trialRequest(task,lang,'local-revision',[{scope:'job',text}])
 const facts=entries.map(([span,kind])=>({source:'S01',span,kind,field:'SKILL'}))
 const wire={contract:ctx.contract,task,revision:ctx.revision,facts,roots:facts.map((_,i)=>i),nodes:[],
  draft:[{sources:['S01'],text:lang==='zh'?'你会怎样安排学习？':'How would you approach learning a tool?'}],
  review:[],conflicts:[]}
 function validate(value=wire,limits=rate){
  return reviewedOutput(ctx,decode(JSON.stringify(value),ctx,limits),{task,request:'local-only'})
 }
 return {wire,ctx,validate}
}
const examples=[
 'SQL is not a required skill.',
 'SQL is not an essential qualification.',
 'SQL is not mandatory.',
 'SQL is not required.',
 'SQL is not a mandatory requirement.',
 'No SQL knowledge is required.',
 'SQL 不是必须掌握的技能。',
 'SQL 并非必备技能。',
 '不要求必须掌握 SQL。',
 'SQL 不是必需技能。',
 '无需掌握 SQL。'
]
for(const text of examples)test('waiver stays NOT_REQUIRED: '+text,()=>{
 const {validate,ctx,wire}=sample(text,[['SQL',waived]])
 const expanded={...wire,nodes:[{op:'ATOM',args:[0],n:0}]}
 const original=reviewedOutput(ctx,expanded,{task,request:'local-only'})
 assert.equal(JSON.parse(serialize(ctx,rate)).max_output_tokens,1280)
 assert.deepEqual(validate(),original)
 assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],kind:hard}]}),/FORMAT/)
})
for(const text of [
 'SQL is not a required skill, but Python is mandatory.',
 'Python is required and SQL is not a required skill.',
 'SQL is not required, Python is required.',
 'SQL is not required but you must use Python.',
 'SQL 并非必须，但 Python 必须掌握。',
 'SQL 非必需，Python 必需。',
 'SQL 不是必备技能，但需要掌握 Python。',
 '不要求 SQL，须具备 Python 经验。',
 'SQL is not a required skill, but Python is required.',
 '不要求 SQL，但必须掌握 Python。',
 'Python 必须掌握，SQL 不是必备技能。'
])test('independent obligation stays with its subject: '+text,()=>{
 const {validate,wire}=sample(text,[['SQL',waived],['Python',hard]])
 assert.deepEqual(validate().facts,wire.facts)
 const [left,right]=wire.facts
 for(const facts of [[left],[right],[{...left,kind:hard},{...right,kind:waived}],[left,{...right,kind:waived}]]){
  assert.throws(()=>validate({...wire,facts,roots:facts.map((_,i)=>i)}),/FORMAT/)
 }
})
test('the waiver cannot satisfy an independent required OR group',()=>{
 const {validate,wire}=sample('SQL is not a required skill, but Python or R is required.',[['SQL',waived],['Python',hard],['R',hard]])
 wire.nodes=[{op:'OR',args:[1,2],n:0}];wire.roots=[0,3]
 assert.deepEqual(validate().nodes.at(-1),wire.nodes[0])
 assert.throws(()=>validate({...wire,nodes:[],roots:[0,1,2]}),/FORMAT/)
 assert.throws(()=>validate({...wire,nodes:[{op:'OR',args:[0,1],n:0}],roots:[2,3]}),/FORMAT/)
})
test('a waived OR is not a mandatory choice for the next clause',()=>{
 const {validate,wire}=sample('SQL or Excel is not required, but Python is mandatory.',[['SQL',waived],['Excel',waived],['Python',hard]])
 assert.deepEqual(validate().facts,wire.facts)
})
test('wrong facts and false or missing citations still fail',()=>{
 const {validate,wire}=sample('SQL is not a required skill.',[['SQL',waived]])
 for(const patch of [{span:'Excel'},{span:''},{source:'S99'},{kind:'BACKGROUND'}])
  assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],...patch}]}),/FORMAT/)
 assert.throws(()=>validate({...wire,draft:[{sources:['S99'],text:'Why?'}]}),/FORMAT/)
 assert.throws(()=>validate({...wire,draft:[{sources:[],text:'Why?'}]}),/FORMAT/)
})

test('negating a waiver or a lower bound does not remove a requirement',()=>{
 for(const source of ['No less than two years of SQL is required.','SQL is not only required, it is tested.']){
  const {validate,wire}=sample(source,[['SQL',hard]])
  assert.deepEqual(validate().facts,wire.facts)
  assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],kind:waived}]}),/FORMAT/)
 }
})
test('no negation may capture a separate obligation or change a soft preference',()=>{
 for(const [text,expected] of [
  ['SQL is preferred but not required.','PREFERRED'],
  ['SQL is optional, not mandatory.','OPTIONAL'],
  ['SQL 优先，但不要求。','PREFERRED']
 ]){
  const {validate,wire}=sample(text,[['SQL',expected]])
  assert.deepEqual(validate().facts,wire.facts)
  assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],kind:hard}]}),/FORMAT/)
 }
})
test('waiver in one source cannot supply evidence for the next required fact',()=>{
 const {wire}=sample('SQL is not a required skill.',[['SQL',waived]])
 const adjacent=trialRequest(task,'en',wire.revision,[{scope:'job',text:'SQL is not a required skill. Python is required.'}])
 const withBoth={...wire,roots:[0,1],facts:[...wire.facts,{source:'S02',kind:hard,field:'SKILL',span:'Python'}]}
 const validate=value=>reviewedOutput(adjacent,decode(JSON.stringify(value),adjacent,rate),{task,request:'local-only'})
 assert.deepEqual(validate(withBoth).facts,withBoth.facts)
 assert.throws(()=>validate(wire),/FORMAT/)
 assert.throws(()=>validate({...withBoth,facts:[wire.facts[0],{...withBoth.facts[1],source:'S01'}]}),/FORMAT/)
})

for(const [text,span]of [
 ['SQL is required for reporting or analysis.','SQL'],
 ['SQL is required for reporting or analysis.','SQL is required for reporting or analysis.'],
 ['SQL is essential for reconciling invoices or payments.','SQL'],
 ['SQL is mandatory to build reports or audit records.','SQL'],
 ['必须掌握 SQL，用于报表或分析。','SQL'],
 ['须具备 SQL 技能以便核对或汇总库存。','SQL']
])test('a required skill is not an alternative between its uses: '+text+' / '+span,()=>{
 const {validate,wire,ctx}=sample(text,[[span,hard]])
 const expanded={...wire,nodes:[{op:'ATOM',args:[0],n:0}]}
 assert.deepEqual(validate(),reviewedOutput(ctx,expanded,{task,request:'local-only'}))
 assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],kind:waived}]}),/FORMAT/)
})
test('an OR between activities cannot replace the mandatory skill choice in the same source',()=>{
 const {validate,wire}=sample('SQL or Excel is required for reporting or analysis.',
  [['SQL',hard],['Excel',hard],['reporting','RESPONSIBILITY'],['analysis','RESPONSIBILITY']])
 assert.throws(()=>validate(),/FORMAT/)
 assert.throws(()=>validate({...wire,nodes:[{op:'OR',args:[2,3],n:0}],roots:[0,1,4]}),/FORMAT/)
 const result=validate({...wire,nodes:[{op:'OR',args:[0,1],n:0}],roots:[2,3,4]})
 assert.deepEqual(result.nodes.at(-1).args,[0,1])
})
test('later mandatory choices survive the purpose of an earlier skill',()=>{
 const {validate,wire}=sample('SQL is required for reports, and Python or R is mandatory.',
  [['SQL',hard],['Python',hard],['R',hard]])
 assert.throws(()=>validate(),/FORMAT/)
 const both=validate({...wire,nodes:[{op:'OR',args:[1,2],n:0}],roots:[0,3]})
 assert.deepEqual(both.nodes.at(-1).args,[1,2])
})
test('a required-to predicate introducing alternative skills still needs its OR',()=>{
 const full='Applicants are required to know SQL or Python.'
 assert.throws(()=>sample(full,[[full,hard]]).validate(),/FORMAT/)
 const {validate,wire}=sample(full,[['SQL',hard],['Python',hard]])
 assert.throws(()=>validate(),/FORMAT/)
 assert.deepEqual(validate({...wire,nodes:[{op:'OR',args:[0,1],n:0}],roots:[2]}).nodes.at(-1).args,[0,1])
})

for(const [text,span,field,kind] of [
 ['Essential Services Analyst','Essential Services Analyst','TITLE','BACKGROUND'],
 ['The team provides essential services.','essential services','BACKGROUND','BACKGROUND'],
 ['Maintain required records for the department.','Maintain required records','DUTY','RESPONSIBILITY'],
 ['Coordinate mandatory training events.','Coordinate mandatory training events','DUTY','RESPONSIBILITY'],
 ['Essential Services Analyst, SQL is not a required skill.','SQL','SKILL',waived]
])test('descriptive modifier is not a standalone qualification: '+text,()=>{
 const {ctx,wire,validate}=sample(text,[[span,kind]])
 wire.facts[0].field=field
 const expanded={...wire,nodes:[{op:'ATOM',args:[0],n:0}]}
 assert.deepEqual(validate(),reviewedOutput(ctx,expanded,{task,request:'local-only'}))
})
for(const text of ['SQL is essential.','Essential skills: SQL.','SQL is an essential skill.',
 'SQL required.','Mandatory: SQL.','Essential Services Analyst, SQL is required.',
 'SQL is mandatory for this role.','Applicants must know SQL.']){
 test('a real obligation cannot be hidden by a title or background label: '+text,()=>{
  const {wire,validate}=sample(text,[['SQL',hard]])
  assert.deepEqual(validate().facts,wire.facts)
  for(const field of ['TITLE','BACKGROUND']){
   assert.throws(()=>validate({...wire,facts:[{...wire.facts[0],kind:'BACKGROUND',field}]}),/FORMAT/)
  }
 })
}
