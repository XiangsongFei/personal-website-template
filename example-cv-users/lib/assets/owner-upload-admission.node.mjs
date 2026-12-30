import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {deny} from '../business/protocol.mjs';
import {assetId,parseReceipt} from './contract.ts';
import {createOwnerUploadAdapter,createV41OwnerUploadAdapter} from './adapter.node.mjs';
import {readUploadAdmissionCall,readUploadAdmissionReply,uploadAdmissionOrigin,uploadAdmissionRoutine}
  from './owner-upload-admission-contract.ts';

export const {handle:handleOwnerUploadAdmissionRpc,start:startOwnerUploadAdmissionService}=createOwnerRpc({
  origin:uploadAdmissionOrigin,routine:uploadAdmissionRoutine,requestLimit:3072,responseLimit:2048,
  readCall:readUploadAdmissionCall,readReply:readUploadAdmissionReply,
});

export function createOrdinaryNativeUpload({authority,callAdmission,transport,sealReady,recoverUpload,observeWrite}){
  return compose(createOwnerUploadAdapter,{authority,callAdmission,transport,sealReady,recoverUpload,observeWrite});
}
export function createV41NativeUpload({authority,callAdmission,transport,sealReady,profile}){
  return compose(createV41OwnerUploadAdapter,{authority,callAdmission,transport,sealReady,profile});
}
function compose(createAdapter,{authority,callAdmission,transport,sealReady,recoverUpload,observeWrite,profile}){
  if(typeof callAdmission!=='function'||typeof sealReady!=='function')return deny('NATIVE_STORAGE_UNPROVEN',503);
  async function admitted(actor,action,args,signal){
    const call=readUploadAdmissionCall({action,args},profile);
    return readUploadAdmissionReply(await callAdmission(actor,uploadAdmissionRoutine,call,signal),call,profile);
  }
  async function recover(actor,receipt,signal){
    if(receipt?.state!=='pending'||!recoverUpload)return receipt;
    const result=parseReceipt(await recoverUpload(actor,receipt.requestId,signal),receipt.requestId);
    if(!result||result.assetId!==receipt.assetId)return deny('NATIVE_STORAGE_UNPROVEN',503);
    return result;
  }
  return createAdapter({
    authority,transport,observeWrite,profile,
    async uploadCapabilities(actor,signal){
      return admitted(actor,'status',{},signal);
    },
    repository:{
      async admitUpload(actor,intent,signal){
        const result=await admitted(actor,'prepare',intent,signal);
        if(result.claim&&result.claim.siteId!==actor.siteId)return deny('BUSINESS_DENIED',403);
        return result.claim?result:{receipt:await recover(actor,result.receipt,signal)};
      },
      async lookupUpload(actor,requestId,signal){
        return recover(actor,await admitted(actor,'receipt',{requestId},signal),signal);
      },
      async sealReady(actor,asset,proof,signal){
        const result=parseReceipt(await sealReady(actor,asset,proof,signal),asset.requestId);
        if(!result||result.state!=='ready'||!assetId(asset.id)||result.assetId!==asset.id)
          return deny('NATIVE_STORAGE_UNPROVEN',503);
        return result;
      },
    },
  });
}
