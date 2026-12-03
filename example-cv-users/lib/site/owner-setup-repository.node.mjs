import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerSetupOrigin,ownerSetupRoutine,readOwnerSetupCall,readOwnerSetupReply} from './owner-setup-contract.ts';

export const {handle:handleOwnerSetupRpc,start:startOwnerSetupRpcService}=createOwnerRpc({
  origin:ownerSetupOrigin,routine:ownerSetupRoutine,readCall:readOwnerSetupCall,readReply:readOwnerSetupReply,
});
