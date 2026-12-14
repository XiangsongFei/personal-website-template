import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {createClient} from '@supabase/supabase-js';
import {STAGING_CANDIDATE as target} from '../../lib/staging-candidate.ts';
import {createBusinessBinding} from '../../lib/business/binding.mjs';
import {createIdentityAdapter} from '../../lib/business/identity.mjs';
import {createOwnerQualificationIngress} from '../../lib/business/owner-qualification-ingress.node.mjs';
import {createOwnerRpc} from '../../lib/business/owner-rpc.node.mjs';
import {verifySecurityEnvelope} from '../../lib/business/r3-verifier.mjs';
import {initialTextPublication,planTextPublication,readTextPublicationOperation} from '../../lib/business/text-publication.mjs';
import {ownerWorkspaceSetupRoutine,readOwnerSetupCall,readOwnerSetupReply,setupFingerprint} from '../../lib/site/owner-setup-contract.ts';
import {ownerTextPolicies} from '../../lib/site/owner-text-contract.ts';
import {realAuthority} from '../auth-fixture.mjs';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {runtime} from '../runtime.mjs';

export const candidateBindings = {
  USERS_MODE: target.mode,
  USERS_PROJECT_REF: target.project,
  USERS_SUPABASE_URL: target.authOrigin,
  USERS_APP_ORIGIN: target.origin,
  USERS_PUBLISHABLE_KEY: target.publishableKey,
  USERS_CURRENT_PASSWORD_POLICY: 'ON',
};
const pin=Array(32).fill('AD').join(':');
const denied=()=>Response.json({code:'42501'},{status:403});
const conflict=()=>Response.json({code:'PT409'},{status:409});

