import {uuid} from '../business/protocol.mjs';
import {translationField,translationSections,type TranslationFormat,type TranslationSection} from './translation-fields.ts';
import {factKeys,generationQuestions,numberFacts,type Facts} from './generation-evidence.ts';
export {factKeys,type Facts} from './generation-evidence.ts';
import {hasAssistantDirective,preservesInstitution,trustworthyTranslation,verifiesName} from './translation-safety.ts';

export const aiPath='/api/ai/suggest';
export const aiSections=['introduction','experience','projects'] as const;
export const translationPromptVersion=(format?:TranslationFormat)=>format?'translate-'+format+(format==='name'||format==='degree'?'-v3':'-v2'):'translate-v2';
export const aiModes=['refine','generate','translate'] as const;
export type AiSection=typeof aiSections[number];
export type AiMode=typeof aiModes[number];
export type AiAccessMode='closed'|'example'|'mock'|'owner';
export const sendsAiRequest=(mode:AiAccessMode)=>mode==='mock'||mode==='owner';
export type AiLanguage='zh'|'en';
export type AiTarget={siteId:string;section:TranslationSection;field:string;recordId:string|null;revision:number};
type SelectedText={mode:'refine'|'translate';text:string; format?:TranslationFormat; limit?:number};
type SelectedFacts={mode:'generate';facts:Facts};
export type AiInput=(SelectedText|SelectedFacts)&{section:TranslationSection;source:AiLanguage;target:AiLanguage};
export type AiCommand=AiInput&{requestId:string;binding:AiTarget|null;targetDigest?:string};
export const maxInputBytes=4200;
export const maxInputTokens=30_000;
export const maxOutputTokens=1500;
export const maxSuggestionLength=4000;
export const reservationTokens=maxInputTokens+maxOutputTokens;

export const aiFailures=['closed','invalid','denied','workspace-changed','stale','rate-limited','quota','concurrent','pending',
  'conflict','unavailable','provider-rate','provider-error','timeout','incomplete','output-invalid','unknown','result-unavailable'] as const;
export type AiFailure=typeof aiFailures[number];
export type AiSuggestion={suggestion:string;change_notes:string[];facts_to_confirm:string[]};
export type AiResult={state:'ready';data:AiSuggestion;promptVersion:string;model:string;usage:{input:number;output:number};synthetic:boolean}|
  {state:AiFailure};
export type AiReceipt={requestId:string;state:'pending'|'complete'|'failed'|'unknown'};

