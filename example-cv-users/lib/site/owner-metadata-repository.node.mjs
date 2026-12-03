import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerMetadataOrigin,ownerMetadataPolicies} from './owner-metadata-contract.ts';

export const {handle:handleOwnerMetadataRpc,start:startOwnerMetadataRpcService}=createOwnerRpc({
  origin:ownerMetadataOrigin,routines:ownerMetadataPolicies,
});
