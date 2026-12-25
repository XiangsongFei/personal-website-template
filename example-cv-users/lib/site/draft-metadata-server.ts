import {privateOwner} from './private-owner';
import {managedPublishing} from './managed-publishing.ts';
import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {TARGET,type UsersEnv} from '../config';
import {appearancePath,parsePersistedAppearance} from '../editor/appearance-persistence';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {textSections} from '../editor/resume-text';
import {methodPairsPath,parsePersistedMethodPairs} from '../editor/method-pair-persistence';
import {parseSiteVersionBasis,parseVersionMaterial,siteVersionName,siteVersionsPath} from '../editor/site-version-persistence';
import {siteVersionContent} from '../history/site-version-content';
import {authorizeDraft,introductionEnabled,introductionService,readDraftCommand} from './introduction-server';
import {ownerMetadataOrigin,readOwnerMetadataCall} from './owner-metadata-contract';

const endpoint='https://users.appearance.example.invalid';
const paths=[appearancePath,methodPairsPath] as const;

function ownerMetadataEnabled(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_J5_METADATA_MODE==='owner-v1'&&
    typeof env.USERS_OWNER_DRAFT_METADATA_RPC?.fetch==='function';
}

export function draftMetadataEnabled(env:UsersEnv) {
  return !!managedPublishing(env)||introductionEnabled(env)&&(ownerMetadataEnabled(env)||(env.USERS_MODE==='isolated'&&
    env.USERS_J5_METADATA_MODE==='candidate'&&typeof env.USERS_J5_METADATA_RPC?.fetch==='function'));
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

function versionOperation(path:string,method:string) {
  if(method==='GET'&&path===siteVersionsPath)return {action:'list',id:null,restore:false};
  const after=path.slice((siteVersionsPath+'/page/').length);
  if(method==='GET'&&path.startsWith(siteVersionsPath+'/page/')&&uuid(after))return {action:'list',id:after,restore:false};
  if(method==='GET'&&path===siteVersionsPath+'/current')return {action:'current',id:null,restore:false};
  const id=path.slice(siteVersionsPath.length+1);
  if(method==='GET'&&path.startsWith(siteVersionsPath+'/')&&uuid(id))return {action:'version',id,restore:false};
  if(method==='POST'&&path===siteVersionsPath)return {action:'create',id:null,restore:false};
  if(method==='POST'&&path===siteVersionsPath+'/receipt')return {action:'receipt',id:null,restore:false};
  if(method==='POST'&&path===siteVersionsPath+'/restore')return {action:'restore',id:null,restore:true};
  if(method==='POST'&&path===siteVersionsPath+'/restore/receipt')return {action:'receipt',id:null,restore:true};
  return null;
}

async function siteVersionReply(request:Request,siteId:string,operation:NonNullable<ReturnType<typeof versionOperation>>,
  rpc:(action:string,command:unknown)=>Promise<unknown>,headers:Headers){
  const {action,id,restore}=operation;
  if(action==='current'){
    const output=await rpc(action,null);
    return Response.json(verifiedResponse(()=>{
      const snapshot=parseVersionMaterial(output,siteId);
      return {...snapshot,history:siteVersionContent(snapshot)};
    }),{headers});
  }
  if(action==='list'){
    const output=await rpc(action,id?{after:id}:null);
    return Response.json(verifiedResponse(()=>{
      const {items,next}=exact(output,['items','next']);
      if(!Array.isArray(items)||items.length>20||(next!==null&&(!uuid(next)||next!==items.at(-1)?.id)))
        return deny('J5_VERSION_UNAVAILABLE',503);
      const seen=new Set<string>();
      const rows=items.map((value:unknown)=>{
        const entry=exact(value,['id','createdAt','name']);
        if(!uuid(entry.id)||seen.has(entry.id)||typeof entry.createdAt!=='string'||!Number.isFinite(Date.parse(entry.createdAt)))
          return deny('J5_VERSION_UNAVAILABLE',503);
        seen.add(entry.id);
        return {id:entry.id,createdAt:entry.createdAt,name:siteVersionName(entry.name)};
      });
      return {items:rows,next};
    }),{headers});
  }
  if(action==='version'){
    const output=await rpc(action,{id});
    if(JSON.stringify(output)==='{"state":"missing"}')return deny('NOT_FOUND',404);
    return Response.json(verifiedResponse(()=>{
      const detail=exact(output,['siteId','id','name','createdAt','basis','material']);
      if(detail.id!==id||detail.siteId!==siteId||typeof detail.createdAt!=='string'||
        !Number.isFinite(Date.parse(detail.createdAt)))return deny('J5_VERSION_UNAVAILABLE',503);
      const snapshot=parseVersionMaterial({basis:detail.basis,material:detail.material},siteId);
      return {id,name:siteVersionName(detail.name),createdAt:detail.createdAt,...snapshot,history:siteVersionContent(snapshot)};
    }),{headers});
  }
  const input=exact(await readDraftCommand(request,4096),['siteId','requestId',restore?'sourceVersionId':'name','expected']);
  if(input.siteId!==siteId)return deny('BUSINESS_DENIED',403);
  if(!uuid(input.requestId)||(restore&&!uuid(input.sourceVersionId)))return deny('INVALID_INPUT',400);
  let expected,name;
  try{
    expected=parseSiteVersionBasis(input.expected,siteId);
    if(!restore)name=siteVersionName(input.name);
  }catch{return deny('INVALID_INPUT',400);}
  const command={requestId:input.requestId,expected,...(restore?{sourceVersionId:input.sourceVersionId}:{name})};
  const result=await rpc(action,command);
  if(action==='receipt'&&JSON.stringify(result)==='{"state":"unknown"}')return Response.json({state:'unknown'},{headers});
  return Response.json(verifiedResponse(()=>{
    const row=exact(result,['state','siteId','requestId','basis',...(restore?['sourceVersionId','destination']:['versionId'])]);
    const basis=parseSiteVersionBasis(row.basis,siteId);
    if(row.state!=='confirmed'||row.siteId!==siteId||row.requestId!==input.requestId)return deny('J5_VERSION_UNAVAILABLE',503);
    if(restore){
      if(row.sourceVersionId!==input.sourceVersionId||row.destination!=='private-draft'||
        basis.appearance!==expected.appearance+1||basis.methodPairs!==expected.methodPairs+1||
        basis.introduction<expected.introduction||basis.introduction>expected.introduction+1||basis.files<expected.files||
        textSections.some(section=>basis.sections[section]!==expected.sections[section]+1))
        return deny('J5_VERSION_UNAVAILABLE',503);
      return {state:'confirmed',siteId,requestId:row.requestId,sourceVersionId:row.sourceVersionId,destination:'private-draft',basis};
    }
    if(!uuid(row.versionId)||JSON.stringify(basis)!==JSON.stringify(expected))return deny('J5_VERSION_UNAVAILABLE',503);
    return {state:'confirmed',siteId,requestId:row.requestId,versionId:row.versionId,basis};
  }),{headers});
}

export async function draftMetadataAPI(request:Request,env:UsersEnv) {
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
    'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try {
    const url=new URL(request.url);
    const resource=paths.find(path=>url.pathname===path||url.pathname===path+'/receipt');
    const version=versionOperation(url.pathname,request.method);
    const action=request.method==='GET'&&url.pathname===resource?'read':
      request.method==='POST'&&url.pathname===resource?'save':
      request.method==='POST'&&resource&&url.pathname===resource+'/receipt'?'receipt':null;
    const pilot=privateOwner(env);
    if(!(draftMetadataEnabled(env)||pilot&&resource===appearancePath)||url.origin!==env.USERS_APP_ORIGIN||url.search||(!action&&!version))return deny('NOT_FOUND',404);
    const isAppearance=resource===appearancePath;
    const snapshot=isAppearance?appearanceSnapshot:pairsSnapshot;
    const rpcName=version?(version.restore?'j5_owner_private_restore':'j5_owner_site_version'):isAppearance?'j5_owner_appearance':'j5_owner_method_pairs';
    const limit=version?2_000_000:isAppearance?4096:390_000;
    if(request.headers.get('sec-fetch-site')==='cross-site'||(request.method!=='GET'&&
      (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))return deny();
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    const siteId=await introductionService(env,auth).mine(auth.handle);
    if(siteId===null)return deny('BUSINESS_DENIED',403);
    if(pilot&&!await pilot.eligible(auth.uid))return deny('BUSINESS_DENIED',403);
    const managed=pilot??managedPublishing(env);
    if(managed&&!isAppearance)return deny('NOT_FOUND',404);
    const owner=ownerMetadataEnabled(env),privateOrigin=managed?.endpoint??(owner?ownerMetadataOrigin:endpoint);
    const routine=managed?'s5_appearance':rpcName;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin,
      registrarHost:new URL(privateOrigin).hostname,testOnly:!owner&&!pilot};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),project:auth.project,endpoint:privateOrigin,identity:auth.identity,
      mtls:managed?.mtls??(owner?env.USERS_OWNER_DRAFT_METADATA_RPC!:env.USERS_J5_METADATA_RPC!),enabled:true,checkRpc(name:string,input:unknown){
        if(name!==routine)deny('INVALID_INPUT',400);
        if(owner||managed)readOwnerMetadataCall(rpcName,input);
      },
      rpcResponseLimit:()=>limit+1024,knownNotFound:version?.restore===true});
    if(version)return await siteVersionReply(request,siteId,version,
      (action,command)=>rpc(auth.handle,routine,{target:siteId,action,command}),headers);
    if(action==='read') {
      const result=await rpc(auth.handle,routine,{target:siteId,action,command:null});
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
    const result=await rpc(auth.handle,routine,{target:siteId,action:action!,command});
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
