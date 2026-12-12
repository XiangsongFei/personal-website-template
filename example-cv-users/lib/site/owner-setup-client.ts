import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {ownerSetupPath,readOwnerSetupCall,readOwnerSetupReply,setupFingerprint,
  type SetupCall,type SetupCreate,type SetupReceipt} from './owner-setup-contract.ts';

const prefix='ecv:site-setup:';
const current=new Map<string,SetupReceipt>();
const active=new Set<string>();

export function readSetupReceipt(scope:string){
  const pending=current.get(scope);
  if(pending)return pending;
  try{
    const call=readOwnerSetupCall({action:'resolve',args:JSON.parse(sessionStorage.getItem(prefix+scope)??'null')});
    if(call.action==='resolve'){
      current.set(scope,call.args);
      return call.args;
    }
  }catch{/* Reconciliation can still use its in-memory copy. */}
}

function remember(scope:string,receipt?:SetupReceipt){
  if(receipt)current.set(scope,receipt);
  else current.delete(scope);
  try{
    if(receipt)sessionStorage.setItem(prefix+scope,JSON.stringify(receipt));
    else sessionStorage.removeItem(prefix+scope);
  }catch{/* This workspace can still reconcile within the current tab. */}
}

export function forgetSetupReceipts(keep?:string){
  for(const scope of current.keys())if(scope!==keep)current.delete(scope);
  try{
    for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix)&&key!==prefix+keep)sessionStorage.removeItem(key);
  }catch{/* Browser storage may be unavailable. */}
}

type Result='created'|'invalid'|'denied'|'conflict'|'closed'|'unknown'|'workspace-changed';
export async function submitOwnerSetup(scope:string,lifetime:AbortSignal,input?:SetupCreate,expectedSiteId?:string):Promise<Result>{
  if(active.has(scope))return 'unknown';
  active.add(scope);
  try{
    const signal=AbortSignal.any([lifetime,AbortSignal.timeout(30_000)]);
    signal.throwIfAborted();
    const prior=readSetupReceipt(scope);
    let call:SetupCall;
    if(prior)call={action:'resolve',args:prior};
    else{
      if(!input)return 'unknown';
      call=readOwnerSetupCall({action:'create',args:input});
      if(call.action!=='create')return 'invalid';
      const fingerprint=await setupFingerprint(call.args);
      signal.throwIfAborted();
      remember(scope,{requestId:call.args.requestId,fingerprint});
    }
    const response=await fetch(ownerSetupPath+(call.action==='resolve'?'/receipt':''),{method:'POST',redirect:'error',
      credentials:'same-origin',cache:'no-store',signal,headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope},
      body:JSON.stringify(call.args)});
    const json:unknown=await response.json();
    signal.throwIfAborted();
    if(response.headers.get(workspaceScopeHeader)!==scope){
      if(response.status===409||[401,403].includes(response.status))return 'workspace-changed';
      return 'unknown';
    }
    if(response.status===400||[401,403].includes(response.status)){
      if(call.action==='create')remember(scope);
      return response.status===400?'invalid':'denied';
    }
    const reply=readOwnerSetupReply(json,call);
    if(reply.state==='created'&&response.ok){
      const check=await fetch('/dashboard/website',{method:'HEAD',cache:'no-store',redirect:'manual',signal});
      signal.throwIfAborted();
      if(check.status===408||check.status===429||check.status>=500)return 'unknown';
      if(!check.ok||check.headers.get(workspaceScopeHeader)!==scope)return 'workspace-changed';
      if(expectedSiteId!==undefined&&reply.siteId!==expectedSiteId)return 'unknown';
      remember(scope);
      return 'created';
    }
    if(reply.state==='conflict'||reply.state==='closed'){
      if(call.action==='create')remember(scope);
      return reply.state;
    }
  }catch{/* The original request marker stays available when the result is ambiguous. */}
  finally{active.delete(scope);}
  return 'unknown';
}
