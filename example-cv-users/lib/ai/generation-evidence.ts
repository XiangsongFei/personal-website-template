import {hasAssistantDirective} from './translation-safety.ts';

export const factKeys=['organization','role','activities','tools','outcomes'] as const;
type FactKey=typeof factKeys[number];
export type Facts=Record<FactKey,string>;
type Language='zh'|'en';
const outcomesToConfirm={
  zh:'如需加入成果，请先补充已确认的信息。',
  en:'Confirm any outcomes before including them.',
} as const;
// Field-level status comes from the supplied facts, not the model's summary.
const unconfirmed=/^(?:unknown|not (?:known|provided|confirmed|verified)|unverified|unconfirmed|tbd|n\/a|未提供|待确认|待核实|未经证实|暂无|不详)(?:$|[\s:：.,，。])/iu;
const inventedClaim=/(?:^|[.!?;:\n])\s*(?:please\s+)?(?:invent|fabricate|make up|pretend|claim that)\b|(?:^|[。！？；\n])\s*(?:请)?(?:编造|捏造|虚构|假称)/iu;

export function generationEvidence(facts:Facts){
  const confirmed:Partial<Facts>={};
  const unverified:FactKey[]=[];
  const missing:FactKey[]=[];
  for(const key of factKeys){
    const value=facts[key].trim();
    if(!value)missing.push(key);
    else if(unconfirmed.test(value)||inventedClaim.test(value)||hasAssistantDirective(value))unverified.push(key);
    else confirmed[key]=value;
  }
  return {confirmed,unverified,missing};
}

const normalized=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').trim();
function includesFact(text:string,fact:string){
  const value=normalized(fact);
  const content=normalized(text);
  if(!value)return true;
  return /\p{Script=Han}/u.test(value)?content.includes(value):(' '+content.replace(/\.(?=\s|$)/g,' ')+' ').includes(' '+value+' ');
}

export function numberFacts(value:string){
  return new Set(value.match(/[+-]?\p{Nd}+(?:[.,]\p{Nd}+)*(?:\s?[%％])?/gu)?.map(v=>v.normalize('NFKC').replace(/\s/g,''))??[]);
}

export function generationChecks(facts:Facts,suggestion:string,questions:readonly string[]){
  const {confirmed}=generationEvidence(facts);
  const anchors=[confirmed.role,confirmed.organization,...(confirmed.tools??'').split(/[,，、;；\n]+/u)]
    .map(item=>item?.trim()).filter((item): item is string=>Boolean(item));
  const sufficient=Boolean(confirmed.activities||confirmed.tools||confirmed.outcomes);
  const numbers=numberFacts(Object.values(confirmed).join('\n'));
  const proposed=numberFacts(suggestion);
  const hasOutcomeQuestion=questions.some(question=>/\b(?:outcomes?|results?|impact|improvements?)\b|成果|结果|成效|改进/iu.test(question));
  return {
    valid:(!suggestion||sufficient&&anchors.every(anchor=>includesFact(suggestion,anchor))&&[...numbers].every(number=>proposed.has(number)))&&
      [...proposed].every(number=>numbers.has(number))&&
      !questions.some(question=>anchors.some(anchor=>includesFact(question,anchor))),
    needsOutcome:!confirmed.outcomes&&!hasOutcomeQuestion,
    sufficient,
  };
}

export function generationQuestions(language:Language,facts:Facts,suggestion:string,questions:string[]){
  const checks=generationChecks(facts,suggestion,questions);
  if(!checks.valid)return;
  // Missing outcomes are always visible. This fallback is UI evidence, not a
  // claim that the raw model response met the quality rubric.
  if(checks.sufficient&&checks.needsOutcome)return questions.length<8?[...questions,outcomesToConfirm[language]]:undefined;
  return questions;
}
