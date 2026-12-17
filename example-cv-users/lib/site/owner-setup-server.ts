import {productSelected} from './product-text.ts';
import {v5Worker} from '../v5-target.ts';
import {createSession,type Session} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {TARGET,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from './introduction-server';
import {siteUnavailable,siteViewModel,type SiteViewModel} from './model';
import {ownerSetupOrigin,ownerSetupPath,ownerSetupRoutine,ownerWorkspaceSetupRoutine,readOwnerSetupCall,readOwnerSetupReply,type SetupCall} from './owner-setup-contract';
import {STAGING_CANDIDATE,stagingCandidate} from '../staging-candidate';

const ownerSetupBound=(env:UsersEnv)=>!productSelected(env)&&env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&
  typeof env.USERS_OWNER_SITE_SETUP_RPC?.fetch==='function';
export const ownerWorkspaceSetupEnabled=(env:UsersEnv)=>!!v5Worker(env)||!!stagingCandidate(env)||(ownerSetupBound(env)&&
  env.USERS_OWNER_SITE_SETUP_MODE==='owner-workspace-v1');
export const ownerSetupEnabled=(env:UsersEnv)=>ownerWorkspaceSetupEnabled(env)||
  (ownerSetupBound(env)&&env.USERS_OWNER_SITE_SETUP_MODE==='owner-v1');

function setupRpc(env:UsersEnv,auth:Awaited<ReturnType<typeof authorizeDraft>>){
  const candidate=stagingCandidate(env);
  const hosted=v5Worker(env);
  const endpoint=hosted?hosted.target.setupChannel.origin:candidate?STAGING_CANDIDATE.setup:ownerSetupOrigin;
  const privateWorkspace=ownerWorkspaceSetupEnabled(env);
  const routine=hosted?hosted.target.setup.routine:privateWorkspace?ownerWorkspaceSetupRoutine:ownerSetupRoutine;
  const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
    registrarHost:new URL(endpoint).hostname,testOnly:!!candidate};
  const binding=createBusinessBinding(settings);
  const rpc=createS36RpcTransport({scope:businessBinding(binding),enabled:ownerSetupEnabled(env),
    project:auth.project,endpoint,mtls:hosted?.setup??candidate?.setup??env.USERS_OWNER_SITE_SETUP_RPC,identity:auth.identity,timeoutMs:5000,
    rpcResponseLimit:()=>1024,checkRpc(name:string,input:unknown){
      if(name!==routine)throw Error('OWNER_SITE_SETUP_INVALID');
      readOwnerSetupCall(input);
    }});
  return async (call:SetupCall)=>readOwnerSetupReply(await rpc(auth.handle,routine,call),call,privateWorkspace);
}

export async function readOwnerSite(env:UsersEnv,session:Session,uid:string,scope:string):Promise<SiteViewModel>{
  try{
    const auth=await authorizeDraft(env,session);
    if(auth.uid!==uid||auth.scope!==scope)return siteUnavailable('trusted-service','temporary');
    const view=await setupRpc(env,auth)({action:'status',args:{}});
    const common={version:1,accountId:uid,complete:true};
    if(view.state==='empty')return {...siteViewModel({...common,state:'empty',sites:[]},uid,'trusted-service'),
      creationEnabled:view.creationEnabled};
    if(view.state==='private')return {...siteViewModel({...common,state:'private',siteId:view.siteId},uid,'trusted-service'),
      creationEnabled:view.creationEnabled};
    if(view.state==='ready'){
      const {siteId,name,slug,contentLanguage}=view;
      return siteViewModel({...common,state:'ready',sites:[{siteId,slug,contentLanguage,...(name===null?{}:{name})}]},
        uid,'trusted-service');
    }
  }catch(error){
    if(error instanceof BusinessError&&[401,403].includes(error.status))return {state:'denied',source:'trusted-service',creationEnabled:false};
  }
  return siteUnavailable('trusted-service','temporary');
}

export async function ownerSetupAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url);
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  const respond=(state:string,status:number)=>Response.json({state},{status,headers});
  const action=url.pathname===ownerSetupPath?'create':url.pathname===ownerSetupPath+'/receipt'?'resolve':undefined;
  if(!ownerSetupEnabled(env)||!action||url.search||url.origin!==env.USERS_APP_ORIGIN||request.method!=='POST')
    return respond('closed',404);
  if(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
    request.headers.get('content-type')!=='application/json')return respond('denied',403);
  try{
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return respond('workspace-changed',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const call=readOwnerSetupCall({action,args:await readDraftCommand(request,2048)});
    const reply=await setupRpc(env,auth)(call);
    const status=reply.state==='created'?200:reply.state==='conflict'?409:reply.state==='closed'?404:503;
    return Response.json(reply,{status,headers});
  }catch(error){
    if(error instanceof BusinessError){
      if(error.status===400)return respond('invalid',400);
      if(error.status===401||error.status===403)return respond('denied',error.status);
      if(error.status===409)return respond('conflict',409);
    }
    return respond('unknown',503);
  }
}
