// Local reading aid only. Never add evidence to matching or provider inputs.
import {scopeLines} from './clause-notes.ts';
import type {Line} from './job-text.ts';
import {terms} from './model.ts';

type Language='zh'|'en';
type Clause={field:Line['field'];values:Line['values'];strength:Line['strength'];quote:string};
const label=(v:string|number,lang:Language)=>terms.skills[String(v)][lang==='zh'?0:1];
const keyOf=(line:Clause)=>[...new Set(line.values)].sort().join('|');
export function contrast(jobs:{lines:Clause[]}[],lang:Language){
 if(jobs.length<2)return [];
 const groups=new Map<string,{title:string;mentions:{job:number;quote:string;kind:Clause['strength']}[]}>();
 jobs.forEach(({lines},i)=>{
  for(const l of lines){
   if(l.field!=='skills'||!l.values.length||l.values.some(v=>!Object.hasOwn(terms.skills,v)))continue;
   const key=keyOf(l);
   const group=groups.get(key)??{title:[...new Set(l.values)].map(v=>label(v,lang)).join(lang==='zh'?' 或 ':' or '),mentions:[]};
   if(!group.mentions.some(x=>x.job===i+1&&x.quote===l.quote&&x.kind===l.strength)){
    group.mentions.push({job:i+1,quote:l.quote,kind:l.strength});
   }
   groups.set(key,group);
  }
 });
 return [...groups.values()].map(g=>({...g,common:new Set(g.mentions.map(x=>x.job)).size===jobs.length&&
   new Set(g.mentions.map(x=>x.kind)).size===1}));
}

// Render a parenthesized expression as a question, never a decision.
// Do not handle unrecognized operands, scoped negation, or nested expressions.
export function question(quote:string,lang:Language,original=quote){
 const hit=quote.trim().match(/^([a-z+.#]+)(?:\s+and\s*|\s*且\s*)\(\s*([a-z+.#]+)(?:\s+or\s+|\s*或\s*)([a-z+.#]+)\s*\)$/iu);
 if(!hit||scopeLines(original).some(section=>section.hold&&section.raw.includes(quote)))return '';
 const ids=hit.slice(1).map(x=>Object.keys(terms.skills).find(k=>terms.skills[k].some(v=>v.toLowerCase()===x.toLowerCase())));
 if(ids.some(x=>!x)||new Set(ids).size!==3)return '';
 const [a,b,c]=ids.map(x=>label(x!,lang));
 return lang==='zh'?`请确认：是否要求 ${a}，并且在 ${b} 和 ${c} 中至少会一种？未计入匹配。`:
  `Check with the employer: is ${a} required alongside at least one of ${b} or ${c}? Excluded from matching.`;
}
