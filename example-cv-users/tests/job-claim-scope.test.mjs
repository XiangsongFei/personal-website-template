import test from 'node:test';
import assert from 'node:assert/strict';
import {context,reviewedOutput,draftTransition} from '../lib/recruitment-review/workspace-core.mjs';
import {simulatedMaterials} from './fixtures/material-adapter.mjs';
import {randomUUID as id} from 'node:crypto';

async function example(brief,task='JD_OPTIMIZE'){
 const cmd={basis:{job:{title:'Map curator',spec:{skills:[],roles:[],type:[],years:null,cities:[]}}},
    brief,language:'en',request:id(),task,action:'generate'};
 const ctx=context(cmd,'r8');
 const output=await simulatedMaterials().generate(ctx);
 return {cmd,ctx,output};
}
for(const [name,source,rewrite] of [
 ['salary period','USD 400 per week.','USD 400 per month.'],
 ['false benefit','A team lunch is not provided.','Free team lunch.'],
 ['required','A license is required.','A license is optional.'],
 ['waiver','No evening travel is required.','Evening travel is required.'],
 ['untouched absence','Travel frequency not specified.','No travel required.'],
 ['preference','SQL is a plus.','SQL is required.'],
 ['voluntary','作品自愿提交。','作品优先提交。'],
 ['OR group','Python or SQL is required.','Python and SQL are required.'],
 ['CN choices','R 或 Excel 二选一。','R 和 Excel 均需掌握。'],
 ['ordinary duty','负责每周绘图。','必须具备绘图经验。'],
 ['prohibition','不得复制外部资料。','可以复制外部资料。']
])test('a source ID cannot justify a changed condition: '+name,async()=>{
 const {ctx,cmd,output}=await example(source);
 const line=output.draft.at(-1);
 assert.equal(line.text,source);
 line.text=rewrite;
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
test('role label is pinned even when neither name has a common occupational keyword',async()=>{
 const {ctx,cmd,output}=await example('Draw topographic maps.','JD_GENERATE');
 const material=reviewedOutput(ctx,output,cmd);
 const text=material.suggestion.replace('Map curator','Copy writer');
 const saved=draftTransition({text,action:'save',proposal:material.proposal},{version:0},material,ctx);
 assert.ok(saved.editIssues.includes('CLAIM_CHANGED'));
 assert.throws(()=>draftTransition({action:'adopt',text,proposal:material.proposal,confirmed:true},saved,material,ctx),/CONFIRM/);
 output.draft[0].text='Copy writer';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
test('mislabelled title and preferred-as-required facts are blocked before display',async()=>{
 const {ctx,cmd,output}=await example('SQL preferred.','REQUIREMENTS_EXTRACT');
 output.facts[0].field='TITLE';output.facts[0].kind='UNSPECIFIED';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
 output.facts[0].kind='BACKGROUND';output.facts[1].kind='REQUIRED';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
for(const [a,b]of [
 ['SQL preferred.','SQL is a plus.'],['SQL required.','SQL mandatory.'],
 ['Training is optional.','Training is voluntary.'],['无需提供作品。','不要求提供作品。'],
 ['Compile notes.','Organise written notes.'],['Design the timeline.','Prepare the timeline.']
])test('reviewable wording with the same force: '+a,async()=>{
 const {ctx,cmd,output}=await example(a);output.draft.at(-1).text=b;
 const result=reviewedOutput(ctx,output,cmd);
 assert.ok(result.issues.includes('UNVERIFIED_BASELINE'));
 assert.deepEqual(result.source,ctx.source);
});

test('changing a standalone choice into a conjunction requires a new source review',async()=>{
 const {ctx,cmd,output}=await example('Paint or varnish.');
 const result=reviewedOutput(ctx,output,cmd);
 const text=result.suggestion.replace(' or ',' and ');
 const edit=draftTransition({action:'save',text,proposal:result.proposal},{version:0},result,ctx);
 assert.ok(edit.editIssues.includes('CLAIM_CHANGED'));
 assert.throws(()=>draftTransition({action:'adopt',confirmed:true,text,proposal:result.proposal},edit,result,ctx),/CONFIRM/);
});
test('an unsupported modality in one source cannot be borrowed from the next source',async()=>{
 const {ctx,cmd,output}=await example('French optional. Spanish required.');
 output.draft[1].text='French required.';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
test('an explicit title line in a fresh draft must not change silently',async()=>{
 const cmd={basis:{draftJob:id()},brief:'Job title: Shift planner\nTravel is optional.',language:'en',request:id(),task:'JD_GENERATE',action:'generate'};
 const ctx=context(cmd,'r5');
 const output=await simulatedMaterials().generate(ctx);
 assert.equal(reviewedOutput(ctx,output,cmd).sourceTitle,'Shift planner');
 output.draft[0].text='Job title: Operations planner';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
test('do not invent one mandatory fact per option',async()=>{
 const {ctx,cmd,output}=await example('Either French or Dutch is required.');
 output.facts[1].kind='REQUIRED';
 output.facts[1].span='Dutch';
 assert.throws(()=>reviewedOutput(ctx,output,cmd),/FORMAT/);
});
test('explicitly grouped alternatives from the same sentence remain reviewable',async()=>{
 const {ctx,cmd,output}=await example('Either French or Dutch is required.');
 const fact=output.facts[1];
 output.facts[1]={...fact,kind:'REQUIRED',span:'French'};
 output.facts.push({...fact,kind:'REQUIRED',span:'Dutch'});
 output.nodes.push({op:'ATOM',args:[2],n:0},{op:'OR',args:[1,2],n:0});
 output.roots=[0,3];
 assert.equal(reviewedOutput(ctx,output,cmd).nodes[3].op,'OR');
});
test('prior historical drafts are rechecked on adoption without changing their stored text',async()=>{
 const {ctx,cmd,output}=await example('Spanish is optional.');
 const prior=reviewedOutput(ctx,output,cmd);
 prior.lines.at(-1).text='Spanish is required.';
 prior.suggestion=prior.lines.map(line=>line.text).join('\n');
 const old={version:1,adopted:false,proposal:prior.proposal,text:prior.suggestion};
 const copy=structuredClone(old);
 assert.throws(()=>draftTransition({action:'adopt',confirmed:true,proposal:prior.proposal,text:old.text},old,prior,ctx),/CONFIRM|FORMAT/);
 assert.deepEqual(old,copy);
});

test('only a complete editorial status may follow an unchanged job title',async()=>{
 const {alteredTitle}=await import('../lib/recruitment-review/job-claims.mjs')
 for(const flag of ['draft','Edited','revised','草稿','已编辑','修订稿']){
  assert.equal(alteredTitle('Field designer','Job title: Field designer ('+flag+')'),false)
 }
 assert.equal(alteredTitle('景观设计师','景观设计师（草稿）'),false)
 for(const candidate of ['Field designer (senior)','Field designer II','Field designer (remote)',
  'Field designer (draft) + housing','Design lead (edited)','Field designer (edited now)']){
  assert.equal(alteredTitle('Field designer',candidate),true)
 }
})
