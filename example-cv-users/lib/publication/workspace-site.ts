import {exact,uuid} from '../business/protocol.mjs';
import {validSiteSlug} from '../site/model.ts';
export const domainStates=['unclaimed','reserved','dns','certificate','verified','unavailable'] as const;
export type Reservation={slug:string|null;state:typeof domainStates[number];available:boolean|null};
export function normalizeSlug(value:unknown){
  if(typeof value!=='string'||!/^[A-Za-z0-9-]{3,48}$/.test(value))return null;
  const slug=value.toLowerCase();
  return validSiteSlug(slug)&&!slug.startsWith('xn--')&&
    !['login','register','dashboard','account','sites','cdn','security','billing','root','status','help'].includes(slug)?slug:null;
}
export function siteHost(value:unknown){
  const slug=normalizeSlug(value);
  if(!slug||slug!==value)throw Error('INVALID_SITE_LABEL');
  return slug+'.sites.example-cv.com';
}
export function reservation(raw:unknown,check=false):Reservation{
  const {slug,state,available}=exact(raw,['slug','state','available']);
  if(!domainStates.includes(state)||(state==='unclaimed'?slug!==null:!slug||normalizeSlug(slug)!==slug)||
    (check?typeof available!=='boolean':available!==null))throw Error('INVALID_RESERVATION');
  return {slug,state,available};
}
export function confirmedVersion(input:unknown,version:unknown){
  const row=exact(input,['version','accept','languages']);
  if(!uuid(version)||row.version!==version||row.accept!==true||JSON.stringify(row.languages)!=='["zh","en"]')
    throw Error('REVIEW_CONFIRMATION_REQUIRED');
  return row;
}

export const publicationNotice='public-link-noindex-v1';
export type PublicRoute='verified'|'reserved';
export type PublicConsent={
  version:string;accept:true;languages:['zh','en'];notice:typeof publicationNotice;
  slug:string;routeState:PublicRoute;contact:boolean;email:boolean;links:boolean;
};

// A route is selected by the authenticated domain record. No URL from the
// browser is accepted. Transitional and unavailable states have no destination.
export function publicAddress(slug:unknown,state:unknown){
  if(!slug||normalizeSlug(slug)!==slug)return null;
  if(state==='verified')return 'https://'+siteHost(slug);
  return state==='reserved'?'https://sites.example-cv.com/'+slug:null;
}

export function publicConsent(input:unknown,version:unknown):PublicConsent{
  const row=exact(input,['version','accept','languages','notice','slug','routeState','contact','email','links']);
  confirmedVersion({version:row.version,accept:row.accept,languages:row.languages},version);
  if(row.notice!==publicationNotice||!publicAddress(row.slug,row.routeState)||
    [row.contact,row.email,row.links].some(value=>typeof value!=='boolean'))
    throw Error('INVALID_PUBLIC_CONFIRMATION');
  return row as PublicConsent;
}
