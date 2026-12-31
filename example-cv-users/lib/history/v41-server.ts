import {readCurrentOwnerCatalog} from '../assets/server';
import {imageService,mediaEvent} from '../assets/image-events';
import {createSession} from '../auth/session';
import {TARGET,type UsersEnv} from '../config';
import {BusinessError,deny} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server.ts';
import {managedMode} from '../site/managed-product.ts';
import {productText} from '../site/product-text.ts';
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {historyCommand,privateTextHistoryMode,privateTextHistoryPath,privateTextHistoryRoutine,
  privateTextHistoryResponseLimit} from './v41-contract.ts';

export function privateTextHistoryEnabled(env:UsersEnv){
  return env.USERS_PRIVATE_TEXT_HISTORY===privateTextHistoryMode&&env.USERS_PRODUCT_TEXT_MODE===managedMode&&!!productText(env);
}

export async function privateTextHistoryAPI(request:Request,env:UsersEnv){
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    Vary:'Cookie, X-Workspace-Draft-Scope'});
  try{
    const url=new URL(request.url);
    const product=productText(env,{history:true});
    if(!product||!privateTextHistoryEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||
      url.pathname!==privateTextHistoryPath||url.search||request.method!=='POST')return deny('NOT_FOUND',404);
    if(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
      request.headers.get('content-type')!=='application/json')return deny('BUSINESS_DENIED',403);
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const args=historyCommand(await readDraftCommand(request,2048));
    if(args.operation==='restore'&&imageService(env,args.target)){
      if((await readCurrentOwnerCatalog(env,auth)).siteId!==args.target)return deny('BUSINESS_DENIED',403);
      await mediaEvent(env,'restore',{site:args.target});
    }
    const rpc=createS36RpcTransport({scope:{project:TARGET,privateOrigin:product.endpoint,authIssuer:auth.authIssuer},
      project:auth.project,endpoint:product.endpoint,mtls:product.mtls,identity:auth.identity,enabled:true,
      knownNotFound:true,rpcResponseLimit:()=>privateTextHistoryResponseLimit,
      checkRpc(name:string,input:unknown){if(name!==privateTextHistoryRoutine)deny('INVALID_INPUT',400);historyCommand(input);}
    });
    return Response.json(await rpc(auth.handle,privateTextHistoryRoutine,args),{headers});
  }catch(error){
    const code=error instanceof BusinessError?error.code:'BUSINESS_UNAVAILABLE';
    if(code==='SESSION_REFRESH_REQUIRED')headers.set('X-Workspace-Session-Renewal','required');
    return Response.json({code},{headers,status:error instanceof BusinessError?error.status:503});
  }
}
