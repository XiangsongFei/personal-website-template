import {createSession} from '../auth/session';
import {createBusinessBinding,businessBinding} from '../business/binding.mjs';
import {accountContext} from '../business/identity.mjs';
import {BusinessError,deny,exact} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from '../site/introduction-server';
import {parseOwnerPublication,parsePublicationReceipt} from './owner-contract';
import {publicationPath} from './model';
import {preparePublication} from './transaction';

const endpoint='https://users.publication.example.invalid';
const rpcName='s411_owner_publication';
export function publicationEnabled(env:UsersEnv){
  return env.USERS_MODE!=='staging-candidate'&&introductionEnabled(env)&&env.USERS_PUBLICATION_MODE==='candidate'&&
    typeof env.USERS_PUBLICATION_RPC?.fetch==='function';
}

export async function ownerPublicationAPI(request:Request,env:UsersEnv){
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try{
    const url=new URL(request.url);
    const view=request.method==='GET'&&url.pathname===publicationPath?'status':
      request.method==='POST'&&url.pathname===publicationPath?'submit':
      request.method==='POST'&&url.pathname===publicationPath+'/receipt'?'receipt':null;
    if(!publicationEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!view)return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site'||(view!=='status'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const target=await introductionService(env,auth).mine(auth.handle);
    if(target===null){
      if(view!=='status')return deny('BUSINESS_DENIED',403);
      return Response.json({status:'no-site'},{headers});
    }
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:true};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:env.USERS_PUBLICATION_RPC!,enabled:true,checkRpc(name:string){if(name!==rpcName)deny('INVALID_INPUT',400);},
      rpcResponseLimit:()=>1_600_000});
    if(view==='status'){
      const raw=await rpc(auth.handle,rpcName,{target,view_key:view,command:null});
      return Response.json(parseOwnerPublication(raw,target),{headers});
    }
    const {siteId,command}=exact(await readDraftCommand(request,4096),['siteId','command']);
    if(siteId!==target)return deny('BUSINESS_DENIED',403);
    const attempt=await preparePublication({uid:auth.uid,sid:accountContext(auth.handle).session_id,siteId:target},command);
    const raw=await rpc(auth.handle,rpcName,{target,view_key:view,command:attempt.command});
    return Response.json(parsePublicationReceipt(raw,attempt,view==='receipt'),{headers});
  }catch(error){
    const status=error instanceof BusinessError?error.status:503;
    return Response.json({code:error instanceof BusinessError?error.code:'PUBLICATION_UNAVAILABLE'},{status,headers});
  }
}