// Only the database side and network are simulated. The built Worker, signed
// Auth wire messages and the in-process private receiver checks are exercised.
export async function stagingCandidateFixture({bindings={},serviceBindings={},creationEnabled=true}={}){
  const auth=await realAuthority({url:target.authOrigin,publishableKey:target.publishableKey});
  const client=createClient(target.authOrigin,target.publishableKey,{global:{fetch:auth.fetch},
    auth:{persistSession:false,autoRefreshToken:false}});
  const identity=createIdentityAdapter({auth:client.auth,issuer:target.issuer});
  const clock=()=>Math.floor(Date.now()/1000);
  const key={id:'staging-fixture',project:target.project,revoked:false,notBefore:clock()-1,
    // The fixture signer must still be available for a fresh password login
    // after the first five-minute business grant expires.
    signUntil:clock()+600,verifyUntil:clock()+660,
    macKey:await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256',length:256},false,['sign'])};
  const binding = origin=>createBusinessBinding({project:target.project,authIssuer:target.issuer,
    privateOrigin:origin,registrarHost:target.registrarHost,socketPath:target.socketPath,testOnly:true});

  const events={external:[],private:[],setupActions:[],expired:[],registered:0,applied:0,workspaces:0,activations:0};
  const setupActors=[],appliedActors=[];
  const errors=[], sites=new Map(), setups=new Map(), drafts=new Map(), intents=new Map(), grants=new Map();
  const text=createResumeTextRpc(auth,sites);
  const qualificationBinding=binding(target.qualification);

  async function postgrest(request){
    const path=new URL(request.url).pathname;
    const actor=auth.principal(request);
    events.private.push(path);
    if(!actor)return denied();
    const args=await request.clone().json();
    const current=intents.get(actor.sid);
    if(path==='/rpc/prepare_owner_qualification')
      return Response.json({state:'eligible',uid:actor.id,sessionId:actor.sid,epoch:'0'});
    if(path==='/rpc/reserve_owner_qualification_intent'){
      if(current)return Response.json({state:'existing',proofId:current.proofId});
      const intent={proofId:randomUUID(),state:'claimed',uid:actor.id,sessionId:actor.sid,epoch:'0',
        keyId:key.id,validFrom:clock(),expiresAt:clock()+55};
      intents.set(actor.sid,intent);
      return Response.json(intent);
    }
    if(path==='/rpc/apply_business_grant'){
      const {proof}=args.envelope;
      if(current?.state!=='registered'||proof.proof_id!==current.proofId||
         proof.uid!==actor.id||proof.session_id!==actor.sid)return denied();
      current.state='applied';
      const expires=Date.now()+300_000;
      grants.set(actor.sid,expires);
      appliedActors.push({uid:actor.id,sid:actor.sid});
      events.applied++;
      return Response.json({grant_id:randomUUID(),status:'active',expires_at:new Date(expires).toISOString()});
    }
    if(path==='/rpc/read_owner_qualification_receipt'){
      const state=current?.proofId===args.original_proof_id&&current.state!=='claimed'?current.state:'unknown';
      return Response.json({state});
    }
    const expires=grants.get(actor.sid);
    if(expires===undefined)return denied();
    if(Date.now()>=expires){
      events.expired.push(path);
      return denied();
    }
    if(path==='/rpc/prepare_owner_workspace'){
      if(!sites.has(actor.id)){
        const siteId=randomUUID();
        const draft=await initialTextPublication({site_id:siteId,owner_uid:actor.id,payload:{schema_version:1,entries:[]}});
        // Another login can initialize this user while the draft digest is pending.
        if(!sites.has(actor.id)){
          drafts.set(actor.id,draft);
          sites.set(actor.id,siteId);
          events.workspaces++;
        }
      }
      return Response.json({siteId:sites.get(actor.id)});
    }
    const siteId=sites.get(actor.id);
    const draft=drafts.get(actor.id);
    if(path==='/rpc/owner_workspace_setup'){
      const {action,args:input}=args;
      events.setupActions.push(action);
      setupActors.push({action,uid:actor.id,sid:actor.sid,requestId:input.requestId});
      if(action==='status'){
        const setup=setups.get(actor.id);
        if(!siteId)return Response.json({state:'empty',creationEnabled:false});
        if(!setup)return Response.json({state:'private',siteId,creationEnabled});
        const {name,slug,contentLanguage}=setup;
        return Response.json({state:'ready',siteId,name,slug,contentLanguage});
      }
      if(!creationEnabled)return Response.json({state:action==='resolve'?'unknown':'closed'});
      const fingerprint=action==='resolve'?input.fingerprint:await setupFingerprint(input);
      const setup=setups.get(actor.id);
      if(setup?.requestId===input.requestId){
        if(setup.fingerprint!==fingerprint)return Response.json({state:'conflict'});
        return Response.json({state:'created',siteId,requestId:input.requestId});
      }
      if(action==='resolve')return Response.json({state:'unknown'});
      if(setup||!siteId||[...setups.values()].some(row=>row.slug===input.slug))return Response.json({state:'conflict'});
      setups.set(actor.id,{...input,fingerprint});
      events.activations++;
      return Response.json({state:'created',siteId,requestId:input.requestId});
    }
    if(path==='/rpc/get_my_site')
      return Response.json({schema_version:1,site:draft?{id:siteId,draft_revision:draft.draft_revision}:null,
        capabilities:{read:true,edit:false,publish:false}});
    if(!draft||(args.target??args.input?.siteId)!==siteId)return denied();
    if(path==='/rpc/read_introduction')return Response.json({schema_version:1,site_id:siteId,
      section_revision:draft.draft_revision,draft_revision:draft.draft_revision,entries:draft.draft_revisions.at(-1).payload.entries});
    const who={uid:actor.id,sid:actor.sid};
    if(path==='/rpc/save_text_draft'){
      try{
        const plan=await planTextPublication(draft,who,'save_text_draft',args.input,{now:clock()});
        drafts.set(actor.id,plan.next);
        return Response.json(plan.result);
      }catch(error){if(error.status===409)return conflict();throw error;}
    }
    if(path==='/rpc/read_text_publication_operation')
      return Response.json(await readTextPublicationOperation(draft,who,'save_text_draft',args.input));
    return text.rpc(new Request('https://users.resume.example.invalid'+path,
      {method:'POST',headers:request.headers,body:await request.arrayBuffer()}));
  }

  function openUnixRequest(options,receive){
    assert.equal(options.socketPath,target.socketPath);
    assert.equal(options.headers['Content-Profile'],'goal_c_r3_api');
    assert.equal(options.headers['Accept-Profile'],'goal_c_r3_api');
    const wire=new EventEmitter();
    wire.end=body=>{void (async()=>{
      const result=await postgrest(new Request(target.text+options.path,{method:'POST',headers:options.headers,body}));
      receive(Object.assign(Readable.from([Buffer.from(await result.arrayBuffer())]),{
        complete:true,statusCode:result.status,headers:Object.fromEntries(result.headers),
      }));
    })().catch(error=>{errors.push(error);wire.emit('error',error);});};
    return wire;
  }

  const qualify=createOwnerQualificationIngress({enabled:true,binding:qualificationBinding,auth:client.auth,
    trustedFingerprint:pin,openUnixRequest,clock,stagingCandidate:true,phaseOne:true,preparePrivateWorkspace:true,
    initial:{enabled:true,lookupSigningKey:()=>key,lookupKey:()=>key,async phaseOneRegistration(envelope,options,signal){
      signal.throwIfAborted();
      options.assertProofLive();
      const proof=await verifySecurityEnvelope('issue',options.handle,envelope,
        {enabled:true,binding:qualificationBinding,identity:options.identity,lookupKey:()=>key,clock});
      const intent=intents.get(proof.session_id);
      assert.equal(intent?.proofId,proof.proof_id);
      assert.equal(intent.state,'claimed');
      intent.state='registered';
      events.registered++;
    }},
  });
  const setup=createOwnerRpc({origin:target.setup,routine:ownerWorkspaceSetupRoutine,readCall:readOwnerSetupCall,
    readReply:(reply,call)=>readOwnerSetupReply(reply,call,true),profile:'goal_c_r3_api',stagingCandidate:true});
  const draftText=createOwnerRpc({origin:target.text,routines:ownerTextPolicies,profile:'goal_c_r3_api',stagingCandidate:true});

  async function inbound(request,origin){
    const url=new URL(request.url);
    assert.equal(url.origin,origin);
    const headers=['Host',url.host,'Authorization',request.headers.get('authorization')];
    const type=request.headers.get('content-type');
    if(type)headers.push('Content-Type',type);
    const raw=Buffer.from(await request.arrayBuffer());
    return Object.assign(Readable.from(raw.length?[raw]:[]),{method:request.method,url:url.pathname+url.search,
      complete:true,rawHeaders:headers});
  }
  async function receive(request,origin,rpc){
    const reply=await rpc.handle(await inbound(request,origin),{binding:binding(origin),
      peerFingerprint:pin,trustedFingerprint:pin,identity,signal:AbortSignal.timeout(4500),openUnixRequest});
    return Response.json(reply.json,{status:reply.status});
  }
  const mf=runtime({bindings:{...candidateBindings,...bindings},serviceBindings:{
    USERS_STAGING_AUTH:request=>auth.fetch(request),
    async USERS_STAGING_QUALIFICATION(request){
      const reply=await qualify(await inbound(request,target.qualification),pin,AbortSignal.timeout(4000));
      return new Response(null,{status:reply.status});
    },
    USERS_STAGING_SITE_SETUP:request=>receive(request,target.setup,setup),
    USERS_STAGING_DRAFT_TEXT:request=>receive(request,target.text,draftText),
    ...serviceBindings,
  },outboundService(request){
    events.external.push(new URL(request.url).origin);
    throw Error('unexpected external dispatch from Staging candidate');
  }});
  return {mf,auth,events,errors,setupActors,appliedActors,sites,setups,drafts,text};
}
