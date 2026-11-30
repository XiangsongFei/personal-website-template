// Shared publication command and offline transaction contract.
import {deny,exact,sha256,uuid} from '../business/protocol.mjs';
import {applyTextContent,emptyTextContent,textContent,textSections} from '../editor/resume-text.ts';
import {emptyDraft} from '../editor/draft.ts';
import {introductionText} from '../editor/introduction-dto.ts';
import type {PublishedPreview} from '../editor/resume-preview-source.ts';
import {parseSavedPreview,type SavedPreviewSnapshot} from '../editor/saved-preview.ts';

export type Revisions=Readonly<Record<string,number>>;
type Pointer={revision:number;snapshotId:string|null};
type Locale='zh'|'en';
type PublicText=Readonly<Record<Locale,{name:string;introduction:string}>>;
type Snapshot={id:string;siteId:string;saved:SavedPreviewSnapshot;publicText:PublicText};
type Event={id:string;siteId:string;revision:number;snapshotId:string|null;action:'publish'|'update'|'withdraw'|'republish'};
export type PublicationReceipt={siteId:string;requestId:string;digest:string;pointer:Pointer;changed:boolean};
type Scope={uid:string;sid:string;siteId:string};
export type PublicationCommand={requestId:string;publicationRevision:number}&(
  {action:'publish';expected:Revisions;snapshotId:string|null;snapshotBasis?:Revisions}|{action:'withdraw'});
export type PublicationAttempt={command:PublicationCommand;digest:string;scope:Scope};

export type PublicationTransaction={
  // All methods share one transaction, including the authority recheck and commit.
  // The adapter must lock qualification and site before returning any state.
  authorize(scope:Scope):Promise<boolean>;
  pointer():Promise<Pointer>;
  verifiedAddress():Promise<{siteId:string;origin:string}|null>;
  saved():Promise<unknown>;
  snapshot(id:string):Promise<Snapshot|null>;
  existingSnapshot(saved:SavedPreviewSnapshot):Promise<Snapshot|null>;
  receipt(uid:string,sid:string,requestId:string):Promise<PublicationReceipt|null>;
  persist(effects:{receipt:PublicationReceipt;snapshot?:Snapshot;event?:Event;outbox?:{event:Event;state:'pending'}}):Promise<void>;
};
type Repository={transaction<T>(siteId:string,run:(tx:PublicationTransaction)=>Promise<T>):Promise<T>};

export const publicationSections=['introduction',...textSections];
export const validRevision=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
export const publicationBasis=(snapshot:SavedPreviewSnapshot):Revisions=>Object.fromEntries([
  ['introduction',snapshot.introduction.revision],...snapshot.sections.map(row=>[row.section,row.revision]),
]);

export function publicationStatus(pointer:Pointer,saved:SavedPreviewSnapshot,active:Snapshot|null){
  if(!pointer.snapshotId)return pointer.revision?'withdrawn':'unpublished';
  if(!active||active.id!==pointer.snapshotId||active.siteId!==saved.siteId)return 'unavailable';
  return samePublicationBasis(publicationBasis(saved),publicationBasis(active.saved))?'published':'pending-update';
}

function verifiedOrigin(value:unknown):value is string {
  if(typeof value!=='string')return false;
  try { const url=new URL(value); return url.protocol==='https:'&&url.origin===value; }
  catch { return false; }
}

export function samePublicationBasis(first:Revisions,second:Revisions) {
  return publicationSections.every(key=>first[key]===second[key]);
}

function publicText(saved:SavedPreviewSnapshot):PublicText {
  const profile=applyTextContent(emptyDraft,'profile',saved.sections.find(row=>row.section==='profile')!.content).profile;
  const intro=introductionText(saved.introduction);
  // Until fields and attachments have an approved public exposure contract,
  // the anonymous DTO contains only these explicitly selected plain-text fields.
  return {zh:{name:profile.translations.zh.name,introduction:intro.zh},
    en:{name:profile.translations.en.name,introduction:intro.en}};
}

