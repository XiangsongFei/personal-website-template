import {uuid} from '../business/protocol.mjs';

export type PendingAiRequest={requestId:string;fingerprint:string};
const prefix='ecv:ai-pending:';

export function forgetAiRequests(keepScope?:string){
  try{
    for(const key of Object.keys(sessionStorage)){
      if(key.startsWith(prefix)&&key!==prefix+keepScope)sessionStorage.removeItem(key);
    }
  }catch{/* Browser storage can be disabled. */}
}
export function readAiRequest(scope:string):PendingAiRequest|undefined{
  try{
    const row=JSON.parse(sessionStorage.getItem(prefix+scope)??'null');
    if(row&&uuid(row.requestId)&&typeof row.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(row.fingerprint))
      return {requestId:row.requestId,fingerprint:row.fingerprint};
  }catch{/* Reconciliation can still occur in the current document. */}
}
export function rememberAiRequest(scope:string,item?:PendingAiRequest){
  try{
    if(item)sessionStorage.setItem(prefix+scope,JSON.stringify(item));
    else sessionStorage.removeItem(prefix+scope);
  }catch{/* Browser storage can be disabled. */}
}
