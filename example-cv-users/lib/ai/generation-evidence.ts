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

// Only remove exact, standalone, trailing non-claims. Do not strip arbitrary
// negations, numbered statements, conditionals, or scopes inside real facts.
const nonClaim=/^(?:没有(?:测量|量化|核实)(?:效率提升|效率改善|成效|成果)|(?:没有|并未|未曾)带领团队|(?:i\s+)?(?:did not|didn't|never)\s+(?:(?:measure|quantify)\s+(?:any\s+)?(?:efficiency gains|efficiency improvements|impact)|lead\s+(?:(?:a|the)\s+)?team))$/iu;
const tailSentence=/(?:^|[。！？!?;；\n]|\.(?=\s))\s*([^。！？!?;；\n.]+)[。！？!?；;.]*$/u;
const relatedClaim=/\b(?:lead\w*|led|manage\w*|direct\w*|supervis\w*|efficien\w*|impact\w*|productiv\w*)\b|带领|领导|带队|牵头|团队负责人|管理团队|效率|成效|成果|产出|提升/iu;
function affirmativeEvidence(value:string,otherFacts:string){
  const original=value;
  for(;;){
    const tail=tailSentence.exec(value);
    if(!tail)break;
    const clauses=tail[1].trim().split(/[,，]\s*也\s*|,\s+and\s+/iu);
    if(!clauses.every(clause=>nonClaim.test(clause.trim())))break;
    // Retain an existing separator on the confirmed sentence.
    value=value.slice(0,tail.index+(/^[。！？!?;；.]/u.test(tail[0])?1:0)).trimEnd();
  }
  // If the owner also supplied related facts, keep the negative statement
  // rather than certify a possibly contradictory positive rewording.
  return value!==original&&relatedClaim.test(value+'\n'+otherFacts)?original:value;
}

export function generationEvidence(facts:Facts){
  const confirmed:Partial<Facts>={};
  const unverified:FactKey[]=[];
  const missing:FactKey[]=[];
  for(const key of factKeys){
    const value=facts[key].trim();
    if(!value)missing.push(key);
    else if(unconfirmed.test(value)||inventedClaim.test(value)||hasAssistantDirective(value))unverified.push(key);
    else if(key==='activities'||key==='outcomes'){
      const positive=affirmativeEvidence(value,factKeys.filter(other=>other!==key).map(other=>facts[other]).join('\n'));
      if(positive)confirmed[key]=positive;
      else unverified.push(key);
    }else confirmed[key]=value;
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

// AI2 may connect confirmed excerpts grammatically. New substantive claims
// cannot be certified by a vocabulary match alone, so require intact fact
// spans before accepting them. AI1 and translation have separate contracts.
const articles=new Set(['a','an','the','i']);
const connectives=new Set(['as','at','and','role','tools','tool','及']);
const toolLabels=new Set(['used','using','tools','tool','用']);
function factWords(text:string){
  const clean=text.normalize('NFKC').toLowerCase()
    // Exact equivalence for chart creation only. Keep ownership, quantity,
    // chart type, negation, and every other word subject to full grounding.
    .replace(/(?:绘制|制作)(了?\s*(?:一|\p{Nd}+)\s*张\s*(?:柱状图|结果图))(?=$|[\s，。；、：！？])/gu,'制作$1')
    .replace(/我?(?:使用|运用)/gu,'用')
    .replace(/我(?=用)/gu,'').replace(/[，。；、：！？]/g,' ');
  return (clean.match(/\p{Script=Han}|[\p{L}\p{N}]+(?:[.+#][\p{L}\p{N}+#]*)*/gu)??[])
    .map(word=>word.replace(/\.$/,''))
    .filter(word=>word&&!articles.has(word)&&word!=='并'&&word!=='了');
}
function snippets(text:string){
  return text.split(/(?:[。！？；!?;\n]+|\.(?=\s|$))/u).map(factWords).filter(words=>words.length);
}
function coversFact(output:string[][],covered:Set<string>,words:string[]){
  let matched=false;
  output.forEach((line,row)=>{
    for(let start=0;start<=line.length-words.length;start++){
      if(!words.every((word,index)=>line[start+index]===word))continue;
      words.forEach((_,index)=>covered.add(row+':'+(start+index)));
      matched=true;
    }
  });
  return matched;
}
function groundedClaims(suggestion:string,confirmed:Partial<Facts>){
  const output=snippets(suggestion),covered=new Set<string>();
  const facts=[confirmed.activities,confirmed.outcomes,confirmed.organization,confirmed.role]
    .flatMap(value=>snippets(value??''));
  if(!facts.every(words=>coversFact(output,covered,words)))return false;
  const beforeTools=new Set(covered);
  const tools=(confirmed.tools??'').split(/[,，、;；\n]+/u).map(factWords).filter(words=>words.length);
  if(!tools.every(words=>coversFact(output,covered,words)))return false;
  return output.every((words,row)=>{
    // Labels may introduce a separate tool statement. Keep them out of an
    // activity clause unless that use was included in the confirmed activity.
    const standaloneTool=words.some((_,column)=>covered.has(row+':'+column))&&
      !words.some((_,column)=>beforeTools.has(row+':'+column));
    return words.every((word,column)=>covered.has(row+':'+column)||connectives.has(word)||standaloneTool&&toolLabels.has(word));
  });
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
    valid:(!suggestion||sufficient&&groundedClaims(suggestion,confirmed)&&anchors.every(anchor=>includesFact(suggestion,anchor))&&[...numbers].every(number=>proposed.has(number)))&&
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
