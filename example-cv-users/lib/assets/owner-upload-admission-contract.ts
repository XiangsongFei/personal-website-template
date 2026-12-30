import {deny,exact} from '../business/protocol.mjs';
import {assetId,assetKind,assetLimit,assetSha256,filename,parseReceipt} from './contract.ts';
import {readOwnerUploadCapabilities} from './owner-upload-contract.ts';

export const uploadAdmissionOrigin='https://owner-file-admission.internal.example-cv.com';
export const uploadAdmissionRoutine='owner_upload_admission';

export function readUploadAdmissionCall(value:unknown,profile?:"png-v2"){
  const {action,args}=exact(value,['action','args']);
  if(action==='status')return {action,args:exact(args,[])};
  if(action==='receipt'||action==='reconcile'){
    const input=exact(args,['requestId']);
    if(assetId(input.requestId))return {action,args:input};
  }
  if(action==='prepare'){
    const input=exact(args,['requestId','kind','name','size','digest','fingerprint']);
    if(assetId(input.requestId)&&assetKind(input.kind)&&typeof input.name==='string'&&filename(input.name)===input.name&&
       assetSha256(input.digest)&&assetSha256(input.fingerprint)&&Number.isSafeInteger(input.size)&&
       input.size>0&&input.size<=assetLimit(input.kind,profile))return {action,args:input};
  }
  return deny('INVALID_INPUT',400);
}

export function readUploadAdmissionReply(value:unknown,{action,args}:ReturnType<typeof readUploadAdmissionCall>,profile?:"png-v2"){
  if(action==='status')return readOwnerUploadCapabilities(value);
  if(action==='receipt'){
    const row=parseReceipt(value,args.requestId);
    if(row)return row;
    return deny('RESULT_UNKNOWN',503);
  }
  if(value&&typeof value==='object'&&Object.hasOwn(value,'receipt')){
    const {receipt}=exact(value,['receipt']);
    const row=parseReceipt(receipt,args.requestId);
    if(action==='reconcile'){
      if(row&&row.revision===undefined&&(
        row.state==='unknown'&&row.assetId===undefined&&Object.keys(receipt).length===2||
        (row.state==='pending'||row.state==='ready')&&row.assetId&&Object.keys(receipt).length===3
      ))return {receipt:row};
    }else if(row&&row.state!=='unknown'&&row.assetId)return {receipt:row};
    return deny('RESULT_UNKNOWN',503);
  }
  const {claim}=exact(value,['claim']);
  const row=exact(claim,['id','requestId','siteId','objectVersion','kind','size','sha256']);
  if(!assetId(row.id)||!assetId(row.siteId)||!assetId(row.objectVersion)||row.requestId!==args.requestId||
    !assetKind(row.kind)||!assetSha256(row.sha256)||!Number.isSafeInteger(row.size)||row.size<1||
    row.size>assetLimit(row.kind,profile)||
    (action!=='reconcile'&&(row.kind!==args.kind||row.size!==args.size||row.sha256!==args.digest)))return deny('RESULT_UNKNOWN',503);
  return {claim:row};
}
