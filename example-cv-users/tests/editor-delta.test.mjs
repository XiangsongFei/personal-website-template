import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewDelta} from '../lib/recruitment-prompts/editor-delta.mjs'
const node=(op,...args)=>({op,args,n:0})
const ctx={revision:'1',org:'D',job:'J',task:'JD_GENERATE',consent:null,source:['Planner','A is mandatory.','B or C is required.','D is a plus.','E is not required.','Fee 15.'].map((text,i)=>({id:'S'+i,text,scope:'job'}))}
const base={...ctx,facts:['Planner','A','B','C','D','E','15'].map((span,i)=>({span,source:'S'+[0,1,2,2,3,4,5][i],field:i?'SKILL':'TITLE',kind:['BACKGROUND','REQUIRED','REQUIRED','REQUIRED','PREFERRED','NOT_REQUIRED','BACKGROUND'][i]})),conflicts:[],nodes:[...Array.from({length:7},(_,i)=>node('ATOM',i)),node('OR',2,3),node('AND',1,7)],roots:[0,8,4,5,6],draft:ctx.source.map(s=>({text:s.text,sources:[s.id]}))}
for(const [desc,mutate,expected]of [
 ['exact',()=>{},null],['root order',g=>g.roots.reverse(),null],['choice order',g=>g.nodes[7].args.reverse(),null],
 ['fact renumber',g=>{[g.facts[2],g.facts[3]]=[g.facts[3],g.facts[2]];g.nodes[2].args=[3];g.nodes[3].args=[2]},null],
 ['known title',g=>g.facts[0].kind='UNSPECIFIED','TITLE_UNSPECIFIED'],
 ['strength',g=>g.facts[4].kind='OPTIONAL','FACT_OR_STRENGTH_CHANGED'],
 ['scope',g=>{g.nodes[7].args=[1,2];g.nodes[8].args=[3,7]},'LOGIC_CHANGED'],
 ['connector',g=>g.nodes[7].op='AND','LOGIC_CHANGED'],
 ['double negative',g=>{g.nodes.push(node('NOT',5));g.roots[3]=9},'NEGATION_SCOPE'],
 ['omission',g=>g.draft.shift(),'CHECK_TITLE'],['number',g=>g.draft[5].text='Fee 150.','NUMBER_REVIEW'],
 ['reference changed',g=>g.facts[6].source='S0','UNVERIFIED_QUOTE'],
 ['draft ids',g=>g.draft[0].sources=['missing'],'UNVERIFIED_CITATION'],
 ['foreign context',(g,c)=>c.org='E','STALE_OR_SOURCE_CHANGED'],
 ['new source',(g,c)=>c.source[0].text='Pilot','STALE_OR_SOURCE_CHANGED'],
 ['unconfirmed claims',g=>g.draft[3].text+=' With bonuses.','CHECK_TEXT_WITH_SOURCE'],
 ['multiline phrasing',g=>{g.draft[1].text='A is required.';g.draft[3].text='D is preferred.'},null],
 ['conflict',g=>g.conflicts=['pending'],'CONFLICT_REVIEW']
])test(desc,()=>{
 const g=structuredClone(base),c=structuredClone(ctx);mutate(g,c)
 const result=reviewDelta(base,c,g,['CONFIRM'])
 if(expected)assert.ok(result.alerts.includes(expected),JSON.stringify(result))
 else{assert.deepEqual(result.alerts,[]);assert.ok(result.notes.includes('SAME_FACT_GRAPH'))}
 assert.equal(result.autoApply,false);assert.equal(result.adopted,false);assert.deepEqual(result.strict,['CONFIRM'])
})
