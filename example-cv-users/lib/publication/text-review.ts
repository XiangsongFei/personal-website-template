import {pilotOrigin} from './pilot-host.ts';
import type {LinksDraft} from '../editor/site-links.ts';
import {deny,exact,uuid} from '../business/protocol.mjs';
import {parseVersionMaterial} from '../editor/site-version-persistence.ts';
import {validSiteSlug} from '../site/model.ts';
import {j6OwnerPath,type FullPublicationStatus,type FullPublicationCommand} from './j6-release-contract.ts';
import {readReleaseReply} from './owner-site-release-contract.ts';
import {normalizeSlug,publicAddress,publicationNotice,reservation,type PublicConsent,type PublicRoute,type Reservation} from './workspace-site.ts';

export const addressPath=j6OwnerPath+'/address';
export const textReviewPath=j6OwnerPath+'/review';
export function rehearsalOrigin(slug:string){
  return validSiteSlug(slug)&&!slug.startsWith('xn--')?'https://'+slug+'.sites.example.test':null;
}
// Host must come from verified server configuration, never the request.
export function reviewOrigin(slug:string, verifiedHost?:string){
  return verifiedHost===undefined?rehearsalOrigin(slug):pilotOrigin(slug,verifiedHost);
}
export type Visibility={contact:boolean;links:boolean;email?:boolean};
export type TextStatus=FullPublicationStatus&Visibility&{
  reservation?:Reservation;publishing?:boolean;slug:string|null;publishedAt:string|null;changedAt?:string|null;pendingChanges:boolean;
  selfPublish?:boolean;address?:string|null;releaseInfo?:import('./address-release').ReleaseStatus;
};
export type TextReview=Pick<ReturnType<typeof parseVersionMaterial>,'text'|'appearance'>&{
  versionId:string;revision:number;origin:string;
  expiresAt?:string;routeState?:PublicRoute;
};
export type TextCommand=FullPublicationCommand&{confirmation?:PublicConsent};
export type ReleasePointer={revision:number;snapshotId:string|null};

export function readReviewInput(raw:unknown,target:string,persistent=false,selfPublish=false){
  const formal=selfPublish&&!!raw&&typeof raw==='object'&&Object.hasOwn(raw,'purpose');
  const {siteId,slug,contact,links,email,revision,purpose}=exact(raw,
    ['siteId','slug','contact','links','revision',...(persistent?['email']:[]),...(formal?['purpose']:[])]);
  if(persistent&&typeof email!=='boolean')return deny('INVALID_INPUT',400);
  if(siteId!==target)return deny('BUSINESS_DENIED',403);
  if(typeof slug!=='string'||!rehearsalOrigin(slug)||typeof links!=='boolean'||typeof contact!=='boolean'||
    !Number.isSafeInteger(revision)||revision<0||formal&&(purpose!==publicationNotice||normalizeSlug(slug)!==slug))
    return deny('INVALID_INPUT',400);
  return {slug,contact,links,revision,...(persistent?{email}:{}),...(formal?{purpose:publicationNotice}:{})};
}

// The legacy release contract intentionally accepts host-only URLs. Validate
// both production shapes here without broadening it for other callers.
export function readSelfStatus(raw:unknown,target:string):FullPublicationStatus{
  const row=exact(raw,['siteId','revision','snapshotId','sourceVersionId','verifiedOrigin']);
  const {siteId,revision,snapshotId,sourceVersionId,verifiedOrigin}=row;
  const label=typeof verifiedOrigin==='string'&&
    (/^https:\/\/([a-z0-9-]+)\.sites\.example-cv\.com$/.exec(verifiedOrigin)?.[1]??
      /^https:\/\/sites\.example-cv\.com\/([a-z0-9-]+)$/.exec(verifiedOrigin)?.[1]);
  if(siteId!==target||!uuid(siteId)||!Number.isSafeInteger(revision)||revision<0||
     (snapshotId===null?sourceVersionId!==null:!uuid(snapshotId)||!uuid(sourceVersionId)||revision===0)||
     (revision===0?verifiedOrigin!==null:!label||
       ![publicAddress(label,'verified'),publicAddress(label,'reserved')].includes(verifiedOrigin)))
    throw Error('INVALID_PUBLIC_STATUS');
  return row;
}

