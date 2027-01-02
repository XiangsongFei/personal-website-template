import {terms, type Dimension, type Criterion} from './model.ts';
import {scopeLines} from './clause-notes.ts';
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
    const suffix=hit.field==='roles'&&hit.code==='engineer'&&prev?.field==='roles'&&
      ['frontend','backend'].includes(prev.code)&&/^\s*$/u.test(text.slice(prev.end,hit.start));
    if(suffix)prev.end=hit.end;
    return !suffix;
  });
}
// Consume each cue once. In particular, "required" inside a waiver
// cannot bind a second skill or silently suppress a separate requirement.
const markers=[
 ['waived',/不(?:要求|需要|必|强制)|无须|无需|非必[须需]|\b(?:not (?:an? )?(?:required|needed|mandatory|essential)|no [^,;]{0,60}required)\b/iu],
 ['preferred',/优先|加分|\b(?:preferred|desirable|nice to have|a plus)\b/iu],
 ['optional',/可选|选修|\boptional\b/iu],
 ['required',/必须|必需|至少|要求|需掌握|\b(?:required|mandatory|must|minimum|at least)\b/iu],
] as const;
function strengths(text:string){
 const result=new Set<Strength>();
 for(const [kind,pattern] of markers){
   if(!pattern.test(text))continue;
   result.add(kind);
   text=text.replace(new RegExp(pattern.source,'giu'),' ');
 }
 return result;
}
function strength(text:string):Strength{
 const result=strengths(text);
 return result.size===1?[...result][0]:'unknown';
}
const conjunction=/\b(?:but|and|however|whereas)\b|但是|但|并且|以及|同时|且|与|和|及/iu;
const separator=new RegExp('[,，、]|'+conjunction.source,'iu');
// Recognize only a small, explicit grammar. A dictionary hit is never
// evidence that every requirement in the source sentence was recognized.
function residual(text:string,hits:Found[]){
 let value=text;
 for(const hit of [...hits].reverse())value=value.slice(0,hit.start)+' '+value.slice(hit.end);
 return value.replace(new RegExp(any.source,'giu'),' ').replace(/\b(?:a|an|is|are|of|in|the|and|or|either|one|both|skills?|must|mandatory|required|optional|preferred|not|needed|essential|plus|proficiency|with|ability|to|use|write|without supervision)\b/giu,' ')
   .replace(/不要求|无须|无需|不需要|非必需|工作地点|工作类型|岗位方向|必须|必需|需要|要求|技能|掌握|熟悉|熟练|使用|均为|优先|加分|可选|以及|且|与|和|及/gu,' ')
   .replace(/[\s、，,:：]/gu,'');
}
function plainYears(text:string){
 return /^(?:(?:at least|minimum(?: of)?|required|optional|preferred|no|至少|要求|必须|不要求|无需|可选|优先|加分)\s*[:：]?\s*)?\d{1,2}\s*\+?\s*(?:年(?:以上)?(?:相关)?经验|years?(?: of)?(?: relevant| work| professional)? experience)(?:\s*(?:is )?(?:required|optional|preferred|mandatory|not required|以上|优先|必需|可选|加分|不要求))?$/iu.test(text);
}
// One shared vocabulary for parsing and consuming alternatives.
const any=/或者|或|任选(?:其一|一项|一种)?|任一(?:项|种)?|至少一(?:项|种)|二选一|之一|\b(?:or|either|one of)\b/iu;
export function parseJob(text:string){
  if(!text.trim()||text.length>6000)throw Error('SIZE');
  const lines:Line[]=[],unparsed:string[]=[];
  // Preserve each pasted clause. Mixed logical scopes stay visible for manual review.
  for(const section of scopeLines(text)){
   if(section.hold){if(section.raw.trim())unparsed.push(section.raw.trim());continue;}
   for(const raw of section.raw.split(/[。！？；;!?]|\.(?=\s|$)/u)){
    const quote=raw.trim();
    if(!quote)continue;
    // Exceptions can govern an entire coordinated list. Never flatten
    // them into mandatory skills, even when a second cue follows.
    if(/\b(?:unless|if|except|excepting|depending|conditional|provided that|only when|only for|subject to)\b|除非|如若|如果|视情况|仅当|仅限|例外|以.+为准|并非|不(?:作|做|设|作为|列为|属于|算|是)(?:硬性|强制|必要|必需|必备)?要求/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    // Separate a self-contained qualification note before interpreting OR or
    // negation. Parentheses in logic trees cannot safely be flattened.
    if(/[()（）]/u.test(quote)){
      const note=quote.match(/^([^()（）]+?)\s*[(（]([^()（）]+)[)）]$/u);
      if(!note||!note[1].trim()||strength(note[2])==='unknown'||/(?:\band|\bor|且|或)\s*$/iu.test(note[1])){
        unparsed.push(quote);continue;
      }
      if(/^(?:not (?:required|mandatory|needed|essential)|required|mandatory|optional|preferred|不要求|无需|无须|必需|必须|可选|加分|优先)$/iu.test(note[2].trim())){
        const subject=parseJob(note[1]);
        if(subject.lines.length===1&&!subject.unparsed.length&&subject.lines[0].strength==='unknown'){
          lines.push({...subject.lines[0],quote,strength:strength(note[2])});
          if(lines.length>30)throw Error('LIMIT');
        }else unparsed.push(quote);
        continue;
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
    if(/(?:至少|任选|要求|必须|不少于|选择)\s*(?:[二两三四五六七八九十]|[2-9]|\d{2,})\s*(?:项|种|个)|\b(?:at least |any )?(?:two|three|four|five|[2-9]|\d{2,}) of\b/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    // Separate independently qualified fragments before resolving OR, even
    // when they carry the same modality. Keep bare lists under their one cue.
    const parts=quote.split(separator).map(v=>v.trim()).filter(Boolean);
    if(parts.length>1&&parts.filter(v=>strength(v)!=='unknown').length>1){
      for(const part of parts){
        const child=parseJob(part);
        lines.push(...child.lines);unparsed.push(...child.unparsed);
      }
      if(lines.length>30)throw Error('LIMIT');
      continue;
    }
    if(strengths(quote).size>1){unparsed.push(quote);continue;}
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
      // An explicit whole-list selection may use punctuation. Otherwise
      // every arm must have its own OR separator and a single known option.
      const list=/任选|任一|至少一项|二选一|之一|\bone of\b/iu.test(quote);
      if(conjunction.test(quote)||!list&&/[,，、]/u.test(quote)){
        unparsed.push(quote);continue;
      }
      const arms=quote.split(/\bor\b|或者|或/iu);
      if(durations.length||new Set(hits.map(h=>h.field)).size!==1||hits.length<2||
        arms.some(arm=>!find(arm).length||!list&&find(arm).length!==1)||arms.length===1&&!/[、,，]/u.test(quote)){
        unparsed.push(quote);continue;
      }
    }
    if(years&&!plainYears(quote)){
      unparsed.push(quote);continue;
    }
    const rest=years?'':residual(quote,hits);
    if(rest&&(any.test(quote)||offers.length||strength(quote)==='waived')){
      unparsed.push(quote);continue;
    }
    if(/(?:不是不|并非不|不得不|不能不|禁止|不得|must not|not optional|工作职责|日常|负责|responsibilit|duties)/iu.test(quote)||
       /(?:至少[两二2]项|任选[两二2]|at least (?:two|2) of)/iu.test(quote)){
      unparsed.push(quote);continue;
    }
    const count=lines.length;
    const kind=strength(quote);
    const keys=[...new Set(skills.map(h=>h.code))];
    if(keys.length>10||/\b(?:not|no|never|neither|nor)\b|不要求|无需/iu.test(quote)&&kind!=='waived'){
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
    if(rest||count===lines.length)unparsed.push(quote);
    if(lines.length>30)throw Error('LIMIT');
  }
  }
  return {lines,unparsed};
}
export function jobSpec(lines:Line[],lang:'en'|'zh'){
  return {source:'manual',conditions:lines.map(l=>manual(l.strength,l.field,l.values,lang))};
}

// Parsing preserves partial vocabulary for diagnostics. Only a fully
// understood clause may enter the authorized comparison or its AI preview.
export function comparisonInput(value:string){
 const parsed=parseJob(value);
 const uncertain=new Set(parsed.unparsed);
 return {...parsed,lines:parsed.lines.filter(row=>!uncertain.has(row.quote))};
}
