import {test}from'node:test';import assert from'node:assert/strict';
import {fixtures,authority}from'../examples/review/inputs.mjs';
import {confirmBaseline,adopt,examine,assertCurrent}from'../lib/recruitment-review/baseline.mjs';
const make=(item,auth=authority)=>confirmBaseline(auth,item.job,item.revision,item.conditions.map(()=>true));
for(const item of fixtures)test('independent confirmed baseline '+item.job,()=>{
 const b=make(item);assert.ok(Object.isFrozen(b.evidence.facts));assert.equal(b.context.task,item.task);
 assert.throws(()=>confirmBaseline(authority,item.job,item.revision,[]),/CONFIRM/);
 assert.throws(()=>assertCurrent({...authority,membership:()=>({...authority.membership(),org:'other'})},b),/DENIED/);
 assert.throws(()=>assertCurrent({...authority,resolve:()=>({...item,revision:'other'})},b),/STALE/);
});
test('hold missing, unauthorized, changed text and unstaged edits',()=>{
 const b=make(fixtures[0]),text=fixtures[0].rows[0].text;
 const proof=examine(authority,b,text);assert.deepEqual(proof.issues,[]);
 assert.throws(()=>adopt(authority,proof,text,false),/HOLD/);
 assert.throws(()=>adopt(authority,proof,text+'X',true),/RECHECK/);
 assert.equal(adopt(authority,proof,text,true).dirty,true);
 for(const input of [text+'月薪 5000 元',text.replace('CFA 可选','CFA 必须'),text.replace('SQL',''),text.replace('未提供工资','')]){
  const review=examine(authority,b,input);assert.ok(review.issues.length);
  assert.throws(()=>adopt(authority,review,input,true),/HOLD/);
 }
});
test('profile grant and conflicts cannot be erased',()=>{
 const f=fixtures[3];assert.throws(()=>make(f,{...authority,resolve:()=>({...f,consent:null})}),/WITHDRAWN/);
 assert.ok(examine(authority,make(fixtures[6]),fixtures[6].rows[0].text).issues.includes('CONFLICT'));
});
test('minimum alternatives, ranges and degree claims retain original scope',()=>{
 const m=fixtures[7],s=m.rows[0].text;
 for(const t of [s.replace('两种','一种'),s.replace('禁止代签','无需代签'),s.replace('若驻场','驻场'),s.replace('2 天','3 天')]){
  assert.ok(examine(authority,make(m),t).issues.length,t);
 }
 const f=fixtures[6];assert.ok(examine(authority,make(f),f.rows[0].text.replace('No degree required','Degree required')+' To be confirmed.').issues.length);
 const a=fixtures[0];assert.ok(examine(authority,make(a),a.rows[0].text.replace('Python 和 SQL','Python 或 SQL')).issues.length);
});
for(const item of fixtures)test('reviewed expression and source bindings '+item.job,()=>{
 const b=make(item),text=item.reviewedRenderings[0].text;
 assert.deepEqual(examine(authority,b,text).issues,[]);
 for(const edited of [text+' Free board.',text+' 免费接送。',text+' 增加要求。'])
  assert.throws(()=>adopt(authority,examine(authority,b,edited),edited,true),/HOLD/);
 const row=structuredClone(item),auth={...authority,resolve:()=>row};
 row.reviewedRenderings[0].sources.pop();
 assert.ok(examine(auth,make(row,auth),text).issues.includes('UNVERIFIED_RENDERING'));
});
