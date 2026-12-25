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
