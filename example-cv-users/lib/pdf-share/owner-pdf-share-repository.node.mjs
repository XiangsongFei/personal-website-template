import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ordinaryShareOwnerOrigin,ordinaryShareReplyLimit,ordinaryShareRoutine,readOwnerShareCall,readOwnerShareReply}
  from './owner-pdf-share-rpc.ts';

export const {handle:handleOwnerPdfShareRpc,start:startOwnerPdfShareRpcService}=createOwnerRpc({
  origin:ordinaryShareOwnerOrigin,routine:ordinaryShareRoutine,requestLimit:8192,responseLimit:ordinaryShareReplyLimit,
  readCall:readOwnerShareCall,readReply:readOwnerShareReply,
});
