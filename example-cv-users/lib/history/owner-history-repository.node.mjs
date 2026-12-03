import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerHistoryOrigin,ownerHistoryResponseLimit,ownerHistoryRoutine,readOwnerHistoryCall,readOwnerHistoryReply}
  from './owner-history-contract.ts';

export const {handle:handleOwnerHistoryRpc,start:startOwnerHistoryRpcService}=createOwnerRpc({
  origin:ownerHistoryOrigin,routine:ownerHistoryRoutine,readCall:readOwnerHistoryCall,
  readReply:readOwnerHistoryReply,responseLimit:ownerHistoryResponseLimit,
});
