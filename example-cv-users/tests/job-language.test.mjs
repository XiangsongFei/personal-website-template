import {test}from'node:test'
import assert from'node:assert/strict'
import {groupJob}from'../lib/recruitment-ai/lanes.mjs'
import {trialRequest}from'../lib/recruitment-prompts/professional.mjs'
import {allowedText}from'../lib/recruitment-ai/contract.ts'
const authority={membership:()=>({organization:'test',actor:'synthetic',role:'hr',active:true,verified:true,canDraft:true,stages:[9]})}
for(const [jd,kind]of[
 ['A permit is compulsory.','REQUIRED'],
 ['Permit renewal is not compulsory.','NOT_REQUIRED'],
 ['No supervisory experience is essential.','NOT_REQUIRED'],
 ['A graduate degree would be an asset.','PREFERRED'],
 ['Conference travel is not indicated.','UNSPECIFIED'],
 ['A sample is optional, not an advantage.','OPTIONAL'],
 ['Candidates must not share site records.','PROHIBITED'],
 ['A handover requires two copies.','UNSPECIFIED'],
 ['Must choose at least two of QGIS, CAD or R.','REQUIRED'],
 ['不得不使用测量工具。','AMBIGUOUS'],
 ['必须会操作仪器，另有记录经验加分。','AMBIGUOUS']
])test(jd,()=>{
 const row=groupJob(authority,jd,'zh','r').sources[0]
 assert.equal(row.kind,kind)
 assert.equal(jd.slice(row.start,row.end),jd)
 if(jd.includes('two of'))assert.equal(row.minimum,2)
})
test('common field and lab qualifications preserve original evidence',()=>{
 for(const jd of ['You must hold a valid trade certificate.','You must have at least three years of laboratory experience.','You must be fluent in Spanish.']){
  assert.ok(allowedText(jd))
  assert.equal(groupJob(authority,jd,'en','r').sources[0].text,jd)
 }
 assert.equal(allowedText('You must be fluent in Spanish. Contact: user@example.invalid'),false)
})
test('enterprise job optimization retains monetary and negative scope guidance',()=>{
 const r=trialRequest('JD_OPTIMIZE','en','sample',[{scope:'job',text:'Laboratory assistant. No travel required.'}])
 assert.match(r.instructions,/conditional benefits/)
 assert.deepEqual(r.source.map(x=>x.text),['Laboratory assistant.','No travel required.'])
})
for(const [jd,want,negative] of [
 ['No less than three years of laboratory experience is essential.','REQUIRED',false],
 ['No fewer than two completed projects are mandatory.','REQUIRED',false],
 ['No less than two certifications are required.','REQUIRED',false],
 ['A portfolio is non-compulsory.','NOT_REQUIRED',true],
 ['A degree is not strictly compulsory.','NOT_REQUIRED',true],
 ['Travel is not always compulsory.','AMBIGUOUS',true],
 ['No prior experience is compulsory.','NOT_REQUIRED',true]
])test('comparative and qualification scope: '+jd,()=>{
 const row=groupJob(authority,jd,'en','r').sources[0]
 assert.equal(row.kind,want);assert.equal(row.negated,negative)
 assert.equal(row.text,jd)
})
for(const [jd,kind] of [
 ['A degree is not normally compulsory.','AMBIGUOUS'],
 ['A degree is not usually compulsory.','AMBIGUOUS'],
 ['Housing is a benefit.','UNSPECIFIED'],
 ['Paid leave is a benefit.','UNSPECIFIED'],
 ['Accommodation would be a bonus.','UNSPECIFIED'],
 ['Laboratory experience is a benefit.','PREFERRED'],
 ['SQL proficiency would be an asset.','PREFERRED']
])test('scope of waivers and employer benefits: '+jd,()=>{
 const row=groupJob(authority,jd,'en','r').sources[0]
 assert.equal(row.kind,kind)
 assert.equal(row.text,jd)
})
