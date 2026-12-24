// No listener for visitor hosts. The same isolated Worker handles both owner and public requests.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {introductionSnapshot} from '../../lib/business/introduction-service.mjs';
import {parseVersionMaterial} from '../../lib/editor/site-version-persistence.ts';
import {rehearsalOrigin} from '../../lib/publication/text-review.ts';
import {TEST_ORIGIN} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';
import {introductionRuntime} from './introduction-rpc.mjs';

const conflict=()=>Response.json({code:'PT409'},{status:409});
const denied=()=>Response.json({code:'42501'},{status:403});
const invalid=()=>Response.json({code:'22023'},{status:400});
const unknown=()=>Response.json({state:'unknown'});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function rehearsal(origin=TEST_ORIGIN){
  const addresses=new Map(),accounts=new Map(),admissions=new Map();
  const fixture=await introductionRuntime({origin,receiptRecovery:true,combinedText:true,makeRuntime:options=>
    runtime({...options,bindings:{...options.bindings,USERS_J5_METADATA_MODE:'candidate',USERS_AI_MODE:'mock',
      USERS_J6_OWNER_MODE:'text-rehearsal',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
      serviceBindings:{...options.serviceBindings,USERS_J6_OWNER_RPC:release,USERS_J6_PUBLIC_RELEASE:visitor,
        USERS_J5_METADATA_RPC:metadata,USERS_AI_ADMISSION:ai}})});
  for(const [uid,site] of fixture.sites)accounts.set(uid,{
    siteId:site.site_id,revision:0,slug:null,current:null,sourceVersionId:null,publishedAt:null,
    appearance:{siteId:site.site_id,revision:0,appearance:null},contact:false,links:false,
    versions:new Map(),receipts:new Map(),settings:new Map(),
  });
  function owner(request,target){
    const actor=fixture.auth.principal(request);
    const state=accounts.get(actor?.id);
    return state&&state.siteId===target&&!fixture.controls.denied.has(actor.id)?{actor,state}:null;
  }
  async function ai(request){
    const actor=fixture.auth.principal(request);
    if(!actor||!accounts.has(actor.id)||fixture.controls.denied.has(actor.id))return denied();
    const {action,args}=await request.json();
    const key=actor.sid+':'+args.requestId;
    const prior=admissions.get(key);
    if(prior&&prior.fingerprint!==args.fingerprint)return Response.json({state:'conflict'});
    if(action==='receipt')return Response.json({state:prior?.state??'unknown',requestId:args.requestId});
    if(action==='reserve'&&!prior){
      if(args.binding&&args.binding.siteId!==accounts.get(actor.id).siteId)return denied();
      const permit=randomUUID();
      admissions.set(key,{state:'pending',fingerprint:args.fingerprint,permit});
      return Response.json({state:'reserved',permit});
    }
    if(action==='finish'&&prior?.state==='pending'&&prior.permit===args.permit){
      prior.state=args.state;
      return Response.json({state:'settled'});
    }
    return denied();
  }
  async function metadata(request){
    const {target,action,command}=await request.json();
    const context=owner(request,target);
    if(!context)return denied();
    const {actor,state}=context;
    if(new URL(request.url).pathname!=='/rpc/j5_owner_appearance')return denied();
    if(action==='read')return Response.json(state.appearance);
    const key=actor.sid+':'+command.requestId;
    const previous=state.settings.get(key);
    if(previous)return previous.digest===digest(command)?Response.json(previous.answer):conflict();
    if(action==='receipt')return unknown();
    if(action!=='save'||command.expectedRevision!==state.appearance.revision)return conflict();
    state.appearance={siteId:target,revision:state.appearance.revision+1,appearance:command.appearance};
    const answer={state:'saved',requestId:command.requestId,snapshot:state.appearance};
    state.settings.set(key,{digest:digest(command),answer});
    return Response.json(answer);
  }
  function version({actor,state},visibility){
    const site=fixture.sites.get(actor.id);
    const siteId=state.siteId;
    const draft=site.draft_revisions.at(-1).payload;
    const intro=introductionSnapshot({...draft,site_id:siteId,section_revision:site.draft_revision,
      draft_revision:site.draft_revision},siteId);
    const rows=fixture.textFixture.previewSections(siteId);
    const basis={siteId,introduction:intro.revision,sections:{},appearance:state.appearance.revision,files:0,methodPairs:0};
    const material={introduction:{schema_version:1,entries:intro.record?[intro.record]:[]},
      sections:{},appearance:state.appearance.appearance,files:[],methodPairs:[]};
    for(const {section,revision,content} of rows){
      const include=section!=='links'&&section!=='contact'||visibility[section];
      basis.sections[section]=include?revision:0;
      material.sections[section]=include?content:null;
    }
    const snapshot=structuredClone({basis,material});
    parseVersionMaterial(snapshot,siteId);
    return snapshot;
  }
  async function release(request){
    assert.equal(request.url,'https://users.j6-owner-release.example.invalid/rpc/j6_owner_release');
    const {target,view_key:view,command}=await request.json();
    const context=owner(request,target);
    if(!context)return denied();
    const {actor,state}=context;
    const {siteId,revision,current,slug,publishedAt,sourceVersionId,contact,links}=state;
    const status={siteId,revision,snapshotId:current?.snapshotId??null,sourceVersionId,
      verifiedOrigin:slug?rehearsalOrigin(slug):null};
    if(view==='status')return Response.json(status);
    if(view==='details')return Response.json({status,slug,publishedAt,contact,links,
      pendingChanges:!!current&&digest(current.snapshot.basis)!==digest(version(context,state).basis)});
    // No await between checking ownership, revisions, uniqueness and committing the pointer.
    if(view==='review'){
      const origin=rehearsalOrigin(command.slug);
      if(!origin)return invalid();
      if(command.revision!==revision||(slug&&command.slug!==slug)||
        (addresses.has(origin)&&addresses.get(origin)!==state))return conflict();
      const snapshot=version(context,command);
      const profile=snapshot.material.sections.profile?.translations;
      if(!profile?.zh.name.trim()&&!profile?.en.name.trim())return invalid();
      const versionId=randomUUID();
      state.versions.set(versionId,{sid:actor.sid,revision,origin,snapshot,options:command});
      return Response.json({versionId,revision,origin,snapshot});
    }
    const key=command.requestId;
    const hash=digest([actor.id,actor.sid,siteId,command]);
    const prior=state.receipts.get(key);
    if(prior)return prior.receipt.digest===hash?Response.json(prior):conflict();
    if(view==='receipt')return unknown();
    if(view!=='submit'||command.publicationRevision!==revision)return conflict();
    if(command.action==='publish'){
      const next=state.versions.get(command.sourceVersionId);
      if(!next||next.sid!==actor.sid)return denied();
      if(next.revision!==revision||digest(next.snapshot.basis)!==digest(version(context,next.options).basis)||
        (addresses.has(next.origin)&&addresses.get(next.origin)!==state))return conflict();
      if(current&&digest(current.snapshot)===digest(next.snapshot)&&
        contact===next.options.contact&&links===next.options.links)return conflict();
      state.slug=next.options.slug;
      state.contact=next.options.contact;
      state.links=next.options.links;
      state.sourceVersionId=command.sourceVersionId;
      state.current={siteId,origin:next.origin,snapshotId:randomUUID(),publicationRevision:revision+1,
        snapshot:structuredClone(next.snapshot),references:[]};
      state.publishedAt=new Date().toISOString();
      addresses.set(next.origin,state);
    }else if(command.action==='withdraw'&&current){
      state.current=null;
      state.sourceVersionId=null;
    }else return conflict();
    state.revision++;
    const answer={state:'confirmed',receipt:{site_id:siteId,requestId:key,digest:hash,changed:true,
      pointer:{revision:state.revision,snapshotId:state.current?.snapshotId??null}}};
    state.receipts.set(key,answer);
    return Response.json(answer);
  }
  async function visitor(request){
    assert.equal(request.headers.has('cookie'),false);
    assert.equal(request.headers.has('authorization'),false);
    const {hostname}=await request.json();
    const current=addresses.get('https://'+hostname)?.current;
    return current?Response.json(current):new Response(null,{status:404});
  }
  return {...fixture,accounts,admissions};
}
