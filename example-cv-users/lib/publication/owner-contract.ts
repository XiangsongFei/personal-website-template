import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {introductionText} from '../editor/introduction-dto.ts';
import {introductionSnapshot} from '../business/introduction-service.mjs';
import {resumeTextSnapshot} from '../business/resume-text-service.ts';
import {emptyDraft} from '../editor/draft.ts';
import {emptyTextContent,textContent,textSections} from '../editor/resume-text.ts';
import {parseSavedPreview} from '../editor/saved-preview.ts';
import type {PublishedPreview} from '../editor/resume-preview-source.ts';
import {publicationSections,samePublicationBasis,validRevision,type PublicationAttempt,type PublicationReceipt,type Revisions} from './transaction.ts';

type Material={introduction:unknown;profile:unknown};
type Review=Record<'zh'|'en',{name:string;introduction:string}>;

export type OwnerPublication={
  status:'unpublished'|'published'|'pending-update'|'withdrawn';
  siteId:string;
  revision:number;
  verifiedOrigin:string|null;
  savedBasis:Revisions;
  review:Review;
  preview:PublishedPreview;
};
type WireStatus={siteId:string;revision:number;snapshotId:string|null;savedBasis:unknown;verifiedOrigin:string|null;
  review:Material; pinned:null|{basis:unknown;legacyIntroductionRevision?:number;material:Material}};
type WireReceipt={site_id:string;requestId:string;digest:string;pointer:{revision:number;snapshotId:string|null};changed:boolean};

function malformed():never { throw new BusinessError('PUBLICATION_RESPONSE_INVALID',503); }

function parseBasis(value:unknown):Revisions {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==publicationSections.length)return malformed();
  const basis=value as Record<string,unknown>;
  return Object.fromEntries(publicationSections.map(section=>{
    const revision=basis[section];
    return validRevision(revision)?[section,revision]:malformed();
  }));
}

function projectText(material:Material,basis:Revisions,siteId:string,legacy=false){
  if(!material?.introduction||typeof material.introduction!=='object')return malformed();
  const introduction=introductionSnapshot({...material.introduction,site_id:siteId,
    section_revision:basis.introduction,draft_revision:basis.introduction},siteId);
  let profile=emptyDraft.profile;
  const profileRow=material.profile as {revision?:number;content?:unknown}|null;
  if(legacy){
    if(profileRow!==null)return malformed();
  }else{
    if(!profileRow||profileRow.revision!==basis.profile)return malformed();
    const current=resumeTextSnapshot({siteId,section:'profile',...profileRow},siteId,'profile').content as typeof profile;
    profile={...profile,translations:{
      zh:{...profile.translations.zh,name:current.translations.zh.name},
      en:{...profile.translations.en,name:current.translations.en.name},
    }};
  }
  return {profile,introduction:{...introduction,state:'ready' as const}};
}

export function parseOwnerPublication(raw:unknown,siteId:string):OwnerPublication {
  try{
    const row=exact(raw,['siteId','revision','snapshotId','savedBasis','verifiedOrigin','pinned','review']) as WireStatus;
    const {revision,snapshotId,verifiedOrigin,pinned}=row;
    if(siteId!==row.siteId||!validRevision(revision)||
      (snapshotId!==null&&(!uuid(snapshotId)||revision===0))||
      (verifiedOrigin!==null&&!/^https:\/\/[a-z][a-z\d-]{1,46}[a-z\d]\.sites\.example\.test$/.test(verifiedOrigin)))return malformed();
    const savedBasis=parseBasis(row.savedBasis);
    const proposal=projectText(row.review,savedBasis,siteId);
    const summary=introductionText(proposal.introduction);
    const review={zh:{name:proposal.profile.translations.zh.name,introduction:summary.zh},
      en:{name:proposal.profile.translations.en.name,introduction:summary.en}};
    if(snapshotId===null){
      if(pinned!==null)return malformed();
      const status=revision===0?'unpublished':'withdrawn';
      return {siteId,revision,verifiedOrigin,savedBasis,review,status,preview:{state:status}};
    }
    if(!pinned)return malformed();
    let kept:Revisions;
    if(pinned.basis===null){
      if(!validRevision(pinned.legacyIntroductionRevision))return malformed();
      kept={...Object.fromEntries(textSections.map(key=>[key,0])),introduction:pinned.legacyIntroductionRevision};
    }else kept=parseBasis(pinned.basis);
    const {profile,introduction:intro}=projectText(pinned.material,kept,siteId,pinned.basis===null);
    const snapshot=parseSavedPreview({siteId,introduction:intro,sections:textSections.map(section=>({
      siteId,section,revision:kept[section],
      content:section==='profile'?textContent(section,{...emptyDraft,profile}):emptyTextContent(section),
    }))});
    if(!snapshot)return malformed();
    return {siteId,revision,verifiedOrigin,savedBasis,review,status:samePublicationBasis(savedBasis,kept)?'published':'pending-update',
      preview:{state:'ready',siteId,publicationRevision:revision,snapshot}};
  }catch{return malformed();}
}

export function parsePublicationReceipt(raw:unknown,attempt:PublicationAttempt,lookup:boolean):
  {state:'unknown'}|{state:'confirmed';receipt:PublicationReceipt} {
  const {command,scope,digest}=attempt;
  if(lookup&&(raw as {state?:unknown})?.state==='unknown')return {state:'unknown'};
  try{
    const answer=exact(raw,['state','receipt']);
    const row=exact(answer.receipt,['site_id','requestId','digest','pointer','changed']) as WireReceipt;
    exact(row.pointer,['revision','snapshotId']);
    const {pointer}=row;
    if(answer.state!=='confirmed'||row.site_id!==scope.siteId||row.requestId!==command.requestId||row.digest!==digest||
      typeof row.changed!=='boolean'||!validRevision(pointer.revision)||
      pointer.revision!==command.publicationRevision+Number(row.changed)||
      (command.action==='withdraw'?pointer.snapshotId!==null:
        !uuid(pointer.snapshotId)||(command.snapshotId!==null&&pointer.snapshotId!==command.snapshotId)))
      return deny('COMMIT_UNKNOWN',503);
    return {state:'confirmed',receipt:{siteId:scope.siteId,requestId:row.requestId,digest,changed:row.changed,pointer}};
  }catch{return deny('COMMIT_UNKNOWN',503);}
}
