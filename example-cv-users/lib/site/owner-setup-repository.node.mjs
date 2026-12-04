import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerSetupOrigin,ownerSetupRoutine,ownerWorkspaceSetupRoutine,readOwnerSetupCall,readOwnerSetupReply} from './owner-setup-contract.ts';

export const {handle:handleOwnerSetupRpc,start:startOwnerSetupRpcService}=createOwnerRpc({
  origin:ownerSetupOrigin,routines:[
    {routine:ownerSetupRoutine,readCall:readOwnerSetupCall,readReply:readOwnerSetupReply},
    {routine:ownerWorkspaceSetupRoutine,readCall:readOwnerSetupCall,
      readReply:(reply,call)=>readOwnerSetupReply(reply,call,true)},
  ],
});
