import {textDraftArgs} from '../business/introduction-repository.mjs';
import {resumeTextSnapshot} from '../business/resume-text-service.ts';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {introductionSnapshot} from '../business/introduction-service.mjs';
import {isTextSection,textCommand,InvalidResumeText} from '../editor/resume-text.ts';

export const ownerDraftTextOrigin='https://owner-draft-text.internal.example-cv.com';
const small=4096,large=512*1024,readLimit=200_000;
type Call={target?:string;section_key?:unknown};
type Policy={routine:string;requestLimit:number;responseLimit:number;readCall(value:unknown):Call;
  readReply(value:unknown,call:Call):unknown};
const revision=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const invalid=()=>deny('INVALID_INPUT',400);
const output=(value:unknown)=>value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype?
  value:deny('RESULT_UNKNOWN',503);

function introArgs(value:unknown,receipt:boolean){
  const row=exact(value,receipt?['target','input','canonical_request','operation']:['target','input','canonical_request']);
  if(!uuid(row.target)||receipt&&row.operation!=='save_text_draft')return invalid();
  const checked=textDraftArgs(row.target,row.input);
  if(checked.canonical_request!==row.canonical_request)return invalid();
  return {target:row.target};
}

function validateReceipt(value:unknown,section:boolean){
  const row=exact(value,section?['target','section_key','operation_id','request_digest','basis']:
    ['target','operation_id','request_digest','basis']);
  if(!uuid(row.target)||!uuid(row.operation_id)||typeof row.request_digest!=='string'||
    !/^[a-f0-9]{64}$/.test(row.request_digest)||!revision(row.basis)||section&&!isTextSection(row.section_key))return invalid();
  return {target:row.target,section_key:row.section_key};
}

export const ownerTextPolicies:readonly Policy[]=[
  {routine:'get_my_site',requestLimit:small,responseLimit:small,
    readCall(value){exact(value,[]);return {};},readReply:output},
  {routine:'read_introduction',requestLimit:small,responseLimit:131072,
    readCall(value){const {target}=exact(value,['target']);return uuid(target)?{target}:invalid();},
    readReply(value,call){if(!call.target)return deny('RESULT_UNKNOWN',503);introductionSnapshot(value,call.target);return value;}},
  {routine:'save_text_draft',requestLimit:large,responseLimit:65_536,readCall:value=>introArgs(value,false),readReply:output},
  {routine:'read_text_publication_operation',requestLimit:large,responseLimit:65_536,
    readCall:value=>introArgs(value,true),readReply:output},
  {routine:'read_resume_text',requestLimit:small,responseLimit:readLimit,readCall(value){
    const {target,section_key}=exact(value,['target','section_key']);
    return uuid(target)&&isTextSection(section_key)?{target,section_key}:invalid();
  },readReply(value,call){
    if(!call.target||!isTextSection(call.section_key))return deny('RESULT_UNKNOWN',503);
    resumeTextSnapshot(value,call.target,call.section_key);
    return value;
  }},
  {routine:'save_resume_text',requestLimit:large,responseLimit:readLimit,readCall(value){
    const {input,canonical}=exact(value,['input','canonical']);
    try{
      const checked=textCommand(input);
      if(JSON.stringify(checked)!==canonical)return invalid();
      return {target:checked.siteId,section_key:checked.section};
    }catch(error){
      if(error instanceof InvalidResumeText||error instanceof BusinessError&&error.status===400)return invalid();
      throw error;
    }
  },readReply:output},
  {routine:'read_resume_text_operation',requestLimit:small,responseLimit:readLimit,
    readCall:value=>validateReceipt(value,true),readReply:output},
  {routine:'read_introduction_receipt',requestLimit:small,responseLimit:readLimit,
    readCall:value=>validateReceipt(value,false),readReply:output},
];
