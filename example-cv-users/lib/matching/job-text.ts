import {terms, type Dimension, type Criterion} from './model.ts';
import {manual} from './self-compare.mjs';

export type Strength='required'|'preferred'|'optional'|'waived'|'offered'|'unknown';
type Found={field:Dimension;code:string;start:number;end:number};
export type Line={field:Criterion;values:(number|string)[];strength:Strength;quote:string};
const dictionary=Object.entries(terms).flatMap(([field,values])=>Object.entries(values).flatMap(([code,labels])=>
  labels.map(label=>({field:field as Dimension,code,label:label.toLowerCase()})))).sort((a,b)=>b.label.length-a.label.length);
function find(text:string){
  const lower=text.toLowerCase(),out:Found[]=[];
  for(let i=0;i<lower.length;i++){
    const hit=dictionary.find(({label})=>lower.startsWith(label,i)&&
      !(/[a-z]/.test(label[0])&&/[a-z0-9]/.test(lower[i-1]??''))&&
      !(/[a-z+]/.test(label.at(-1)!)&&/[a-z0-9+]/.test(lower[i+label.length]??'')));
    if(hit){
      out.push({field:hit.field,code:hit.code,start:i,end:i+hit.label.length});
      i+=hit.label.length-1;
    }
  }
  // Prefer the existing specific title over its generic head noun.
  return out.filter((hit,i)=>{
    const prev=out[i-1];
    return !(hit.field==='roles'&&hit.code==='engineer'&&prev?.field==='roles'&&
      ['frontend','backend'].includes(prev.code)&&/^\s*$/u.test(text.slice(prev.end,hit.start)));
  });
}
function strength(text:string):Strength{
  if(/不是不|并非不|不得不|不能不|not\s+(?:unnecessary|optional)|must not|禁止|不得|排除/iu.test(text))return 'unknown';
  if(/不(?:要求|需要|必|强制)|无须|无需|非必[须需]|\b(?:not (?:a )?(?:required|needed|mandatory)|no [^,;]{0,60}required)\b/iu.test(text))return 'waived';
  if(/优先|加分|\b(?:preferred|desirable|nice to have|a plus)\b/iu.test(text))return 'preferred';
  if(/可选|选修|\boptional\b/iu.test(text))return 'optional';
  if(/必须|必需|至少|要求|需掌握|\b(?:required|mandatory|must|at least)\b/iu.test(text))return 'required';
  return 'unknown';
}
const any=/或|任选|至少一项|\b(?:or|either|one of)\b/iu;
export function parseJob(text:string){
  if(!text.trim()||text.length>6000)throw Error('SIZE');
  const lines:Line[]=[],unparsed:string[]=[];
  // Preserve each pasted clause. Mixed logical scopes stay visible for manual review.
  for(const raw of text.split(/[\n。！？；;!?]|\.(?=\s|$)/u)){
    const quote=raw.trim();
    if(!quote)continue;
    // Separate a self-contained qualification note before interpreting OR or
    // negation. Parentheses in logic trees cannot safely be flattened.
    if(/[()（）]/u.test(quote)){
      const note=quote.match(/^([^()（）]+?)\s*[(（]([^()（）]+)[)）]$/u);
      if(!note||!note[1].trim()||strength(note[2])==='unknown'||/(?:\band|\bor|且|或)\s*$/iu.test(note[1])){
        unparsed.push(quote);continue;
      }
      for(const part of note.slice(1)){
        const child=parseJob(part);
        lines.push(...child.lines);unparsed.push(...child.unparsed);
      }
      if(lines.length>30)throw Error('LIMIT');
      continue;
    }
    if(/\bwithout\b/iu.test(quote)&&!/\bwithout (?:direct |constant |close )?(?:supervision|assistance|help|guidance)\b/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    // Separate independently qualified fragments before resolving OR, even
    // when they carry the same modality. Keep bare lists under their one cue.
    const parts=quote.split(/[,，]|\b(?:but|and)\b|但是|但|并且/iu);
    if(parts.length>1&&parts.every(v=>v.trim())&&parts.filter(v=>strength(v)!=='unknown').length>1){
      for(const part of parts){
        const child=parseJob(part);
        lines.push(...child.lines);unparsed.push(...child.unparsed);
      }
      if(lines.length>30)throw Error('LIMIT');
      continue;
    }
    const hits=find(quote);
    // The offered-value contract has no exclusion operator. Preserve
    // negative statements and unconnected labels for review instead.
    const offers=hits.filter(h=>h.field!=='skills');
    if(offers.length&&(/不|非|禁止|无|拒绝|排除|免|除外|仅限于其他|\b(?:no|not|non|never|except|excluding|excluded|without)\b/iu.test(quote)||
       !any.test(quote)&&new Set(offers.map(o=>o.field)).size!==offers.length)){
      unparsed.push(quote);continue;
    }
    const skills=hits.filter(h=>h.field==='skills');
    const years=quote.match(/(?<!\d)(\d{1,2})\s*\+?\s*(?:年(?:以上)?(?:相关)?经验|years?(?: of)?(?: relevant| work| professional)? experience)/iu);
    const durations=quote.match(/(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|[一二两三四五六七八九十]+)\s*\+?\s*(?:年|个月|years?\b|yrs?\b|months?\b)/giu)??[];
    // Overall experience cannot establish years using a specific skill.
    // Never project a partial match when the remaining clause changes scope.
    if(durations.length&&(!years||durations.length!==1||Number(years[1])>30||skills.length)){
      unparsed.push(quote);continue;
    }
    if(any.test(quote)){
      const arms=quote.split(/\bor\b|或者|或/iu);
      if(durations.length||new Set(hits.map(h=>h.field)).size!==1||hits.length<2||
        arms.some(arm=>!find(arm).length)||/\b(?:either|one of)\b|任选|至少一项/iu.test(quote)&&arms.length===1){
        unparsed.push(quote);continue;
      }
    }
    // The comparison contract represents integer lower bounds only.
    if(years&&/(?:\d\s*(?:[.\-‐‑–—~～至到]|to)\s*\d|\b(?:up to|at most|less than|under|maximum|between|exactly|no more than)\b|不超过|最多|至多|以下|以内|少于|[<≤])/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    if(/(?:不是不|并非不|不得不|不能不|禁止|不得|must not|not optional|工作职责|日常|负责|responsibilit|duties)/iu.test(quote)||
       (any.test(quote)&&/(?:以及|并且|同时|\band\b|至少[二两2]|[()（）])/iu.test(quote))||
       /(?:至少[两二2]项|任选[两二2]|at least (?:two|2) of)/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    const count=lines.length;
    const kind=strength(quote);
    const keys=[...new Set(skills.map(h=>h.code))];
    if(keys.length>10||/\b(?:not|no)\b|不要求|无需/iu.test(quote)&&kind!=='waived'){
      unparsed.push(quote);continue;
    }
    for(const values of any.test(quote)&&keys.length?[keys]:keys.map(v=>[v])){
      lines.push({field:'skills',values,strength:kind,quote});
    }
    if(years&&Number(years[1])<=30)lines.push({field:'years',values:[Number(years[1])],strength:kind,quote});
    for(const field of ['roles','cities','type'] as const){
      const values=[...new Set(hits.filter(h=>h.field===field).map(h=>h.code))];
      if(values.length&&kind!=='waived')lines.push({field,values,strength:'offered',quote});
    }
    if(count===lines.length)unparsed.push(quote);
    if(lines.length>30)throw Error('LIMIT');
  }
  return {lines,unparsed};
}
export function jobSpec(lines:Line[],lang:'en'|'zh'){
  return {source:'manual',conditions:lines.map(l=>manual(l.strength,l.field,l.values,lang))};
}
