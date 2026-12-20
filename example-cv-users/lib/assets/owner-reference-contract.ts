import {deny,exact} from '../business/protocol.mjs';
import {assetId,parseReceipt,referenceCommand} from './contract.ts';

import {fileRevision,readFileSlotSnapshot} from './owner-file-history.ts';

export const ownerReferenceOrigin='https://owner-file-reference.internal.example-cv.com';
export const ownerReferenceRoutine='owner_file_reference';
export type OwnerReferenceCall={action:'status';args:Record<string,never>}|
  {action:'reference';args:NonNullable<ReturnType<typeof referenceCommand>>}|
  {action:'receipt';args:{requestId:string}}|{action:'history';args:{revision:number}};

export function readOwnerReferenceCall(value:unknown):OwnerReferenceCall{
  const {action,args}=exact(value,['action','args']);
  if(action==='status')return {action,args:exact(args,[])};
  if(action==='reference'){
    const command=referenceCommand(args);
    if(command)return {action,args:command};
  }
  if(action==='history'){
    const {revision}=exact(args,['revision']);
    if(fileRevision(revision))return {action,args:{revision}};
  }
  if(action==='receipt'){
    const {requestId}=exact(args,['requestId']);
    if(assetId(requestId))return {action,args:{requestId}};
  }
  return deny('INVALID_INPUT',400);
}

export function readOwnerReferenceStatus(value:unknown):{enabled:boolean}{
  const row=exact(value,['enabled']);
  if(typeof row.enabled!=='boolean')return deny('ASSET_UNAVAILABLE',503);
  return {enabled:row.enabled};
}

export function readOwnerReferenceReceipt(value:unknown,requestId:string){
  const receipt=parseReceipt(value,requestId);
  if(!receipt||(receipt.state!=='ready'&&receipt.state!=='unknown'))return deny('COMMIT_UNKNOWN',503);
  return receipt;
}

export function readOwnerReferenceReply(value:unknown,call:OwnerReferenceCall){
  if(call.action==='history')return readFileSlotSnapshot(value,call.args.revision);
  return call.action==='status'?readOwnerReferenceStatus(value):readOwnerReferenceReceipt(value,call.args.requestId);
}
