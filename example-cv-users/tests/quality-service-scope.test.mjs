import test from 'node:test';
import assert from 'node:assert/strict';
import {context,reviewedOutput,draftTransition} from '../lib/recruitment-review/workspace-core.mjs';
import {simulatedMaterials} from './fixtures/material-adapter.mjs';
const cmd={basis:{draftJob:true},language:'en',task:'JD_OPTIMIZE',action:'generate',request:'synthetic'};
async function setup(brief,lang='en'){
 const call={...cmd,brief,language:lang};
 const ctx=context(call,'quality-r2');
 const result=await simulatedMaterials().generate(ctx);
 return {call,ctx,result};
}
for(const [source,next,lang] of [
 ['SQL is required, unless exempt.','SQL is required.','en'],
 ['Python is required?','Python is required.','en'],
 ['是否必须掌握 SQL。','必须掌握 SQL。','zh'],
 ['Compile notes.','Flexible hours.','en'],
 ['Compile notes.','Signing incentive.','en'],
 ['编制报告。','弹性工时。','zh'],
 ['Compile notes.','Relocation assistance.','en'],
 ['编制报告。','提供落户支持。','zh'],
 ['CNY 8000 per month.','CNY 8000 per year.','en'],
 ['不得复制报告。','必须复制报告。','zh'],
]){
 test('reject unsupported rewrite '+next,async()=>{
   const {call,ctx,result}=await setup(source,lang);
   result.draft[0].text=next;
   assert.throws(()=>reviewedOutput(ctx,result,call),/FORMAT/);
 });
 test('allow original '+source,async()=>{
   const {call,ctx,result}=await setup(source,lang);
   assert.deepEqual(reviewedOutput(ctx,result,call).source,ctx.source);
 });
}
for(const text of ['SQL is required, unless exempt.','Python is required?','是否必须掌握 SQL。'])test('ambiguous must not become a positive fact '+text,async()=>{
 const {call,ctx,result}=await setup(text,/是否/u.test(text)?'zh':'en');
 result.facts[0].kind='REQUIRED';
 assert.throws(()=>reviewedOutput(ctx,result,call),/FORMAT/);
});
test('edited draft cannot adopt by removing a condition',async()=>{
 const {call,ctx,result}=await setup('SQL is required, unless exempt.');
 const material=reviewedOutput(ctx,result,call);
 const text='SQL is required.';
 const saved=draftTransition({action:'save',proposal:material.proposal,text},{version:0},material,ctx);
 assert.ok(saved.editIssues.includes('CLAIM_CHANGED'));
 assert.throws(()=>draftTransition({action:'adopt',proposal:material.proposal,text,confirmed:true},saved,material,ctx),/CONFIRM/);
});
