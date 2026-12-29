import test from 'node:test';
import assert from 'node:assert/strict';
import {tasks,request,contract,examples,operators,kinds,policy} from '../lib/recruitment-prompts/instructions.mjs';
import {check,separate,compareText} from '../lib/recruitment-prompts/review.mjs';
const job={scope:'job',text:'Python 和 SQL 必须掌握，Tableau 和 Power BI 至少掌握一种。CFA 可选。没有提供薪资。'};
const profile={scope:'profile',authorized:true,text:'完成合成项目的数据可视化。'};
const task='REQUIREMENTS_EXTRACT',revision='fiction-1',ctx=request(task,'zh',revision,[job]);
const facts=['Python','SQL','Tableau','Power BI','CFA','薪资'].map((span,i)=>({source:i<4?'S01':i===4?'S02':'S03',span,field:i<4?'SKILL':i===4?'CERTIFICATE':'PAY',kind:i<4?'REQUIRED':i===4?'OPTIONAL':'UNSPECIFIED'}));
const nodes=facts.map((_,i)=>({op:'ATOM',args:[i],n:0}));
nodes.push({op:'OR',args:[2,3],n:0},{op:'AND',args:[0,1,6],n:0});
const roots=[7,4,5];
const expected={revision,task,source:ctx.source,facts,nodes,roots,conflicts:[]};
const sample={task,contract,revision,facts,nodes,roots,conflicts:[],review:[],draft:ctx.source.map(r=>({text:r.text,sources:[r.id]}))};
for(const t of Object.keys(tasks))for(const lang of ['zh','en'])test(t+' '+lang,()=>{
 const rows=t==='AUTHORIZED_PROFILE_SUMMARY'?[profile]:['INTERVIEW_QUESTIONS','INVITATION_DRAFT'].includes(t)?[job,profile]:[job];
 const c=request(t,lang,revision,rows);
 assert.ok(c.instructions.includes(tasks[t][1]));assert.equal(c.source[0].id,'S01');assert.equal(c.schema.additionalProperties,false);
 assert.equal(new Set(Object.values(tasks).map(x=>x[1])).size,6);assert.equal(policy.live,false);
});
test('nine kinds, five operations and examples',()=>{assert.equal(kinds.length,9);assert.equal(operators.length,6);assert.ok(examples.length>=9);});
test('no unapproved profile',()=>{
 assert.throws(()=>request(task,'zh',revision,[job,profile]),/CONSENT/);
 assert.throws(()=>request('INTERVIEW_QUESTIONS','zh',revision,[job,{...profile,authorized:false}]),/CONSENT/);
});
test('groups, repeated source and manual review',()=>{
 const x=check(ctx,sample,expected);assert.equal(x.state,'HUMAN_REVIEW');assert.equal(x.accepted,false);assert.equal(x.autoApply,false);
 assert.equal(check(ctx,sample).state,'HOLD');
});
for(const [reason,change] of [
 ['FORMAT',x=>x.draft[0].text=' '],['CONTEXT',x=>x.revision='other-job'],['SOURCE',x=>x.facts[0].source='S02'],
 ['STRENGTH_OR_NEGATION',x=>x.facts[4].kind='PREFERRED'],['STRENGTH_OR_NEGATION',x=>x.facts[5].kind='NOT_REQUIRED'],
 ['STRENGTH_OR_NEGATION',x=>x.facts[0].kind='OPTIONAL'],['LOGIC',x=>x.nodes[6].op='AND'],
 ['LOGIC',x=>x.nodes[6].op='NOT'],['LOGIC',x=>x.nodes[7].args=[0,1,7]],['MISSING_OR_EXTRA',x=>x.facts.pop()],
 ['MISSING_REQUIRED',x=>x.draft.shift()],['NUMBERS',x=>x.draft[2].text='月薪 18000 元'],
 ['WORDING_OR_FACT',x=>x.draft[0].text+='提供食宿'],['SOURCE',x=>x.facts[1].span='Photoshop'],
 ['DRAFT_SOURCE',x=>x.draft[2].sources=['S999']],['CATEGORY',x=>x.facts[0].field='DUTY'],
 ['CONFLICT',x=>x.conflicts.push({sources:['S01','S02'],reason:'contradiction'})],
 ['FORMAT',x=>x.publish=true],['INCOMPLETE_TREE',x=>x.roots.pop()]
])test(reason+' '+change.toString().slice(3),()=>{
 const y=structuredClone(sample);change(y);const r=check(ctx,y,expected);
 assert.ok(r.issues.includes(reason),JSON.stringify(r.issues));assert.equal(r.state,'HOLD');assert.equal(r.autoApply,false);
});
test('both conflict sources remain mandatory',()=>{
 const b={...expected,conflicts:[['S01','S02']]};
 assert.ok(check(ctx,sample,b).issues.includes('CONFLICT'));
});
test('conditional and threshold scope',()=>{
 for(const [op,n]of [['AT_LEAST_N',2],['CONDITIONAL',0],['NOT',0]]){
  const copy=structuredClone(sample);
  copy.nodes.push({op,n,args:op==='NOT'?[7]:[7,4]});copy.roots=op==='NOT'?[8,4,5]:[8,5];
  const ref=structuredClone({...expected,nodes:copy.nodes,roots:copy.roots});
  assert.deepEqual(check(ctx,copy,ref).issues,[]);
  copy.nodes[8].args.reverse();if(op==='NOT')copy.nodes[8].args=[4];assert.equal(check(ctx,copy,ref).state,'HOLD');
 }
});
test('rewrites and additions',()=>{
 assert.deepEqual(compareText('React is essential.','React is required.'),[]);
 for(const [a,b]of [['上海','杭州'],['学历未说明','本科优先'],['会计专业','金融专业'],['3年','5年'],['不要求实习','要求实习'],['Hybrid','Remote'],['工资 1.5 万','工资 15 万'],['SQL or R','SQL and R']])assert.ok(compareText(a,b).length);
});
test('source boundaries and separation',()=>{
 const text='SQL. Prepare the report.';
 const rows=[{start:0,end:3,text:'SQL',category:'tools'},{start:5,end:text.length,text:text.slice(5),category:'duties'}];
 const r=separate(text,rows);assert.equal(r.context.length,1);assert.equal(r.skills.length,1);
 assert.throws(()=>separate(text,[{...rows[0],text:'R'}]),/source mismatch/);
});
import {replay} from '../lib/recruitment-prompts/archive.mjs';
const archived={index:1,purpose:'job_requirements_extract',model:'offline',result:{draft:'Swimming is optional.',review:[],evidence:[{field:'preferred',logic:'single',quote:'Swimming is optional.'}]}};
test('archived suggestions remain non-adoptable with numbered sources',()=>{
 const x=replay('Swimming is optional.','en',archived);
 assert.equal(x.adopted,false);assert.deepEqual(x.cites[0].src,['S01']);assert.ok(x.flags.includes('OPTIONAL_NE_PREFERRED'));
});
test('missing and negated differ',()=>{
 const r=structuredClone(archived),text='No location has been supplied.';
 r.result.evidence=[{field:'negative',logic:'all',quote:text}];r.result.draft=text;
 assert.ok(replay(text,'en',r).flags.includes('MISSING_NE_NEGATIVE'));
});
test('reject malformed archival evidence',()=>{
 for(const value of [null,{},[],{draft:' ',review:[],evidence:[]}])assert.throws(()=>replay('sample','en',{...archived,result:value}),/ARCHIVE_FORMAT/);
});
test('list punctuation and word boundaries cannot disappear',()=>{
 for(const [a,b]of [['Use A,B','Use AB'],['认证甲，乙','认证甲乙'],['Use C D','Use CD'],['1,200','1200']])assert.ok(compareText(a,b).length);
 assert.deepEqual(compareText('Use A, B','Use A,B'),[]);
});
for(const kind of ['NOT_REQUIRED','PROHIBITED','OPTIONAL','PREFERRED'])test('missing substantive '+kind+' row must be flagged',()=>{
 const x=structuredClone(sample),ref=structuredClone(expected);
 x.facts[4].kind=ref.facts[4].kind=kind;
 x.draft.splice(1,1);
 const r=check(ctx,x,ref);assert.equal(r.state,'HOLD');assert.ok(r.issues.includes('MISSING_CONDITION'));
});
test('negative travel paraphrase preserves meaning',()=>{
 assert.deepEqual(compareText('No travel','Travel is not needed.'),[]);
 assert.ok(compareText('No travel','Travel is needed.').length);
});
for(const [word,strength] of [['camping','PROHIBITED'],['parking','PROHIBITED'],['travel','NOT_REQUIRED'],['overtime','AMBIGUOUS']]){
 test('preserve semantic strength for '+word,()=>{
  const text='No '+word,context=request(task,'en',revision,[{scope:'job',text}]);
  const facts=[{source:'S01',span:text,field:'OTHER',kind:strength}];
  const tree={task,revision,facts,nodes:[{op:'ATOM',args:[0],n:0}],roots:[0],conflicts:[]};
  const x={...tree,contract,review:[],draft:[{sources:['S01'],text:word+' is not needed.'}]};
  const r=check(context,x,{...tree,source:context.source});
  if(strength==='NOT_REQUIRED')assert.deepEqual(r.issues,[]);
  else assert.ok(r.issues.includes('STRENGTH_OR_NEGATION'));
  assert.ok(check(context,x).issues.includes('STRENGTH_OR_NEGATION'));
  if(strength==='PROHIBITED'){
   x.draft[0].text=text;assert.equal(check(context,x,{...tree,source:context.source}).state,'HUMAN_REVIEW');
  }
 });
}
