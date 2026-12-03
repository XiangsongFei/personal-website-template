import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerAiOrigin,ownerAiRoutine,readOwnerAiCall,readOwnerAiReply} from './owner-wire.ts';

export const {handle:handleOwnerAiRpc,start:startOwnerAiRpcService}=createOwnerRpc({
  origin:ownerAiOrigin,routine:ownerAiRoutine,readCall:readOwnerAiCall,readReply:readOwnerAiReply,
});
