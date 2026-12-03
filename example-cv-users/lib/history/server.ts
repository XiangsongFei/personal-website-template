import {createSession} from '../auth/session';
import {createBusinessBinding,businessBinding} from '../business/binding.mjs';
import {BusinessError,deny} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {TARGET,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft} from '../site/introduction-server';
import {historyPath} from './model';
import {historyQuery,parseHistoryPage,parseVersionDetail,type HistoryView} from './projection';
import {ownerHistoryOrigin,ownerHistoryResponseLimit,ownerHistoryRoutine,readOwnerHistoryCall} from './owner-history-contract';

function ownerHistoryEnabled(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_HISTORY_MODE==='owner-read-v1'&&
    typeof env.USERS_OWNER_HISTORY_RPC?.fetch==='function';
}

export function historyEnabled(env:UsersEnv){
  return ownerHistoryEnabled(env)||(env.USERS_MODE==='isolated'&&env.USERS_HISTORY_MODE==='synthetic'&&
    typeof env.USERS_HISTORY_RPC?.fetch==='function');
}

export function historyPublicationEnabled(env:UsersEnv){
  return (ownerHistoryEnabled(env)&&env.USERS_PUBLICATION_HISTORY_MODE==='owner-release-v1')||
    (env.USERS_MODE==='isolated'&&historyEnabled(env)&&env.USERS_PUBLICATION_HISTORY_MODE==='candidate');
}

export async function historyAPI(request:Request,env:UsersEnv){
  const headers=new Headers({
    'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie',
  });
  try{
    const url=new URL(request.url);
    if(!historyEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||request.method!=='GET')return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site')return deny('BUSINESS_DENIED',403);
    const suffix=url.pathname.slice(historyPath.length+1);
    const [view,id]=suffix.split('/');
    if(!url.pathname.startsWith(historyPath+'/')||!(view==='activity'||view==='versions'||view==='version')||
      suffix!==(id?view+'/'+id:view))return deny('NOT_FOUND',404);
    const publishing=historyPublicationEnabled(env);
    const owner=ownerHistoryEnabled(env);
    const endpoint=owner?ownerHistoryOrigin:'https://users.history.example.invalid';
    const routine=owner?ownerHistoryRoutine:'s410_read_history';
    const input=historyQuery(view,url.searchParams,id,publishing);
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:!owner};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),endpoint,project:auth.project,
      mtls:owner?env.USERS_OWNER_HISTORY_RPC!:env.USERS_HISTORY_RPC!,enabled:true,identity:auth.identity,
      checkRpc(name:string,call:unknown){
        if(name!==routine)deny('INVALID_INPUT',400);
        if(owner)readOwnerHistoryCall(call);
      },
      rpcResponseLimit:()=>ownerHistoryResponseLimit});
    const result=await rpc(auth.handle,routine,{view_key:view,args:publishing?{...input,include_publication:'yes'}:input});
    const projected=view==='version'?parseVersionDetail(result,id,publishing):parseHistoryPage(result,view as Exclude<HistoryView,'version'>,publishing);
    headers.set(workspaceScopeHeader,auth.scope);
    return Response.json(projected,{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    return Response.json({code:error instanceof BusinessError?error.code:'HISTORY_UNAVAILABLE'},{status,headers});
  }
}
