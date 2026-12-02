// Fixture-only authority and native-shaped RPC. All writes stay in memory.
import assert from 'node:assert/strict';
import {realAuthority,TEST_KEY,TEST_ORIGIN} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';
import {exampleDraft} from '../../lib/publication/model.ts';
import {emptyTextContent} from '../../lib/editor/resume-text.ts';
import {candidatePublication,publicationBasis,reconcilePublication} from '../../lib/publication/transaction.ts';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {privateAssetsFixture} from './private-assets.mjs';
import {BusinessError} from '../../lib/business/protocol.mjs';
import {initialTextPublication,planTextPublication,readTextPublicationOperation} from '../../lib/business/text-publication.mjs';

const empty=()=>({pointer:{revision:0,snapshotId:null},snapshots:[],events:[],outbox:[],receipts:[]});
const failure=(code,status)=>Response.json({code},{status});
const at=revision=>new Date(Date.UTC(2026,10,28,10,15,revision)).toISOString();

function wireMaterial(saved){
  const profile=structuredClone(saved.sections.find(row=>row.section==='profile'));
  if(profile.revision)profile.content.translations.en.avatarLabel='Non-public field';
  else profile.content=null;
  return {introduction:{schema_version:1,entries:saved.introduction.record?[saved.introduction.record]:[]},
    profile:{revision:profile.revision,content:profile.content}};
}