export async function readOwnerPublication(repo:Repository,scope:Scope):Promise<{
  status:ReturnType<typeof publicationStatus>;preview:PublishedPreview;
}> {
  return repo.transaction(scope.siteId,async tx=>{
    if(!await tx.authorize(scope))deny();
    const pointer=await tx.pointer();
    const saved=parseSavedPreview(await tx.saved());
    if(!saved||saved.siteId!==scope.siteId||!validRevision(pointer.revision)||
      (pointer.snapshotId!==null&&(!uuid(pointer.snapshotId)||pointer.revision===0)))
      return {status:'unavailable',preview:{state:'unavailable'}};
    const active=pointer.snapshotId?await tx.snapshot(pointer.snapshotId):null;
    const kept=active&&parseSavedPreview(active.saved);
    if(active&&(!kept||kept.siteId!==scope.siteId))return {status:'unavailable',preview:{state:'unavailable'}};
    const status=publicationStatus(pointer,saved,active);
    if(!await tx.authorize(scope))deny();
    if(status==='unavailable'||status==='withdrawn'||status==='unpublished')return {status,preview:{state:status}};
    if(!active||!kept)return {status:'unavailable',preview:{state:'unavailable'}};
    const draft={...emptyDraft,profile:{...emptyDraft.profile,translations:{
      zh:{...emptyDraft.profile.translations.zh,name:active.publicText.zh.name},
      en:{...emptyDraft.profile.translations.en,name:active.publicText.en.name},
    }}};
    const introduction={...kept.introduction,record:kept.introduction.record&&{
      ...kept.introduction.record,translations:{zh:active.publicText.zh.introduction,en:active.publicText.en.introduction},
    }};
    const snapshot={siteId:scope.siteId,introduction,sections:kept.sections.map(({section,revision})=>({
      siteId:scope.siteId,section,revision,content:section==='profile'?textContent(section,draft):emptyTextContent(section),
    }))};
    const preview:PublishedPreview={state:'ready',siteId:scope.siteId,publicationRevision:pointer.revision,snapshot};
    return {status,preview};
  });
}

export async function preparePublication(scope:Scope,value:unknown):Promise<PublicationAttempt>{
  if(!uuid(scope?.uid)||!uuid(scope.sid)||!uuid(scope.siteId))deny('INVALID_INPUT',400);
  const raw=value as PublicationCommand|null;
  if(raw?.action==='publish')exact(raw,['action','requestId','publicationRevision','expected','snapshotId',
    ...(raw.snapshotId===null?[]:['snapshotBasis'])]);
  else if(raw?.action==='withdraw')exact(raw,['action','requestId','publicationRevision']);
  else return deny('INVALID_INPUT',400);
  if(!uuid(raw.requestId)||!validRevision(raw.publicationRevision))deny('INVALID_INPUT',400);
  let command:PublicationCommand={action:'withdraw',requestId:raw.requestId,publicationRevision:raw.publicationRevision};
  if(raw.action==='publish'){
    if(raw.snapshotId!==null&&!uuid(raw.snapshotId))deny('INVALID_INPUT',400);
    const canonicalBasis=(input:unknown)=>{
      const value=exact(input,publicationSections);
      if(publicationSections.some(key=>!validRevision(value[key])))return deny('INVALID_INPUT',400) as never;
      return Object.fromEntries(publicationSections.map(key=>[key,value[key] as number]));
    };
    command={...command,action:'publish',expected:canonicalBasis(raw.expected),snapshotId:raw.snapshotId,
      ...(raw.snapshotId===null?{}:{snapshotBasis:canonicalBasis(raw.snapshotBasis)})};
  }
  const canonicalScope={uid:scope.uid,sid:scope.sid,siteId:scope.siteId};
  const digest=await sha256(new TextEncoder().encode(JSON.stringify({version:1,scope:canonicalScope,command})));
  return {command,digest,scope:canonicalScope};
}

