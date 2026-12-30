import {accountContext,withCredential} from '../business/identity.mjs';
import {deny} from '../business/protocol.mjs';
import {managedOrigin,managedTransport} from '../site/managed-product.ts';
import {privateR2ReceiptCommands} from '../site/private-r2-receipt-commands.ts';
import type {authorizeDraft} from '../site/introduction-server.ts';
import {uploadAdmissionRoutine,readUploadAdmissionCall,readUploadAdmissionReply} from './owner-upload-admission-contract.ts';
import {readOwnerUploadCapabilities} from './owner-upload-contract.ts';
import {createV41R2OwnerUpload} from './v41-r2-owner-upload.ts';

import {TARGET} from '../config.ts';
type Session=Awaited<ReturnType<typeof authorizeDraft>>;
const denied=()=>deny('BUSINESS_DENIED',403);
// The caller must pass authorizeDraft's original handle. No credential,
// owner or workspace is taken from the upload request's JSON or headers.
export async function bindV41R2Upload({auth,publishable,signingSecret,bucket,signal,profile}:{
 profile?:"png-v2";
 auth:Session; publishable:string; signingSecret:string;
 bucket:Pick<R2Bucket,'get'|'put'>; signal:AbortSignal;
}){
 if(auth.project!==TARGET||managedOrigin!=='https://'+TARGET+'.supabase.co'||
    auth.authIssuer!==managedOrigin+'/auth/v1'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable)||
    !/^[0-9a-f]{64}$/.test(signingSecret)||typeof bucket?.get!=='function'||typeof bucket?.put!=='function')
  return denied();
 const {uid,session_id:sid}=accountContext(auth.handle);
 if(uid!==auth.uid)return denied();
 const transport=managedTransport(publishable,signingSecret,{fileIngress:true,profile});
 const accessToken=withCredential(auth.handle,(value:string)=>value) as string;
 async function admission(input:unknown,requestSignal:AbortSignal){
  accountContext(auth.handle);
  const call=readUploadAdmissionCall(input,profile);
  const deadline=AbortSignal.any([signal,requestSignal,AbortSignal.timeout(5000)]);
  deadline.throwIfAborted();
  const response=await transport.fetch(managedOrigin+'/rpc/'+uploadAdmissionRoutine,{
   method:'POST',redirect:'manual',signal:deadline,
   headers:{authorization:'Bearer '+accessToken,'content-type':'application/json'},body:JSON.stringify(call),
  });
  if(response.status===403)return denied();
  if(response.status===409)return deny('ASSET_CONFLICT',409);
  if(!response.ok)return deny('NATIVE_STORAGE_UNPROVEN',503);
  return readUploadAdmissionReply(await response.json(),call,profile);
 }
 const status=(s:AbortSignal)=>admission({action:'status',args:{}},s).then(readOwnerUploadCapabilities);
 const {siteId}=await status(signal);
 const actor=Object.freeze({uid,sid,siteId});
 const receipts=privateR2ReceiptCommands(publishable,signingSecret,{accessToken,...actor},profile);
 const adapter=createV41R2OwnerUpload({
  bucket,profile,
  async authority(request){
   if(request.headers.get('authorization')!=='Bearer '+accessToken)return denied();
   accountContext(auth.handle);
   return actor;
  },
  async confirmCurrent(candidate,requestSignal){
   if(candidate!==actor)return false;
   const row=await status(requestSignal);
   return row.siteId===siteId&&row.png&&row.pdf;
  },
  async callAdmission(candidate,routine,input,requestSignal){
   if(candidate!==actor||routine!==uploadAdmissionRoutine)return denied();
   return admission(input,requestSignal);
  },
  ...receipts,
 });
 return {
  fetch:(input:string,init:RequestInit)=>adapter.upload(new Request(input,init)),
  async reconcile(requestId:string,requestSignal:AbortSignal){
   const result=await admission({action:'reconcile',args:{requestId}},requestSignal);
   if(!('claim' in result)){
    if('receipt' in result)return result.receipt;
    return deny('RESULT_UNKNOWN',503);
   }
   return adapter.reconcileExisting(actor,result.claim,requestSignal);
  },
 };
}