export const bytes=(value:string)=>new TextEncoder().encode(value).length;
function record(value:unknown,keys:readonly string[]):Record<string,unknown>|undefined {
  if(!value||Object.getPrototypeOf(value)!==Object.prototype)return;
  const row=value as Record<string,unknown>;
  if(Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key)))return row;
}
const oneOf=<T extends string>(input:unknown,values:readonly T[]):input is T=>typeof input==='string'&&values.some(value=>value===input);
const language=(input:unknown):input is AiLanguage=>input==='zh'||input==='en';
function plain(value:unknown,max:number):value is string {
  // eslint-disable-next-line no-control-regex -- Resume text may contain tabs and line breaks, but not control characters.
  return typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\uD800-\uDFFF]/u.test(value);
}
const credentialLike=/(?:\bBearer\s+[\w.-]{12,}|\bsk-(?:proj-)?[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:\b(?:api[_ -]?key|authorization|set-cookie|cookie|session[_ -]?token)\s*[:=]\s*[^\s]{8,})|\/share\/resume#[\w-]+|\/storage\/v1\/|\/private\/s35\/)/i;
const safeData=(value:unknown,max:number):value is string=>plain(value,max)&&!credentialLike.test(value);
export function parseAiTarget(value:unknown):AiTarget|null|undefined{
  if(value===null)return null;
  const row=record(value,['siteId','section','field','recordId','revision']);
  if(!row||!uuid(row.siteId)||!oneOf(row.section,translationSections)||typeof row.field!=='string')return;
  const field=translationField(row.section,row.field);
  if(!field||(field.record==='none'?row.recordId!==null:field.record==='introduction'?row.recordId!==null&&!uuid(row.recordId):!uuid(row.recordId))||
    typeof row.revision!=='number'||!Number.isSafeInteger(row.revision)||row.revision<0||row.revision>2147483647)return;
  return {siteId:row.siteId as string,section:row.section,field:row.field,recordId:row.recordId as string|null,revision:row.revision};
}
export function parseAiCommand(value:unknown):AiCommand|undefined{
  const kind=value&&typeof value==='object'&&'mode' in value?value.mode:null;
  const inline=value!==null&&typeof value==='object'&&Object.hasOwn(value,'targetDigest');
  const row=record(value,['requestId','binding','section','mode','source','target',kind==='generate'?'facts':'text',...(inline?['targetDigest']:[])]);
  if(!row||!uuid(row.requestId)||!oneOf(row.section,translationSections)||!oneOf(row.mode,aiModes)||!language(row.source)||!language(row.target)||
    (row.mode==='translate'?row.source===row.target:row.source!==row.target))return;
  const binding=parseAiTarget(row.binding);
  if(binding===undefined||binding&&binding.section!==row.section)return;
  if(inline&&(row.mode!=='translate'||!binding||typeof row.targetDigest!=='string'||!/^[a-f0-9]{64}$/.test(row.targetDigest)))return;
  const original=oneOf(row.section,aiSections)&&(!binding||binding.field==='description');
  if(!original&&!inline)return;
  const info={requestId:row.requestId as string,binding,section:row.section,source:row.source,target:row.target};
  if(row.mode==='generate'){
    const facts=record(row.facts,factKeys);
    if(!facts||!factKeys.every(key=>safeData(facts[key],1800))||!factKeys.some(key=>(facts[key] as string).trim()))return;
    const selected=Object.fromEntries(factKeys.map(key=>[key,facts[key]])) as Facts;
    if(bytes(JSON.stringify(selected))>maxInputBytes)return;
    return {...info,mode:row.mode,facts:selected};
  }
  const field=binding&&translationField(binding.section,binding.field);
  if(!safeData(row.text,field?.maxLength??maxSuggestionLength)||!row.text.trim()||bytes(row.text)>maxInputBytes||
    field?.format&&/[\r\n]/.test(row.text))return;
  return {...info,mode:row.mode,text:row.text,...(inline?{targetDigest:row.targetDigest as string}:{})};
}
export function selectedAiInput(command:AiCommand):AiInput{
  const {section,source,target}=command;
  const field=command.binding&&translationField(section,command.binding.field);
  return command.mode==='generate'?{section,source,target,mode:command.mode,facts:command.facts}:
    {section,source,target,mode:command.mode,text:command.text,...(field?.format?{format:field.format}:{}),
      ...(field&&field.maxLength!==500&&field.maxLength!==4000?{limit:field.maxLength}:{})};
}

export const suggestionSchema={
  type:'object',additionalProperties:false,required:['suggestion','change_notes','facts_to_confirm'],
  properties:{suggestion:{type:'string'},change_notes:{type:'array',items:{type:'string'}},facts_to_confirm:{type:'array',items:{type:'string'}}},
};
export function parseSuggestion(value:unknown,input:AiInput):AiSuggestion|undefined{
  const row=record(value,suggestionSchema.required);
  const text=(part:unknown,max:number):part is string=>safeData(part,max)&&!/<|javascript:|data:text\/html/i.test(part);
  const notes=(part:unknown):part is string[]=>Array.isArray(part)&&part.length<=8&&part.every(line=>text(line,360)&&line.trim());
  if(!row||!text(row.suggestion,maxSuggestionLength)||bytes(row.suggestion)>maxInputBytes||
    !notes(row.change_notes)||!notes(row.facts_to_confirm)||!row.suggestion.trim()&&(row.suggestion!==''||!row.facts_to_confirm.length)||
    input.mode!=='generate'&&input.format&&(row.suggestion.length>(input.limit??(input.format==='name'&&input.section==='awards'?4000:500))||/[\r\n]/.test(row.suggestion)))return;
  if([row.suggestion,...row.change_notes,...row.facts_to_confirm].some(hasAssistantDirective))return;
  if(input.mode==='translate'&&row.suggestion&&(
    !trustworthyTranslation(input.text,row.suggestion,input.target)||
    input.format==='name'&&!verifiesName(input.text,row.suggestion,row.facts_to_confirm)||
    input.format==='degree'&&!preservesInstitution(input.text,row.suggestion)))return;
  if(input.mode==='generate'){
    const questions=generationQuestions(input.target,input.facts,row.suggestion,row.facts_to_confirm);
    if(!questions)return;
    return {suggestion:row.suggestion,change_notes:row.change_notes,facts_to_confirm:questions};
  }
  const allowed=numberFacts(input.text);
  const proposed=numberFacts(row.suggestion);
  if([...proposed].some(number=>!allowed.has(number))||
    input.mode==='translate'&&row.suggestion!==''&&[...allowed].some(number=>!proposed.has(number)))return;
  return {suggestion:row.suggestion,change_notes:row.change_notes,facts_to_confirm:row.facts_to_confirm};
}
