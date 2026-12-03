'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {uuid} from '../../lib/business/protocol.mjs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {publicationPath} from '../../lib/publication/model';
import {j6OwnerPath,type FullPublicationStatus} from '../../lib/publication/j6-release-contract';
import type {OwnerPublication} from '../../lib/publication/owner-contract';
import type {PublicationCommand} from '../../lib/publication/transaction';

type Basis={siteId:string;command:PublicationCommand};
type PublicationRead<T>={state:'loading'|'no-site'|'denied'|'unavailable'}|{state:'ready';data:T};
type Read=PublicationRead<OwnerPublication>;
type Pending={state:'sending'|'checking'|'unknown';basis:Basis};
type Result='confirmed'|'conflict'|'denied'|'unsent';
const loading:Read={state:'loading'};

function storageKey(scope:string){return 'example-cv-users:publication:'+scope;}
function getPending(scope:string):Basis|null {
  const raw=sessionStorage.getItem(storageKey(scope));
  if(raw===null)return null;
  const parsed=JSON.parse(raw) as Basis;
  if(!uuid(parsed?.siteId)||!uuid(parsed.command?.requestId)||
    !['publish','withdraw'].includes(parsed.command.action))throw Error('Invalid pending publication record');
  return parsed;
}

function fetchPublicationStatus(path:string,scope:string,signal:AbortSignal){
  return fetch(path,{headers:{[workspaceScopeHeader]:scope},cache:'no-store',
    credentials:'same-origin',redirect:'error',signal});
}

export async function readPublication(scope:string,signal:AbortSignal):Promise<Read>{
  try{
    const response=await fetchPublicationStatus(publicationPath,scope,signal);
    if([401,403].includes(response.status)||response.status===409)return {state:'denied'};
    if(!response.ok||response.headers.get(workspaceScopeHeader)!==scope)return {state:'unavailable'};
    const data=await response.json() as OwnerPublication;
    if((data as {status:string}).status==='no-site')return {state:'no-site'};
    if(!['unpublished','published','pending-update','withdrawn'].includes(data.status)||
      !uuid(data.siteId)||!Number.isSafeInteger(data.revision)||data.revision<0||
      !data.savedBasis||!data.review?.zh||!data.review.en||!data.preview)return {state:'unavailable'};
    return {state:'ready',data};
  }catch{return {state:'unavailable'};}
}

export async function readFullPublication(scope:string,signal=AbortSignal.timeout(15_000)):Promise<PublicationRead<FullPublicationStatus>>{
  try{
    const response=await fetchPublicationStatus(j6OwnerPath,scope,signal);
    if([401,403,409].includes(response.status))return {state:'denied'};
    if(response.status!==200||response.headers.get(workspaceScopeHeader)!==scope)return {state:'unavailable'};
    // The release endpoint verifies the owner, snapshot and verified origin before returning this receipt.
    const data=await response.json() as FullPublicationStatus;
    if(!uuid(data?.siteId)||!Number.isSafeInteger(data.revision)||data.revision<0||
      (data.snapshotId!==null&&!uuid(data.snapshotId))||
      (data.sourceVersionId!==null&&(!uuid(data.sourceVersionId)||data.snapshotId===null))||
      (data.verifiedOrigin!==null&&typeof data.verifiedOrigin!=='string'))return {state:'unavailable'};
    return {state:'ready',data};
  }catch{return {state:'unavailable'};}
}

export function usePublicationCandidate(scope:string,wanted:boolean,enabled:boolean){
  const [read,setRead]=useState<Read>(loading);
  const [generation,refresh]=useState(0);
  const [pending,setPending]=useState<Pending>();
  const [result,setResult]=useState<Result>();
  const locked=useRef(false);
  const active=useRef(true);

  useEffect(()=>{
    active.current=true;
    const stop=enabled?watchAccountSession(()=>{
      active.current=false;
      try{sessionStorage.removeItem(storageKey(scope));}catch {/* The prior scope cannot be used by a new session. */}
      setPending(undefined);
      setRead({state:'denied'});
    }):undefined;
    return ()=>{active.current=false;stop?.();};
  },[enabled,scope]);

  useEffect(()=>{
    if(!wanted||!enabled)return;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]);
    void readPublication(scope,signal).then(value=>{
      if(!active.current||controller.signal.aborted)return;
      if(!locked.current){
        try{
          const stored=getPending(scope);
          setPending(stored?{state:'unknown',basis:stored}:undefined);
        }catch{
          // Sending is also blocked until the original key can be persisted.
          setResult('unsent');
        }
      }
      setRead(value);
    });
    return ()=>controller.abort();
  },[enabled,generation,scope,wanted]);

  const reload=useCallback(()=>{setRead(loading);refresh(value=>value+1);},[]);

  async function request(basis:Basis,lookup:boolean){
    if(!enabled||!active.current||locked.current)return;
    locked.current=true;
    setResult(undefined);
    try{
      if(!lookup){
        try{
          if(getPending(scope))return;
          // Persist the original key before dispatch. Reloads never resubmit it.
          sessionStorage.setItem(storageKey(scope),JSON.stringify(basis));
        }catch{setResult('unsent');return;}
      }
      setPending({state:lookup?'checking':'sending',basis});
      const response=await fetch(publicationPath+(lookup?'/receipt':''),{method:'POST',redirect:'error',
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15_000),
        headers:{'content-type':'application/json',[workspaceScopeHeader]:scope},body:JSON.stringify(basis)});
      if(!active.current)return;
      if(response.headers.get(workspaceScopeHeader)===scope){
        const answer=await response.json() as {state?:string;code?:string;receipt?:{siteId?:string;requestId?:string}}|null;
        // The Worker validates digest, scope, original key, and pointer before
        // emitting a confirmed receipt. A rejection during lookup resolves nothing.
        const confirmed=response.ok&&answer?.state==='confirmed'&&
          answer.receipt?.siteId===basis.siteId&&answer.receipt?.requestId===basis.command.requestId;
        const rejected=!lookup&&(response.status===403&&answer?.code==='BUSINESS_DENIED'||
          response.status===409&&answer?.code==='REQUEST_CONFLICT');
        if(confirmed||rejected){
          sessionStorage.removeItem(storageKey(scope));
          setPending(undefined);
          setResult(confirmed?'confirmed':response.status===403?'denied':'conflict');
          reload();
          return;
        }
      }
      setPending({state:'unknown',basis});
    }catch{
      if(active.current)setPending({state:'unknown',basis});
    }finally{locked.current=false;}
  }

  return {read,result,pending,reload,submit:(basis:Basis)=>request(basis,false),
    check:()=>pending?.state==='unknown'?request(pending.basis,true):undefined};
}
