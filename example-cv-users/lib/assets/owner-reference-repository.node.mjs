import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerReferenceOrigin,ownerReferenceRoutine,readOwnerReferenceCall,readOwnerReferenceReply}
  from './owner-reference-contract.ts';

export const {handle:handleOwnerReferenceRpc,start:startOwnerReferenceRpcService}=createOwnerRpc({
  origin:ownerReferenceOrigin,routine:ownerReferenceRoutine,readCall:readOwnerReferenceCall,readReply:readOwnerReferenceReply,
});
