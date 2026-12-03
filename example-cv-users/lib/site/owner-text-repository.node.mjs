import {createOwnerRpc} from '../business/owner-rpc.node.mjs';
import {ownerDraftTextOrigin,ownerTextPolicies} from './owner-text-contract.ts';

export const {handle:handleOwnerTextRpc,start:startOwnerTextRpcService}=createOwnerRpc({
  origin:ownerDraftTextOrigin,routines:ownerTextPolicies,
});
