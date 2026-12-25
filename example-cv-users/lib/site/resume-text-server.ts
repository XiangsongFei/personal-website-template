import {privateOwner,workspaceAdmission} from './private-owner';
import {managedPublishing} from './managed-publishing.ts';
import {createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {productSelected,productText} from './product-text.ts';
import {v5Worker} from '../v5-target.ts';
import {createSession} from '../auth/session';
import {TARGET,type UsersEnv} from '../config';
import {BusinessError, deny, exact} from '../business/protocol.mjs';
import {createResumeTextRepository} from '../business/resume-text-repository.ts';
import {createResumeTextService} from '../business/resume-text-service.ts';
import {pendingKey} from '../editor/pending-text.ts';
import {isTextSection, resumeTextPath} from '../editor/resume-text.ts';
import {parseIntroduction,workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {authorizeDraft, introductionEnabled, introductionService, readDraftCommand} from './introduction-server.ts';
import {ownerDraftTextOrigin} from './owner-text-contract.ts';

import {readBatchedSavedPreview,readSavedPreview} from './saved-preview-server.ts';
import {STAGING_CANDIDATE,stagingCandidate} from '../staging-candidate';

export {resumeTextPath};
const endpoint='https://users.resume.example.invalid';
function ownerResumeTextEnabled(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_RESUME_TEXT_MODE==='owner-v1'&&
    typeof env.USERS_OWNER_DRAFT_TEXT_RPC?.fetch==='function';
}
export function resumeTextEnabled(env: UsersEnv) {
  if(productSelected(env))return !!productText(env);
  return !!v5Worker(env)||!!stagingCandidate(env)||ownerResumeTextEnabled(env)||(env.USERS_MODE==='isolated' && env.USERS_RESUME_TEXT_MODE==='synthetic' &&
    typeof env.USERS_RESUME_TEXT_RPC?.fetch==='function');
}
export async function resumeTextAPI(request: Request, env: UsersEnv) {
  const headers=new Headers({'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'});
  try {
    const url=new URL(request.url);
    const suffix=url.pathname.slice(resumeTextPath.length+1);
    const preview=['GET','HEAD'].includes(request.method)&&suffix==='preview'&&introductionEnabled(env);
    const read=(request.method==='GET'||request.method==='HEAD') && isTextSection(suffix);
    const save=request.method==='POST' && suffix==='save';
    const reconcile=request.method==='POST' && suffix==='operation';
    const introductionReceipt=request.method==='POST' && suffix==='introduction-receipt' && introductionEnabled(env);
    if(!resumeTextEnabled(env)||url.origin!==env.USERS_APP_ORIGIN||url.search||!url.pathname.startsWith(resumeTextPath+'/')||
        !(read||preview||save||reconcile||introductionReceipt)) return deny('NOT_FOUND',404);
    if(request.headers.get('sec-fetch-site')==='cross-site' || (!read && !preview &&
        (request.headers.get('origin')!==url.origin||request.headers.get('content-type')!=='application/json')))
      return deny('BUSINESS_DENIED',403);
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope) return deny('WORKSPACE_CHANGED',409);
    headers.set(workspaceScopeHeader,auth.scope);
    if(request.method==='HEAD'&&!preview) return new Response(null,{headers});
    const owner=ownerResumeTextEnabled(env);
    const candidate=stagingCandidate(env);
    const hosted=v5Worker(env);
    const destination=productText(env)??(hosted?{endpoint:hosted.target.textChannel.origin,mtls:hosted.text}:candidate?{endpoint:STAGING_CANDIDATE.text,mtls:candidate.text}:
      owner?{endpoint:ownerDraftTextOrigin,mtls:env.USERS_OWNER_DRAFT_TEXT_RPC!}:{endpoint,mtls:env.USERS_RESUME_TEXT_RPC!});
    const repository=createResumeTextRepository({...auth,...destination,testOnly:!owner&&!hosted&&!productText(env)});
    const batched=!hosted&&!owner&&!candidate&&env.USERS_RESUME_TEXT_PREVIEW_MODE==='batched-private';
    const service=createResumeTextService(repository,{currentOwnerRead:batched});
    if(preview) {
      const intro=introductionService(env,auth);
      if(request.method==='HEAD'&&env.USERS_S5_SITE_MODE==='workspace-v1'){
        const owner=privateOwner(env);
        if(!owner||!await workspaceAdmission(owner,auth))return deny('BUSINESS_DENIED',403);
        return new Response(null,{headers});
      }
      if(request.method==='HEAD'){
        // Confirm the current business qualification separately from the GET.
        await intro.mine(auth.handle);
        return new Response(null,{headers});
      }
      const selected=env.USERS_MODE==='production'&&(env.USERS_S5_SITE_MODE==='workspace-v1'||request.headers.get('X-Site-Preview')==='private-owner');
      const pilot=selected?privateOwner(env):undefined;
      if(selected&&(!pilot||!await pilot.eligible(auth.uid)))return deny('BUSINESS_DENIED',403);
      const managed=pilot??managedPublishing(env);
      if(managed){
        // Reuse the owner-only source used by the publication review. Keep
        // two independent reads, the same session and a fixed site on both.
        const target=await intro.mine(auth.handle);
        if(!target)return deny('BUSINESS_DENIED',403);
        const settings={project:auth.project,authIssuer:auth.authIssuer,
          privateOrigin:managed.endpoint,registrarHost:new URL(managed.endpoint).hostname,testOnly:!pilot};
        const scope=createBusinessBinding(settings);
        const rpc=createS36RpcTransport({scope,project:auth.project,identity:auth.identity,
          endpoint:managed.endpoint,mtls:managed.mtls,enabled:true,rpcResponseLimit:()=>2_000_000,
          checkRpc(name:string,input:unknown){
            const row=exact(input,['target','view_key','command']);
            if(name!=='s5_release'||row.target!==target||row.view_key!=='source'||row.command!==null)
              return deny('INVALID_INPUT',400);
          }});
        const result=await readBatchedSavedPreview(async()=>{
          const source=await rpc(auth.handle,'s5_release',{target,view_key:'source',command:null});
          if(source?.siteId!==target)return deny('PREVIEW_INCOMPLETE',503);
          return source;
        });
        return Response.json(result,{headers});
      }
      if(batched)
        return Response.json(await readBatchedSavedPreview(()=>repository.readPreviewBatch(auth.handle)),{headers});
      return Response.json(await readSavedPreview({
        readIntroduction:()=>intro.read(auth.handle),
        readSections:()=>service.readAll(auth.handle),
      }),{headers});
    }
    if(introductionReceipt){
      const body=await readDraftCommand(request,2048);
      let key;
      try {key=pendingKey(body,'introduction');}
      catch {return deny('INVALID_INPUT',400);}
      const result=await repository.introductionReceipt(auth.handle,key) as
        {state?:string;requestId?:string;digest?:string;draft?:unknown}|undefined;
      if(result?.state==='unknown') return Response.json({state:'unknown'},{headers});
      const draft=parseIntroduction(result?.draft);
      if(result?.state!=='saved'||result.requestId!==key.requestId||result.digest!==key.digest||
          draft?.siteId!==key.siteId||!draft.record||![key.expectedRevision,key.expectedRevision+1].includes(draft.revision))
        return deny('COMMIT_UNKNOWN',503);
      return Response.json({state:'saved',requestId:key.requestId,digest:key.digest,draft},{headers});
    }
    const result=read ? await service.read(auth.handle,suffix) : await (save ? service.save : service.reconcile)(
      auth.handle,await readDraftCommand(request,161_000));
    return Response.json(result,{headers});
  } catch(e) {
    const status=e instanceof BusinessError?e.status:503;
    const code=e instanceof BusinessError?e.code:'BUSINESS_UNAVAILABLE';
    if(code==='SESSION_REFRESH_REQUIRED') headers.set('X-Workspace-Session-Renewal','required');
    return request.method==='HEAD' ? new Response(null,{headers,status}) : Response.json({code},{headers,status});
  }
}
