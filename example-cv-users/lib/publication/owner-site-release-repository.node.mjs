import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerReleaseRpcOrigin,ownerReleaseRoutine,readReleaseCall,readReleaseReply,releaseReplyLimit}
  from './owner-site-release-contract.ts';

export const {handle:handleOwnerSiteReleaseRpc,start:startOwnerSiteReleaseRpcService}=createOwnerRpc({
  origin:ownerReleaseRpcOrigin,routine:ownerReleaseRoutine,requestLimit:4096,responseLimit:releaseReplyLimit,
  readCall:readReleaseCall,readReply:(response,call)=>readReleaseReply(response,call,true),
});
