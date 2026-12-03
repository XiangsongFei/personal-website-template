import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerCatalogOrigin,ownerCatalogResponseLimit,ownerCatalogRoutine,readOwnerCatalogCall,readOwnerCatalogReply}
  from './owner-catalog-contract.ts';

export const {handle:handleOwnerCatalogRpc,start:startOwnerCatalogRpcService}=createOwnerRpc({
  origin:ownerCatalogOrigin,routine:ownerCatalogRoutine,readCall:readOwnerCatalogCall,
  readReply:readOwnerCatalogReply,responseLimit:ownerCatalogResponseLimit,
});