export function readTextStatus(raw:unknown,target:string,persistent=false,verifiedHost?:string,owned?:Reservation):TextStatus{
  const {status,slug,contact,links,email,publishedAt,pendingChanges,changedAt}=exact(raw,
    ['status','slug','contact','links','publishedAt','pendingChanges',...(persistent?['changedAt','email']:[])]);
  if(persistent&&typeof email!=='boolean')throw Error('INVALID_VISIBILITY');
  if(persistent&&(status?.revision===0?changedAt!==null:
    typeof changedAt!=='string'||new Date(changedAt).toISOString()!==changedAt))throw Error('INVALID_CHANGE_TIME');
  if(owned)readSelfStatus(status,target);
  else readReleaseReply(status,{target,view:'status',command:null},verifiedHost!==undefined);
  // A confirmed pointer retains the original canonical address even if
  // provisioning later changes or becomes unavailable. Accept only the
  // two exact forms for the same owner-bound label; never redirect it.
  const matches=typeof slug!=='string'?false:owned?slug===owned.slug&&
    [publicAddress(slug,'verified'),publicAddress(slug,'reserved')].includes(status.verifiedOrigin):
    !!reviewOrigin(slug,verifiedHost)&&status.verifiedOrigin===reviewOrigin(slug,verifiedHost);
  if(typeof pendingChanges!=='boolean'||typeof contact!=='boolean'||typeof links!=='boolean'||
     (slug===null?status.revision!==0||status.verifiedOrigin!==null:typeof slug!=='string'||!matches)||
     (status.revision===0?publishedAt!==null||status.snapshotId!==null:
       !slug||typeof publishedAt!=='string'||new Date(publishedAt).toISOString()!==publishedAt)||
     (!!status.snapshotId!==!!status.sourceVersionId)||(!status.snapshotId&&pendingChanges))
    throw Error('INVALID_TEXT_STATUS');
  return {...status,slug,contact,links,email,publishedAt,pendingChanges,changedAt};
}

export function readSelfDetails(raw:unknown,target:string):TextStatus{
  const {reservation:record,publishing,...details}=exact(raw,['reservation','publishing','status','slug','contact','links',
    'email','publishedAt','pendingChanges','changedAt']);
  const owned=reservation(record);
  if(typeof publishing!=='boolean')throw Error('INVALID_PUBLISHING_MODE');
  const state=readTextStatus(details,target,true,undefined,owned);
  const provisioned=publicAddress(owned.slug,owned.state);
  const address=state.revision>0?state.verifiedOrigin:provisioned;
  return {...state,reservation:owned,selfPublish:true,address,
    publishing:publishing&&!!provisioned&&address===provisioned};
}

export function readTextReview(raw:unknown,target:string,input:ReturnType<typeof readReviewInput>,verifiedHost?:string):TextReview{
  const formal=input.purpose===publicationNotice;
  const {versionId,revision,origin,snapshot,routeState,expiresAt}=exact(raw,
    ['versionId','revision','origin','snapshot',...(formal?['routeState','expiresAt']:[])]);
  const {text,appearance,files,basis,methodPairs}=parseVersionMaterial(snapshot,target);
  const expected=formal?publicAddress(input.slug,routeState):reviewOrigin(input.slug,verifiedHost);
  if(formal&&(typeof expiresAt!=='string'||new Date(expiresAt).toISOString()!==expiresAt||
      Date.parse(expiresAt)<=Date.now()||Date.parse(expiresAt)>Date.now()+15*60_000+5000||
      basis.files!==0||basis.methodPairs!==0||methodPairs.length))throw Error('INVALID_PUBLIC_REVIEW');
  if(!uuid(versionId)||revision!==input.revision||!expected||origin!==expected||files.length||
    text.sections.some(row=>row.revision>0&&(
      row.section==='contact'&&!input.contact||row.section==='links'&&!input.links&&!input.email)))
    throw Error('INVALID_TEXT_REVIEW');
  if(input.email!==undefined){
    const {shared,translations}=text.sections.find(row=>row.section==='links')!.content as LinksDraft;
    if(!input.email&&(shared.email||shared.emailLabel)||
       !input.links&&(shared.github||shared.githubLabel||shared.linkedInLabel||shared.linkedInDisplayName||
         Object.values(translations).some(fields=>fields?.linkedInHref||fields?.linkedInLabel)))
      throw Error('INVALID_LINK_VISIBILITY');
  }
  return {versionId,revision,origin,text,appearance,...(formal?{routeState,expiresAt}:{})};
}

export function matchesRelease(state:TextStatus,command:TextCommand,pointer:ReleasePointer){
  if(state.siteId!==command.siteId||state.revision!==command.publicationRevision+1||
     state.revision!==pointer.revision||state.snapshotId!==pointer.snapshotId||
     state.sourceVersionId!==command.sourceVersionId)return false;
  if(command.action==='withdraw')return state.snapshotId===null;
  const consent=command.confirmation;
  return !!consent&&!!state.snapshotId&&!!state.publishedAt&&state.slug===consent.slug&&
    state.verifiedOrigin===publicAddress(consent.slug,consent.routeState)&&
    state.contact===consent.contact&&state.email===consent.email&&state.links===consent.links;
}
