import {createSession} from '../auth/session';
import {withCredential} from '../business/identity.mjs';
import {ownerQualificationActivityInterval,ownerQualificationActivityPath} from '../business/owner-qualification-contract.mjs';
import {handoffOwnerQualification,ownerQualificationActivityEnabled} from '../business/owner-qualification-handoff';
import {BusinessError} from '../business/protocol.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft} from './introduction-server';

const response=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});

export async function hasEmptyBody(request:Request){
  if(!request.body)return true;
  const reader=request.body.getReader();
  try{return (await reader.read()).done;}
  finally{void reader.cancel().catch(()=>{});}
}

export async function ownerQualificationActivityAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url);
  if(!ownerQualificationActivityEnabled(env)||url.pathname!==ownerQualificationActivityPath||
    url.search||url.origin!==env.USERS_APP_ORIGIN||request.method!=='POST')return response(404);
  const claimedScope=request.headers.get(workspaceScopeHeader);
  if(request.headers.get('origin')!==url.origin||
    request.headers.get('sec-fetch-site')==='cross-site'||!/^[a-f0-9]{64}$/.test(claimedScope??''))return response(403);
  try{
    if(!await hasEmptyBody(request))return response(403);
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(auth.scope!==claimedScope)return response(409);
    const limiter=env.USERS_RECOVERY_STATE.get(env.USERS_RECOVERY_STATE.idFromName('owner-qualification:'+auth.scope));
    if(!await limiter.rate('workspace-activity',1,ownerQualificationActivityInterval))return response(429);
    const handedOff=await withCredential(auth.handle,(token:string)=>handoffOwnerQualification(env,'activity',token,request.signal));
    return response(handedOff?204:503);
  }catch(error){
    if(error instanceof BusinessError&&(error.status===401||error.status===403))return response(error.status);
    return response(503);
  }
}
