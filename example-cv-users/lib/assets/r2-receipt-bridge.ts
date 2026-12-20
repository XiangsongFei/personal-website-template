import {assetId,parseReceipt} from './contract.ts';
import {deny} from '../business/protocol.mjs';
import {putAndVerifyR2} from './r2-fixed-transport.ts';

type Actor={uid:string,sid:string,siteId:string};
type StorageScope=Parameters<typeof putAndVerifyR2>[1];
type Claim=Omit<StorageScope,'assetId'>&{id:string,requestId:string};
type Verification={nativeVersion:string,size:number,sha256:string};
type Command=StorageScope&{uid:string,sid:string,requestId:string,nativeVersion?:string};
type BridgeOptions={
 bucket:Pick<R2Bucket,'get'|'put'>;
 confirmCurrent:(actor:Actor,signal:AbortSignal)=>Promise<boolean>;
 reserve:(value:Command,signal:AbortSignal)=>Promise<unknown>;
 seal:(value:Command,signal:AbortSignal)=>Promise<unknown>;
};
const closed=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
// Internal server composition only. Never accept an R2 proof or actor from
// browser input; the unchanged admission route supplies the frozen claim.
export function createR2ReceiptBridge({bucket,confirmCurrent,reserve,seal}:BridgeOptions){
 const pending=new WeakMap<object,{actor:Actor,claim:Claim,command:Command,observed:Verification}>();
 function scope(actor:Actor,claim:Claim){
  if(actor.siteId!==claim.siteId||![actor.uid,actor.sid,actor.siteId,claim.id,claim.requestId,claim.objectVersion].every(assetId))return closed();
  const {id:assetId_,requestId,siteId,objectVersion,kind,size,sha256}=claim;
  return Object.freeze({uid:actor.uid,sid:actor.sid,requestId,siteId,objectVersion,kind,size,sha256,assetId:assetId_});
 }
 return {
  transport:{async writeAndVerify(actor:Actor,claim:Claim,input:{bytes:Uint8Array},signal:AbortSignal){
   const command=scope(actor,claim);
   signal.throwIfAborted();
   if(await confirmCurrent(actor,signal)!==true)return deny('BUSINESS_DENIED',403);
   const lease=parseReceipt(await reserve(command,signal),command.requestId);
   if(lease?.state!=='pending'||lease.assetId!==command.assetId)return closed();
   const observed=await putAndVerifyR2(bucket,command,input.bytes,signal);
   const handle=Object.freeze({});
   pending.set(handle,{actor,claim,command,observed});
   return handle;
  }},
  async sealReady(actor:Actor,claim:Claim,handle:object,signal:AbortSignal){
   const evidence=pending.get(handle);
   if(!evidence||evidence.actor!==actor||evidence.claim!==claim)return closed();
   pending.delete(handle);
   signal.throwIfAborted();
   if(await confirmCurrent(actor,signal)!==true)return deny('BUSINESS_DENIED',403);
   if(evidence.observed.size!==evidence.command.size||evidence.observed.sha256!==evidence.command.sha256)return closed();
   const value=await seal({...evidence.command,nativeVersion:evidence.observed.nativeVersion},signal);
   const receipt=parseReceipt(value,evidence.command.requestId);
   if(receipt?.state!=='ready'||receipt.assetId!==evidence.command.assetId)return closed();
   return receipt;
  },
 };
}
