import {pilotOrigin} from './pilot-host.ts';
import type {LinksDraft} from '../editor/site-links.ts';
import {deny,exact,uuid} from '../business/protocol.mjs';
import {parseVersionMaterial} from '../editor/site-version-persistence.ts';
import {validSiteSlug} from '../site/model.ts';
import {j6OwnerPath,type FullPublicationStatus} from './j6-release-contract.ts';
import {readReleaseReply} from './owner-site-release-contract.ts';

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
  reservation?:import('./workspace-site').Reservation;publishing?:boolean;slug:string|null;publishedAt:string|null;changedAt?:string|null;pendingChanges:boolean;
};
export type TextReview=Pick<ReturnType<typeof parseVersionMaterial>,'text'|'appearance'>&{
  versionId:string;revision:number;origin:string;
};

export function readReviewInput(raw:unknown,target:string,persistent=false){
  const {siteId,slug,contact,links,email,revision}=exact(raw,['siteId','slug','contact','links','revision',...(persistent?['email']:[])]);
  if(persistent&&typeof email!=='boolean')return deny('INVALID_INPUT',400);
  if(siteId!==target)return deny('BUSINESS_DENIED',403);
  if(typeof slug!=='string'||!rehearsalOrigin(slug)||typeof links!=='boolean'||typeof contact!=='boolean'||
    !Number.isSafeInteger(revision)||revision<0)return deny('INVALID_INPUT',400);
  return {slug,contact,links,revision,...(persistent?{email}:{})};
}
export function readTextStatus(raw:unknown,target:string,persistent=false,verifiedHost?:string):TextStatus{
  const {status,slug,contact,links,email,publishedAt,pendingChanges,changedAt}=exact(raw,
    ['status','slug','contact','links','publishedAt','pendingChanges',...(persistent?['changedAt','email']:[])]);
  if(persistent&&typeof email!=='boolean')throw Error('INVALID_VISIBILITY');
  if(persistent&&(status?.revision===0?changedAt!==null:
    typeof changedAt!=='string'||new Date(changedAt).toISOString()!==changedAt))throw Error('INVALID_CHANGE_TIME');
  readReleaseReply(status,{target,view:'status',command:null},verifiedHost!==undefined);
  if(typeof pendingChanges!=='boolean'||typeof contact!=='boolean'||typeof links!=='boolean'||
     (slug===null?status.revision!==0||status.verifiedOrigin!==null:
       typeof slug!=='string'||!reviewOrigin(slug,verifiedHost)||status.verifiedOrigin!==reviewOrigin(slug,verifiedHost))||
     (status.revision===0?publishedAt!==null||status.snapshotId!==null:
       !slug||typeof publishedAt!=='string'||new Date(publishedAt).toISOString()!==publishedAt)||
     (!!status.snapshotId!==!!status.sourceVersionId)||(!status.snapshotId&&pendingChanges))
    throw Error('INVALID_TEXT_STATUS');
  return {...status,slug,contact,links,email,publishedAt,pendingChanges,changedAt};
}
export function readTextReview(raw:unknown,target:string,input:ReturnType<typeof readReviewInput>,verifiedHost?:string):TextReview{
  const {versionId,revision,origin,snapshot}=exact(raw,['versionId','revision','origin','snapshot']);
  const {text,appearance,files}=parseVersionMaterial(snapshot,target);
  if(!uuid(versionId)||revision!==input.revision||!reviewOrigin(input.slug,verifiedHost)||origin!==reviewOrigin(input.slug,verifiedHost)||files.length||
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
  return {versionId,revision,origin,text,appearance};
}
