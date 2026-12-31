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
