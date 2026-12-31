import {test}from'node:test'
import assert from'node:assert/strict'
import {editChangedClaim,unsupportedAmounts}from'../lib/recruitment-review/claims.mjs'
test('preserve the monetary subject, amount and time basis',()=>{
 for(const [a,b]of [['CNY 3000 per month','USD 3000 per day'],['月薪3000元','日薪3000元'],
  ['USD 30/hour','USD 30/day'],['Annual USD 30000','Annual USD 30000 plus commission'],
  ['Salary CNY 3,000','Salary CNY 3.000'],['月薪一万元','月薪十万元']]){
  assert.equal(editChangedClaim(a,b),true)
  assert.equal(unsupportedAmounts(a,b),true)
 }
 assert.equal(editChangedClaim('CNY 3000 per month','RMB 3000 monthly.'),false)
 assert.equal(unsupportedAmounts('CNY 3000 monthly. 2 positions.','RMB 3000 per month'),false)
})
test('actor, polarity and alternatives are not interchangeable',()=>{
 assert.ok(editChangedClaim('Designer assisted the team','Designer led the team'))
 assert.ok(editChangedClaim('Python or R required','Python and R required'))
 assert.ok(editChangedClaim('No travel required','Travel required'))
 assert.ok(editChangedClaim('无需证书','必须具备证书'))
 assert.equal(editChangedClaim('Python mandatory.','Python required.'),false)
 assert.equal(editChangedClaim('Hello','Hello, world'),false)
})

for(const [base,extra] of [
 ['数据记录员。负责整理周报。','提供免费食宿。'],
 ['Data recorder. Compile reports.','Free accommodation provided.'],
 ['记录员，整理周报。','包吃包住。'],
 ['收集进度。','员工享受带薪年假。'],
 ['协助整理周报。','提供员工宿舍。'],
 ['数据记录员。','包三餐，报销通勤费。'],
 ['整理资料。','五险一金。'],
 ['Compile reports.','Complimentary lodging included.'],
 ['Compose reports.','Room and board included.'],
 ['Data recording.','Meals are on us.'],
 ['Data recording.','Paid time off.'],
 ['Weekly duties.','Company-provided housing.'],
 ['Weekly duties.','Travel reimbursement available.'],
 ['Records clerk.','Includes dental insurance.'],
 ['记录员。','免费提供午餐。'],
 ['No accommodation provided.','Free housing provided.'],
 ['不包食宿。','提供住宿。'],
 ['Free meals.','Free lodging.']
])test('added perk needs its own source: '+extra,()=>{
 assert.equal(editChangedClaim(base,base+extra),true)
 assert.equal(unsupportedAmounts(base,base+extra),true)
})
test('no inference from a topic, partial provision, a condition or a missing detail',()=>{
 for(const [a,b]of [
  ['Arrange accommodation for visitors.','Accommodation provided.'],
  ['住宿自理。','包住。'],
  ['实习结束后可报销住宿费。','提供免费住宿。'],
  ['Housing provided.','Free accommodation provided.'],
  ['Lunch included.','All meals included.'],
  ['住宿未说明。','提供免费食宿。'],
  ['Free meals on weekends.','Free meals.'],
  ['Free accommodation provided.','Free accommodation provided. Free meals provided.']
 ])assert.equal(editChangedClaim(a,b),true)
})
test('neutral editing, retaining, and faithful equivalents of explicit original perks',()=>{
 for(const [a,b]of [
  ['数据记录员。整理周报。','数据记录员。汇总周报。'],
  ['Compile reports.','Prepare the weekly reports.'],
  ['免费提供食宿。','包吃包住。'],
  ['提供免费住宿。','免费提供住宿。'],
  ['Free accommodation provided.','Complimentary lodging is provided.'],
  ['Data recorder. Free meals.','Free meals. Data recorder.'],
  ['提供免费食宿。','提供免费食宿。']
 ])assert.equal(editChangedClaim(a,b),false)
})
test('recheck stored evidence independently of a preserved draft or profile quote',()=>{
 const text='Free accommodation provided.'
 assert.equal(editChangedClaim(text,text,'Weekly reports.'),true)
 assert.equal(unsupportedAmounts(text,text,''),true)
 assert.equal(unsupportedAmounts(text,'Complimentary lodging included.',text),false)
 assert.equal(editChangedClaim('整理周报。','整理周报。提供免费食宿。','整理周报。包食宿。'),false)
 assert.equal(editChangedClaim('整理周报。','整理周报。提供免费食宿。','整理周报。包住。'),true)
})
