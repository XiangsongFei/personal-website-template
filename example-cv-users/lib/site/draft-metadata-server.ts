import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {UsersEnv} from '../config';
import {appearancePath,parsePersistedAppearance} from '../editor/appearance-persistence';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {methodPairsPath,parsePersistedMethodPairs} from '../editor/method-pair-persistence';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from './introduction-server';

const endpoint='https://users.appearance.example.invalid';
const paths=[appearancePath,methodPairsPath] as const;

export function draftMetadataEnabled(env:UsersEnv) {
  return introductionEnabled(env)&&env.USERS_J5_METADATA_MODE==='candidate'&&
    typeof env.USERS_J5_METADATA_RPC?.fetch==='function';
}

function appearanceSnapshot(value:unknown,siteId:string) {
  const row=exact(value,['siteId','revision','appearance']);
  if(row.siteId!==siteId||!Number.isSafeInteger(row.revision)||row.revision<0||
    ((row.revision===0)!==(row.appearance===null)))return deny('APPEARANCE_UNAVAILABLE',503);
  return {siteId,revision:row.revision,appearance:row.appearance===null?null:parsePersistedAppearance(row.appearance)};
}

function pairsSnapshot(value:unknown,siteId:string) {
  const row=exact(value,['siteId','revision','projectRevision','pairs']);
  const pairs=parsePersistedMethodPairs(row.pairs);
  if(row.siteId!==siteId||!Number.isSafeInteger(row.revision)||row.revision<0||
    !Number.isSafeInteger(row.projectRevision)||row.projectRevision<0||
    ((row.revision===0||row.projectRevision===0)&&pairs.length))
    return deny('J5_METADATA_UNAVAILABLE',503);
  return {siteId,revision:row.revision,projectRevision:row.projectRevision,pairs};
}

function verifiedResponse<T>(parse:()=>T):T {
  try { return parse(); }
  catch { return deny('J5_METADATA_UNAVAILABLE',503); }
}

export async function draftMetadataAPI(request:Request,env:UsersEnv) {
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try {
    const url=new URL(request.url);
    const resource=paths.find(path=>url.pathname===path||url.pathname===path+'/receipt');
    const action=request.method==='GET'&&url.pathname===resource?'read':
      request.method==='POST'&&url.pathname===resource?'save':
      request.method==='POST'&&resource&&url.pathname===resource+'/receipt'?'receipt':null;
    if(!draftMetadataEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!action)return deny('NOT_FOUND',404);
    const isAppearance=resource===appearancePath;
    const snapshot=isAppearance?appearanceSnapshot:pairsSnapshot;
    const rpcName=isAppearance?'j5_owner_appearance':'j5_owner_method_pairs';
    const limit=isAppearance?4096:390_000;
    if(request.headers.get('sec-fetch-site')==='cross-site'||(action!=='read'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const siteId=await introductionService(env,auth).mine(auth.handle);
    if(siteId===null)return deny('BUSINESS_DENIED',403);
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,
      registrarHost:new URL(endpoint).hostname,testOnly:true};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint,identity:auth.identity,
      mtls:env.USERS_J5_METADATA_RPC!,enabled:true,checkRpc(name:string){if(name!==rpcName)deny('INVALID_INPUT',400);},
      rpcResponseLimit:()=>limit+1024});
    if(action==='read') {
      const result=await rpc(auth.handle,rpcName,{target:siteId,action,command:null});
      return Response.json(verifiedResponse(()=>snapshot(result,siteId)),{headers});
    }
    const body=exact(await readDraftCommand(request,limit),isAppearance?
      ['siteId','requestId','expectedRevision','appearance']:['siteId','requestId','expectedRevision','projectRevision','pairs']);
    if(body.siteId!==siteId)return deny('BUSINESS_DENIED',403);
    if(!uuid(body.requestId)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||
      body.expectedRevision>=Number.MAX_SAFE_INTEGER)return deny('INVALID_INPUT',400);
    if(!isAppearance&&(!Number.isSafeInteger(body.projectRevision)||body.projectRevision<=0))
      return deny('INVALID_INPUT',400);
    const fields=isAppearance?{appearance:parsePersistedAppearance(body.appearance)}:
      {projectRevision:body.projectRevision,pairs:parsePersistedMethodPairs(body.pairs)};
    const command={requestId:body.requestId,expectedRevision:body.expectedRevision,...fields};
    const result=await rpc(auth.handle,rpcName,{target:siteId,action,command});
    if(action==='receipt'&&JSON.stringify(result)==='{"state":"unknown"}')
      return Response.json({state:'unknown'},{headers});
    const response=verifiedResponse(()=>{
      const detail=exact(result,['state','requestId','snapshot']);
      const value=snapshot(detail.snapshot,siteId);
      const {siteId:confirmedSite,revision:confirmedRevision,...confirmedFields}=value;
      if(detail.state!=='saved'||detail.requestId!==body.requestId||confirmedSite!==siteId||
        confirmedRevision!==body.expectedRevision+1||JSON.stringify(confirmedFields)!==JSON.stringify(fields))
        return deny('J5_METADATA_UNAVAILABLE',503);
      return {state:'saved',requestId:detail.requestId,snapshot:value};
    });
    return Response.json(response,{headers});
  } catch(error) {
    const status=error instanceof BusinessError?error.status:503;
    return Response.json({code:error instanceof BusinessError?error.code:'J5_METADATA_UNAVAILABLE'},{status,headers});
  }
}
