import {assetId,assetKind,assetLimit,assetSha256,parseReceipt} from './contract.ts';
import {exact} from '../business/protocol.mjs';
export const r2ReceiptRoutine='owner_internal_r2_receipt';
export function readR2ReceiptCall(input:unknown,profile?:"png-v2"){
  const keys=['action','uid','sid','siteId','requestId','assetId','objectVersion','kind','size','sha256'];
  const action=(input as {action?:unknown}|null)?.action;
  if(action!=='reserve'&&action!=='seal')throw Error('INVALID_R2_ACTION');
  const row=exact(input,action==='seal'?[...keys,'nativeVersion']:keys);
  if(![row.uid,row.sid,row.siteId,row.requestId,row.assetId,row.objectVersion].every(assetId)
    || !assetKind(row.kind)||typeof row.size!=='number'||!Number.isSafeInteger(row.size)
    || row.size<1||row.size>assetLimit(row.kind,profile)||!assetSha256(row.sha256)
    || (action==='seal'&&!assetId(row.nativeVersion)))throw Error('INVALID_R2_RECEIPT_CALL');
  return row;
}
export function readR2ReceiptReply(input:unknown,args:ReturnType<typeof readR2ReceiptCall>){
  const receipt=parseReceipt(exact(input,["requestId","assetId","state"]),args.requestId);
  if(!receipt||receipt.assetId!==args.assetId||receipt.state!==(args.action==='seal'?'ready':'pending'))
    throw Error('INVALID_R2_RECEIPT_REPLY');
  return receipt;
}
