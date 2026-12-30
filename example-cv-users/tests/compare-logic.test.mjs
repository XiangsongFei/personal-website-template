import {numberingOnly} from '../lib/recruitment-prompts/compare-logic.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const atom=i=>({op:'ATOM',args:[i],n:0})
const both=(...a)=>({op:'AND',args:a,n:0})
const one=(...a)=>({op:'AT_LEAST_N',args:a,n:1})
const base={task:'EXTRACT',revision:'v1',facts:['A','B','C','D'],nodes:[atom(0),atom(1),atom(2),atom(3),one(1,2),both(0,4)],roots:[5,3],conflicts:[]}
const same={...base,nodes:[atom(0),atom(1),atom(2),one(1,2),both(0,3),atom(3)],roots:[4,5]}
test('preserve nesting, renumber nodes only',()=>assert.deepEqual(numberingOnly(base,same),{status:'SAME_TREE_CHECK_WORDING',autoApply:false}))
for(const [k,change]of Object.entries({
 threshold:g=>g.nodes[3].n++,scope:g=>g.nodes[3].args=[0,2],operator:g=>g.nodes[4].op='OR',unknown:g=>g.nodes[4].op='Q',
 reversed:g=>g.roots.reverse(),repeat:g=>g.roots.push(5),orphan:g=>g.nodes.push(atom(0)),cycle:g=>g.nodes[4].args=[0,4],
 provenance:g=>g.facts[0]='new',revision:g=>g.revision='v2',conflict:g=>g.conflicts.push('review')
}))test(k,()=>{const g=structuredClone(same);change(g);const d=numberingOnly(base,g);assert.equal(d.status,'REVIEW_REQUIRED');assert.equal(d.autoApply,false)})
import {rootChange} from '../lib/recruitment-prompts/compare-logic.mjs'
test('independent root order is reported separately, no adoption',()=>{
 const g=structuredClone(same);g.roots.reverse()
 assert.deepEqual(rootChange(base,g),{status:'CHECK_ROOT_ORDER_AND_WORDING',autoApply:false})
 g.nodes[4].args.reverse()
 assert.equal(rootChange(base,g).status,'REVIEW_REQUIRED')
})
import {editorialReview} from '../lib/recruitment-prompts/compare-logic.mjs'
test('modifier within the same source can explain a quote variance, not a new obligation',()=>{
 const facts=[{source:'S1',span:'GIS',kind:'OPTIONAL',field:'TOOL'},{source:'S2',span:'Mapper',kind:'BACKGROUND',field:'TITLE'}];
 const ref={task:'JD',revision:'v',facts,roots:[0,1],nodes:[atom(0),atom(1)],source:[{id:'S1',text:'GIS 可选'},{id:'S2',text:'Mapper'}],conflicts:[]};
 const answer=structuredClone(ref);answer.roots.reverse();answer.facts[0].span='GIS 可选';answer.draft=[{sources:['S1'],text:'GIS 可选'}];
 const v={issues:['LOGIC','WORDING_OR_FACT','FACT']};
 const out=editorialReview(ref,answer,v);
 assert.deepEqual(out.attention,['WORDING_OR_FACT','TITLE_MISSING']);assert.deepEqual(out.strict,v.issues);assert.equal(out.autoApply,false);
 answer.facts[0].kind='REQUIRED';assert.ok(editorialReview(ref,answer,v).attention.includes('FACT'));
});
