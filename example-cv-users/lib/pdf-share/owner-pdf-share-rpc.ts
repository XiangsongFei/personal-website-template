import {deny,exact} from '../business/protocol.mjs';
import {assetId} from '../assets/contract.ts';
import {shareCatalog,shareCommand,shareDigestPattern,shareFingerprint,shareReceipt,type ShareCommand,type ShareLookup}
  from './contract.ts';

export const ordinaryShareOwnerOrigin='https://owner-pdf-share.internal.example-cv.com';
export const ordinaryShareRoutine='owner_pdf_share';
export const ordinaryShareReplyLimit=256*1024;
const invalid=()=>deny('INVALID_INPUT',400);

export async function ownerShareCall(command:ShareCommand|undefined,lookup:ShareLookup|undefined){
  if(command)return {view_key:'submit',command_raw:JSON.stringify(command),fingerprint_arg:await shareFingerprint(command)};
  if(lookup)return {view_key:lookup.settle?'settle':'receipt',command_raw:JSON.stringify({key:lookup.key}),fingerprint_arg:lookup.fingerprint};
  return {view_key:'list',command_raw:null,fingerprint_arg:null};
}

export function readOwnerShareCall(value:unknown){
  const {view_key:view,command_raw:raw,fingerprint_arg:fingerprint}=exact(value,['view_key','command_raw','fingerprint_arg']);
  if(view==='list'&&raw===null&&fingerprint===null)return {view};
  if((view!=='submit'&&view!=='receipt'&&view!=='settle')||
     typeof raw!=='string'||new TextEncoder().encode(raw).length>2048||
     typeof fingerprint!=='string'||!shareDigestPattern.test(fingerprint))return invalid();
  let command:unknown;
  try{command=JSON.parse(raw);}catch{return invalid();}
  if(view==='submit'){
    const chosen=shareCommand(command);
    if(!chosen||JSON.stringify(chosen)!==raw)return invalid();
    return {view,key:chosen.key};
  }
  const row=exact(command,['key']);
  if(!assetId(row.key)||JSON.stringify(row)!==raw)return invalid();
  return {view,key:row.key};
}

export function readOwnerShareReply(value:unknown,call:ReturnType<typeof readOwnerShareCall>){
  const parsed=call.view==='list'?shareCatalog(value):call.key?shareReceipt(value,call.key):undefined;
  if(!parsed)return deny('RESULT_UNKNOWN',503);
  return parsed;
}
