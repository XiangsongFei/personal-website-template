import {uuid} from '../business/protocol.mjs';

export type PendingAiRequest={requestId:string;fingerprint:string};
const prefix='ecv:ai-pending:';
const pending=new Map<string,PendingAiRequest>();
const listeners=new Set<()=>void>();

export function subscribeAiRequests(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
const notify=()=>listeners.forEach(listener=>listener());

export function forgetAiRequests(keepScope?:string){
  for(const scope of pending.keys())if(scope!==keepScope)pending.delete(scope);
  try{
    for(const key of Object.keys(sessionStorage)){
      if(key.startsWith(prefix)&&key!==prefix+keepScope)sessionStorage.removeItem(key);
    }
  }catch{/* Browser storage can be disabled. */}
  notify();
}
export function readAiRequest(scope:string):PendingAiRequest|undefined{
  let item=pending.get(scope);
  if(item)return item;
  try{
    const row=JSON.parse(sessionStorage.getItem(prefix+scope)??'null');
    if(row&&uuid(row.requestId)&&typeof row.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(row.fingerprint)){
      item={requestId:row.requestId,fingerprint:row.fingerprint};
      pending.set(scope,item);
    }
  }catch{/* Reconciliation can still occur in the current document. */}
  return item;
}
export function rememberAiRequest(scope:string,item?:PendingAiRequest){
  if(item)pending.set(scope,item);
  else pending.delete(scope);
  try{
    if(item)sessionStorage.setItem(prefix+scope,JSON.stringify(item));
    else sessionStorage.removeItem(prefix+scope);
  }catch{/* Browser storage can be disabled. */}
  notify();
}