export async function publicationFixture({origin=TEST_ORIGIN,makeRuntime=runtime,history=true,publicRead=true,combined=false,
  fresh=false,assetAccess=combined,seedDraft,adaptPublication,onLogin,onRequest=()=>{},clock=()=>Date.now(),sessionLifetime=Infinity}={}){
  const auth=await realAuthority({now:clock,sessionLifetime});
  const siteA=crypto.randomUUID(),siteB=crypto.randomUUID();
  const sites=new Map([[auth.ids.A,siteA],[auth.ids.B,siteB]]);
  const domains=new Map([['alice.sites.example.test',siteA],['bob.sites.example.test',siteB]]);
  const drafts=new Map([...sites.values()].map(site=>{
    const item=exampleDraft(1);
    item.siteId=site;
    item.introduction.siteId=site;
    if(site===siteB)item.introduction.record.translations.en='Independent Bob publication';
    for(const section of item.sections)section.siteId=site;
    seedDraft?.(item);
    return [site,item];
  }));
  const introductions=new Map();
  if(fresh){
    for(const [uid,siteId] of sites){
      const draft=drafts.get(siteId);
      draft.introduction={state:'ready',siteId,revision:0,record:null};
      draft.sections=draft.sections.map(row=>({...row,revision:0,content:emptyTextContent(row.section)}));
      introductions.set(siteId,await initialTextPublication({site_id:siteId,owner_uid:uid,
        payload:{schema_version:1,entries:[]}}));
    }
  }
  const draft=drafts.get(siteA);
  const basis=publicationBasis(draft);
  const nativeHits=[],historyHits=[],publicHits=[],pointers=new Map(),committed=new Map(),tails=new Map();
  const controls={deny:false,corrupt:false,lose:false,hideSite:false,badStatus:false,failAfterWrite:false,
    historyDenied:false,publicationClosed:false,publicDisabled:false,publicMalformed:false,deniedSubjects:new Set(),qualificationExpiry:new Map(),
    baseDenied:new Set(),historyDeniedSubjects:new Set(),historyPageSize:0};
  const qualified=uid=>!controls.deny&&!controls.deniedSubjects.has(uid)&&clock()<(controls.qualificationExpiry.get(uid)??Infinity);
  const repo={
    async transaction(siteId,run){
      const previous=tails.get(siteId);
      let free;
      tails.set(siteId,new Promise(resolve=>{free=resolve;}));
      await previous;
      try{
        const staged=structuredClone(committed.get(siteId)??empty());
        const tx={
          authorize:async scope=>sites.get(scope.uid)===scope.siteId&&qualified(scope.uid),
          pointer:async()=>staged.pointer,
          verifiedAddress:async()=>({siteId,origin:'https://'+[...domains].find(([,site])=>site===siteId)[0]}),
          saved:async()=>structuredClone(drafts.get(siteId)),
          snapshot:async id=>staged.snapshots.find(item=>item.id===id)??null,
          existingSnapshot:async saved=>staged.snapshots.find(item=>JSON.stringify(item.saved)===JSON.stringify(saved))??null,
          receipt:async (uid,sid,id)=>staged.receipts.find(item=>item.requestId===id)?.receipt??null,
          async persist({receipt,snapshot,event,outbox}){
            staged.receipts.push({requestId:receipt.requestId,receipt});
            staged.pointer=receipt.pointer;
            if(snapshot)staged.snapshots.push(snapshot);
            if(event){staged.events.push(event);staged.outbox.push(outbox);}
            if(controls.failAfterWrite)throw Error('injected before commit');
          },
        };
        const result=await run(tx);
        committed.set(siteId,staged);
        pointers.set(siteId,staged.pointer);
        return result;
      }finally{free();}
    },
  };
  const state=site=>structuredClone(committed.get(site)??empty());

  function historySource(site,activity){
    const events=state(site).events;
    return events.flatMap(event=>{
      const first=events.find(row=>row.snapshotId!==null&&row.snapshotId===event.snapshotId);
      if(activity)return [{
        id:'publication-event:'+event.revision,section:'publication',at:at(event.revision),revision:event.revision,
        action:event.action==='update'?'update-publication':event.action==='withdraw'?'unpublish':event.action,
        ...(first?{versionId:'publication:'+first.revision}:{}),
      }];
      if(first?.revision===event.revision)return [{id:'publication:'+event.revision,section:'publication',
        at:at(event.revision),number:event.revision,kind:'published'}];
      return [];
    }).reverse();
  }
  const texts=combined?createResumeTextRpc(auth,sites,undefined,[...drafts.values()].flatMap(row=>row.sections)):null;
  const assets=assetAccess?privateAssetsFixture({auth,accounts:[auth.ids.A,auth.ids.B],siteIds:[siteA,siteB],
    projectIdsFor:site=>texts.projectIds(site)}):null;
  const base={USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
    USERS_INTRODUCTION_MODE:'synthetic',USERS_PUBLICATION_MODE:'candidate',
    ...(history?{USERS_HISTORY_MODE:'synthetic',USERS_PUBLICATION_HISTORY_MODE:'candidate'}:{}),
    ...(publicRead?{USERS_PUBLICATION_PUBLIC_MODE:'candidate'}:{}),
    ...(combined?{USERS_RESUME_TEXT_MODE:'synthetic'}:{}),
    ...(assets?{USERS_PRIVATE_ASSETS_MODE:'candidate'}:{})};
  const serviceBindings={
    USERS_INTRODUCTION_RPC:async request=>{
      onRequest('site',request);
      const subject=auth.principal(request);
      assert.ok(subject);
      if(controls.baseDenied.has(subject.id))return failure('42501',403);
      const name=new URL(request.url).pathname.slice('/rpc/'.length);
      const siteId=sites.get(subject.id),draft=drafts.get(siteId);
      if(name==='get_my_site'){
        const site=controls.hideSite?null:{id:siteId,draft_revision:draft.introduction.revision};
        return Response.json({schema_version:1,site,capabilities:{read:true,edit:false,publish:false}});
      }
      if(name==='read_introduction'&&!fresh){
        const {record,revision}=draft.introduction;
        return Response.json({schema_version:1,entries:record?[record]:[],site_id:siteId,section_revision:revision,draft_revision:revision});
      }
      assert.ok(fresh);
      const args=await request.json();
      if(args.target!==siteId)return failure('42501',403);
      const stored=introductions.get(siteId);
      if(name==='read_introduction')return Response.json({...stored.draft_revisions.at(-1).payload,site_id:siteId,
        section_revision:stored.draft_revision,draft_revision:stored.draft_revision});
      const who={uid:subject.id,sid:subject.sid};
      if(name==='read_text_publication_operation'){
        onRequest('nativeLookup',request);
        const result=await readTextPublicationOperation(stored,who,'save_text_draft',args.input);
        return Response.json(result.status==='succeeded'?{status:'succeeded',result:result.result}:{status:'not_observed'});
      }
      assert.equal(name,'save_text_draft');
      onRequest('nativeSave',request);
      const {next,result}=await planTextPublication(stored,who,name,args.input,{now:1});
      introductions.set(siteId,next);
      draft.introduction={state:'ready',siteId,revision:next.draft_revision,record:next.draft_revisions.at(-1).payload.entries[0]};
      return Response.json(result);
    },
    ...(combined?{
      USERS_RESUME_TEXT_RPC:async request=>{
        onRequest('text',request);
        const save=new URL(request.url).pathname==='/rpc/save_resume_text';
        if(save)onRequest('nativeSave',request);
        const result=await texts.rpc(request);
        if(save&&result.ok){
          const {snapshot}=await result.clone().json();
          const draft=drafts.get(snapshot.siteId);
          draft.sections=draft.sections.map(row=>row.section===snapshot.section?snapshot:row);
        }
        return result;
      },
    }:{}),
    ...(assets?{USERS_PRIVATE_ASSETS:request=>{onRequest('files',request);return assets.handle(request);}}:{}),
    USERS_PUBLICATION_RPC:async request=>{
      onRequest('publication',request);
      assert.equal(request.url,'https://users.publication.example.invalid/rpc/s411_owner_publication');
      assert.equal(request.headers.has('Cookie'),false);
      const subject=auth.principal(request);
      assert.ok(subject);
      const {target,view_key:view,command}=await request.json();
      assert.equal(target,sites.get(subject.id));
      nativeHits.push({target,view,requestId:command?.requestId});
      if(view==='submit')onRequest('nativeMutation',request);
      if(view==='receipt')onRequest('nativeLookup',request);
      if(controls.publicationClosed)return failure('PT503',503);
      if(!qualified(subject.id))return failure('42501',403);
      if(view==='status'){
        assert.equal(command,null);
        if(controls.badStatus)return Response.json({siteId:target,revision:0});
        const {pointer,snapshots}=state(target);
        const saved=drafts.get(target);
        const pinned=snapshots.find(item=>item.id===pointer.snapshotId);
        return Response.json({siteId:target,...pointer,savedBasis:publicationBasis(saved),
          verifiedOrigin:'https://'+[...domains].find(([,site])=>site===target)[0],
          review:wireMaterial(saved),pinned:pinned?{basis:publicationBasis(pinned.saved),material:wireMaterial(pinned.saved)}:null});
      }
      const scope={siteId:target,uid:subject.id,sid:subject.sid};
      try{
        const result=view==='receipt'?await reconcilePublication(repo,scope,command):
          {state:'confirmed',receipt:await candidatePublication(repo,scope,command)};
        if(result.state==='unknown')return Response.json(result);
        if(controls.lose){controls.lose=false;return failure('TRANSPORT_LOST',503);}
        const {siteId,...row}=result.receipt;
        return Response.json({state:'confirmed',receipt:{...row,site_id:siteId,...(controls.corrupt?{digest:'incorrect'}:{})}});
      }catch(error){
        if(error instanceof BusinessError)return failure({400:'22023',403:'42501',409:'PT409'}[error.status],error.status);
        return failure('INJECTED_ROLLBACK',503);
      }
    },
    ...(history?{USERS_HISTORY_RPC:async request=>{
      onRequest('history',request);
      assert.equal(new URL(request.url).pathname,'/rpc/s410_read_history');
      const subject=auth.principal(request);
      if(!subject||controls.historyDenied||controls.historyDeniedSubjects.has(subject.id)||controls.baseDenied.has(subject.id))
        return failure('42501',403);
      const site=sites.get(subject.id);
      const {view_key:view,args}=await request.json();
      assert.equal(args.include_publication,'yes');
      historyHits.push({site,view,args});
      if(view==='version'){
        const version=historySource(site,false).find(item=>item.id===args.id);
        if(!version)return failure('42501',403);
        const {events,snapshots}=state(site);
        const snapshot=snapshots.find(item=>item.id===events.find(event=>event.revision===version.number)?.snapshotId);
        return Response.json({version,content:snapshot.publicText,current:null});
      }
      const items=historySource(site,view==='activity').filter(item=>
        (!args.section||args.section===item.section)&&(!args.action||args.action===item.action));
      if(controls.historyPageSize&&args.section==='publication'){
        const cursor='publication-fixture-next';
        const pageSize=controls.historyPageSize;
        if(args.cursor&&args.cursor!==cursor)return failure('22023',400);
        return Response.json(args.cursor?{items:items.slice(pageSize),next:null}:
          {items:items.slice(0,pageSize),next:items.length>pageSize?cursor:null});
      }
      return Response.json({items,next:null});
    }}:{}),
    ...(publicRead?{USERS_PUBLICATION_PUBLIC_RPC:async request=>{
      onRequest('public-rpc',request);
      assert.equal(request.url,'https://users.public-projection.example.invalid/rpc/s411_public_snapshot');
      for(const name of ['Cookie','Authorization','If-None-Match','If-Modified-Since'])assert.equal(request.headers.has(name),false);
      const {hostname}=await request.json();
      publicHits.push(hostname);
      if(controls.publicDisabled||!domains.has(hostname))return failure('PT404',404);
      if(controls.publicMalformed)return Response.json({wrong:'scope'});
      const {pointer,snapshots}=state(domains.get(hostname));
      const active=snapshots.find(item=>item.id===pointer.snapshotId);
      return active?Response.json({...active.publicText,internal:'filtered'},
        {headers:{'Cache-Control':'public','Set-Cookie':'discarded=true','ETag':'"discarded"'}}):failure('PT404',404);
    }}:{}),
  };
  if(adaptPublication){
    const binding=adaptPublication({owner:serviceBindings.USERS_PUBLICATION_RPC,
      publicSnapshot:serviceBindings.USERS_PUBLICATION_PUBLIC_RPC,state});
    serviceBindings.USERS_PUBLICATION_RPC=binding.owner;
    serviceBindings.USERS_PUBLICATION_PUBLIC_RPC=binding.publicSnapshot;
  }
  const miniflare=makeRuntime({bindings:base,serviceBindings,async outboundService(request){
    onRequest('auth',request);
    if(!onLogin||!request.url.endsWith('/token?grant_type=password'))return auth.fetch(request);
    const {email}=await request.clone().json();
    const response=await auth.fetch(request);
    if(response.ok)onLogin(email,await response.clone().json());
    return response;
  }});
  return {miniflare,auth,siteA,siteB,draft,drafts,basis,nativeHits,historyHits,publicHits,pointers,state,controls,domains,assets,texts};
}