export async function candidatePublication(repo:Repository,scope:Scope,input:unknown,readOnly=false) {
  const {command,digest,scope:subject}=await preparePublication(scope,input);
  return repo.transaction(subject.siteId,async tx=>{
    if(!await tx.authorize(subject))deny();
    const existing=await tx.receipt(subject.uid,subject.sid,command.requestId);
    if(existing){
      if(existing.siteId!==subject.siteId||existing.requestId!==command.requestId||existing.digest!==digest)
        deny('IDEMPOTENCY_CONFLICT',409);
      if(!await tx.authorize(subject))deny();
      return existing;
    }
    if(readOnly)return null;
    const current=await tx.pointer();
    if(!validRevision(current.revision)||(current.snapshotId!==null&&!uuid(current.snapshotId)))deny('PUBLICATION_UNAVAILABLE',503);
    if(current.revision!==command.publicationRevision)deny('VERSION_CONFLICT',409);
    let id:string|null=null, snapshot:Snapshot|undefined;
    if(command.action==='publish'){
      const address=await tx.verifiedAddress();
      if(address?.siteId!==subject.siteId||!verifiedOrigin(address.origin))deny('PUBLIC_ADDRESS_UNAVAILABLE',409);
      const saved=parseSavedPreview(await tx.saved());
      if(!saved||saved.siteId!==subject.siteId)return deny('INCOMPLETE_DRAFT',503);
      if(!samePublicationBasis(publicationBasis(saved),command.expected))deny('VERSION_CONFLICT',409);
      const previous=command.snapshotId===null?await tx.existingSnapshot(saved):await tx.snapshot(command.snapshotId);
      if(previous){
        const previousSaved=parseSavedPreview(previous.saved);
        if(!previousSaved||previousSaved.siteId!==subject.siteId||previous.siteId!==subject.siteId||!uuid(previous.id)||
          (command.snapshotId!==null&&previous.id!==command.snapshotId)||
          !samePublicationBasis(publicationBasis(previousSaved),command.snapshotBasis??publicationBasis(saved)))deny();
        id=previous.id;
      }else if(command.snapshotId!==null)deny();
      else snapshot={id:id=crypto.randomUUID(),siteId:subject.siteId,saved,publicText:publicText(saved)};
    }
    const changed=current.snapshotId!==id;
    const next=changed?{revision:current.revision+1,snapshotId:id}:current;
    if(!validRevision(next.revision))deny('REVISION_EXHAUSTED',409);
    const receipt={siteId:subject.siteId,requestId:command.requestId,digest,pointer:next,changed};
    const event:Event|undefined=changed?{id:command.requestId,siteId:subject.siteId,revision:next.revision,snapshotId:id,
      action:id===null?'withdraw':current.snapshotId?'update':current.revision?'republish':'publish'}:undefined;
    await tx.persist({receipt,snapshot,event,outbox:event&&{event,state:'pending'}});
    if(!await tx.authorize(subject))deny();
    return receipt;
  });
}

export async function reconcilePublication(repo:Repository,scope:Scope,command:unknown) {
  // A missing observation stays UNKNOWN. This path never sends a replacement command.
  const receipt=await candidatePublication(repo,scope,command,true);
  return receipt?{state:'confirmed',receipt} as const:{state:'unknown'} as const;
}

export type VerifiedPublicAddress = {
  origin:string;siteId:string;pointer:Pointer;snapshot:Snapshot|null;
};

export async function anonymousPublication(request:Request,enabled:boolean,
  readCurrentVerifiedAddress:(origin:string)=>Promise<VerifiedPublicAddress|null>) {
  const headers={'Cache-Control':'no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  const absent=()=>new Response(null,{status:404,headers});
  const url=new URL(request.url);
  if(!enabled||request.method!=='GET'||url.protocol!=='https:'||url.pathname!=='/'||url.search)return absent();
  try{
    const current=await readCurrentVerifiedAddress(url.origin);
    if(!current||current.origin!==url.origin||!current.pointer.snapshotId||
      current.snapshot?.id!==current.pointer.snapshotId||current.snapshot.siteId!==current.siteId)return absent();
    const {zh,en}=current.snapshot.publicText;
    return Response.json({zh:{name:zh.name,introduction:zh.introduction},en:{name:en.name,introduction:en.introduction}},{headers});
  }catch{return new Response(null,{status:503,headers});}
}
