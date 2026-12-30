import {decodeJwt} from 'jose';
import {assetId} from '../assets/contract.ts';
import {r2ReceiptRoutine,readR2ReceiptCall,readR2ReceiptReply} from '../assets/owner-r2-receipt-contract.ts';
import {managedOrigin,managedTransport} from './managed-product.ts';

// Compose only inside the upload handler after actual server-side Auth.
// The receipt commands are never exported as a browser/Edge/Fetch route.
export function privateR2ReceiptCommands(publishable:string, signingSecret:string, auth:{
  accessToken:string; uid:string; sid:string; siteId:string;
},profile?:"png-v2"){
  const {accessToken,uid,sid,siteId}=auth;
  if(![uid,sid,siteId].every(assetId))throw Error('R2_SESSION_SCOPE_INVALID');
  const {sub,session_id,iss,aud,role}=decodeJwt(accessToken);
  if(sub!==uid||session_id!==sid||iss!==managedOrigin+'/auth/v1'||aud!=='authenticated'||role!=='authenticated')
    throw Error('R2_SESSION_SCOPE_INVALID');
  const rpc=managedTransport(publishable,signingSecret,{ownerFiles:true,fileIngress:true,privateR2Receipt:true,profile});
  async function call(action:'reserve'|'seal', command:Record<string,unknown>, signal:AbortSignal){
    const row=readR2ReceiptCall({...command,action},profile);
    if(row.uid!==uid||row.sid!==sid||row.siteId!==siteId)throw Error('R2_SESSION_SCOPE_INVALID');
    signal.throwIfAborted();
    const response=await rpc.fetch(managedOrigin+'/rpc/'+r2ReceiptRoutine,{
      method:'POST',redirect:'manual',headers:{authorization:'Bearer '+accessToken,'content-type':'application/json'},
      body:JSON.stringify(row),signal,
    });
    if(!response.ok)throw Error('R2_RECEIPT_NOT_CONFIRMED');
    return readR2ReceiptReply(await response.json(),row);
  }
  return {reserve:(row:Record<string,unknown>,signal:AbortSignal)=>call('reserve',row,signal),
    seal:(row:Record<string,unknown>,signal:AbortSignal)=>call('seal',row,signal)};
}
