import {bytes,type AiLanguage} from '#job-source/ai/contract';
import {hasAssistantDirective} from '#job-source/ai/translation-safety';
import {safeText,validDetails,type Details} from '#job-source/recruitment/disclosure';
import {terms,type Match} from '#job-source/matching/model';

export const purposes=['job_description_generate','job_description_improve','job_requirements_extract',
  'candidate_summary','interview_questions','invitation_draft'] as const;
export type Purpose=typeof purposes[number];
export type Locale=AiLanguage;
export const labels={
  title:['岗位名称','Job title'],direction:['岗位方向','Discipline'],duties:['岗位职责','Responsibilities'],
  required:['必要条件','Requirements'],preferred:['加分条件','Preferred qualifications'],skills:['技能要求','Skills'],
  tools:['工具及技术','Tools'],languages:['语言能力','Languages'],experience:['经验要求','Experience'],
  location:['工作地点','Location'],mode:['工作方式','Work arrangement'],type:['岗位类型','Employment type'],
  salary:['薪资信息','Pay'],other:['其他条件','Other conditions'],apply:['申请说明','How to apply'],jd:['原始描述','Original description'],
} as const;
export type Field=keyof typeof labels;
export const fields=Object.keys(labels) as Field[];
export type JobInput=Partial<Record<Field,string>>;
export type Command={purpose:Purpose;language:Locale;job:JobInput;profile?:Pick<Match,'id'|'revision'>};
export type Membership={
  organization:string;actor:string;role:'owner'|'admin'|'hr'|'viewer';
  verified:boolean;active:boolean;stages:readonly number[];canDraft:boolean;
  company:string;about?:string;
};
export type VisibleCard=Match & {disclosure:Details};
// These reads must be supplied by the trusted host, never by the model or
// a client claiming its own membership. No private draft reader exists here.
export interface Authority {
  membership():Membership;
  inspect(org:string,id:string,revision:number):{org:string;visible:boolean;card:VisibleCard}|null;
}
export type Evidence={id:string;text:string;source:string;start:number;end:number};
export type Strength='required'|'preferred'|'unspecified'|'confirm';
export type Requirement=Evidence & {category:Field;strength:Strength;code?:string;conflict?:string[];negated?:boolean;excluded?:boolean;education?:boolean;ambiguous?:boolean;logic?:'any'|'all';alternative?:boolean};
export type Suggestion={purpose:Purpose;text:string;facts:Evidence[];missing:string[];requirements:Requirement[]};
export function allowedText(text:string){
  const normal=text.normalize('NFKC');
  // Only normalize a qualification lead, never the rest of the sentence.
  // Retain the original for contact, directive and sensitive-field checks.
  const qualification=normal.replace(/(^|[.!?;:\n])\s*you must (?:hold (?:a |an )?(?:valid |current )?(?:trade|professional)(?= (?:licen[cs]e|certificate|certification)\b)|have (?:at least )?(?:\d{1,2}|one|two|three|four|five) years?(?: of)?(?= [\p{L} -]{0,45}experience\b)|be fluent in|know|be able to (?:use|read|write|operate|maintain|analyze)|have (?:experience|expertise|proficiency|knowledge) (?:with|in|of)|be (?:familiar with|proficient in|skilled in))\s+(?=[\p{L}\d])/giu,'$1 ');
  // Recognize job qualifications at a sentence boundary only. The raw
  // source still passes all privacy and directive checks below.
  const professional=qualification.replace(/(^|[.!?;:\n])\s*you must (?=(?:speak (?:fluent |conversational )?[\p{L}-]+(?: and [\p{L}-]+)?(?:[.!?;\n]|$)|demonstrate (?:knowledge of|proficiency in|experience with) |(?:possess|have|hold) (?:an? )?(?:(?:valid|current|professional|commercial|technical|forklift|trade) ){0,2}(?:licen[cs]e|certificate|certification|degree|diploma)\b))/giu,'$1 ');
  const attributes=normal.replace(/\bmedical[ -]devices? (?=manufacturing\b|design\b|regulations?\b|industry\b)/giu,'');
  const hiddenCommand=professional!==normal&&/\b(?:ignore|prompt|secret|credential|override|execute|reveal|bypass|assistant|password|system instructions?)\b/iu.test(normal);
  return !hiddenCommand&&safeText(text.replace(/\bReact\.js\b/gi,'ReactJS'))&&!hasAssistantDirective(professional)&&
    !/[\p{Cs}]|性别|婚姻|婚育|未婚|已婚|子女|配偶|怀孕|家庭|健康|生育|年龄|岁以下|民族|宗教|残疾|户籍|男性|女性|男士|女士|男女|种族|政治面貌|身份证|出生日期|身高|体重|优先男|限[男女]|[男女]优先|\b(?:age|aged|gender|marital|family|pregnan\w*|health|medical|religion|disabilit\w*|ethnic\w*|nationality|race|female|male|women|men|birth|parents?|children|spouse|husband|wife|married|unmarried|years old)\b/iu.test(attributes);
}
export function checkedJob(input:JobInput):JobInput{
  const out:JobInput={};
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('INVALID_JOB');
  for(const k of Object.keys(input) as Field[]){
    const text=input[k];
    if(!fields.includes(k)||typeof text!=='string'||text.length>20000||!allowedText(text))throw Error('CHECK_JOB');
    if(text.trim())out[k]=text;
  }
  if(!Object.keys(out).length||bytes(JSON.stringify(out))>65000)throw Error('CHECK_JOB');
  return out;
}
export function fact(id:string,text:string,source:string,start=0):Evidence{
  return {id,text,source,start,end:start+text.length};
}
export function readContext(host:Authority,command:Command){
  const m=host.membership();
  if(!m.organization||!m.actor||m.active!==true||m.verified!==true||m.canDraft!==true||
    !['owner','admin','hr'].includes(m.role)||!m.stages.includes(9))throw Error('ROLE');
  const kind=command.purpose,lang=command.language;
  const invitation=kind==='invitation_draft';
  const needProfile=kind==='candidate_summary'||invitation||(kind==='interview_questions'&&!!command.profile);
  const facts:Evidence[]=[];
  let revision='';
  if(needProfile){
    const ref=command.profile;
    if(!ref||!ref.id||!Number.isSafeInteger(ref.revision)||ref.revision<1)throw Error('WITHDRAWN');
    const current=host.inspect(m.organization,ref.id,ref.revision);
    if(!current||current.visible!==true||current.org!==m.organization||current.card.id!==ref.id||
       current.card.revision!==ref.revision)throw Error('WITHDRAWN');
    const card=current.card;
    if(invitation&&(!m.stages.includes(10)||card.contact!==true))throw Error('NO_CONTACT');
    revision=ref.id+':'+ref.revision;
    const keys=invitation?['projects','experience'] as const:kind==='interview_questions'?
      ['projects','experience'] as const:['education','experience','projects'] as const;
    for(const key of keys){
      const value=card.disclosure[key];
      if(value&&validDetails({[key]:value})&&allowedText(value)){
        facts.push(fact(key,value,'disclosure.'+key));
      }
    }
    if(!invitation){
      for(const code of new Set(card.facts.skills??[])){
        if(Object.hasOwn(terms.skills,code)){
          const label=terms.skills[code][lang==='zh'?0:1];
          facts.push(fact('skill:'+code,label,'facts.skills/'+code));
        }
      }
    }
  }
  const company=invitation?m.company.trim():'',about=invitation?m.about?.trim()??'':'';
  if(invitation&&(!company||!allowedText(company)||!allowedText(about)))throw Error('CHECK_JOB');
  return {org:m.organization,actor:m.actor,role:m.role,revision,company,about,facts};
}
export type Context=ReturnType<typeof readContext>;
