import {deny,exact,uuid} from '../business/protocol.mjs';
import {validSiteSlug} from './model.ts';

export const ownerSetupPath='/api/sites/setup';
export const ownerSetupRoutine='owner_site_setup';
export const ownerWorkspaceSetupRoutine='owner_workspace_setup';
export const ownerSetupOrigin='https://owner-setup.internal.example-cv.com';
export type SetupLocale='zh'|'en';
export type SetupCreate={requestId:string;name:string;slug:string;contentLanguage:SetupLocale};
export type SetupReceipt={requestId:string;fingerprint:string};
export type SetupCall={action:'status';args:Record<string,never>}|{action:'create';args:SetupCreate}|{action:'resolve';args:SetupReceipt};
export type SetupReply={state:'empty';creationEnabled:boolean}|
  {state:'private';siteId:string;creationEnabled:boolean}|
  {state:'ready';siteId:string;name:string|null;slug:string;contentLanguage:SetupLocale}|
  {state:'created';siteId:string;requestId:string}|{state:'unknown'|'conflict'|'closed'};

const language=(value:unknown):value is SetupLocale=>value==='zh'||value==='en';
export const validOwnerSiteName=(value:unknown):value is string=>typeof value==='string'&&value===value.trim()&&
  value.length>=1&&value.length<=80&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\ud800-\udfff]/u.test(value);

export function setupFingerprint(input:SetupCreate){
  const bytes=new TextEncoder().encode('ecv.owner_setup.v1\n'+input.name+'\n'+input.slug+'\n'+input.contentLanguage+'\n');
  return crypto.subtle.digest('SHA-256',bytes).then(hash=>Array.from(new Uint8Array(hash),
    byte=>byte.toString(16).padStart(2,'0')).join(''));
}

export function readOwnerSetupCall(value:unknown):SetupCall{
  const {action,args}=exact(value,['action','args']);
  switch(action){
    case 'status':return {action,args:exact(args,[])};
    case 'create':{
      const row=exact(args,['requestId','name','slug','contentLanguage']);
      if(!uuid(row.requestId)||!validOwnerSiteName(row.name)||typeof row.slug!=='string'||!validSiteSlug(row.slug)||
        !language(row.contentLanguage))return deny('INVALID_INPUT',400);
      return {action,args:row};
    }
    case 'resolve':{
      const row=exact(args,['requestId','fingerprint']);
      if(!uuid(row.requestId)||typeof row.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(row.fingerprint))
        return deny('INVALID_INPUT',400);
      return {action,args:row};
    }
    default:return deny('INVALID_INPUT',400);
  }
}

function replyFields(value:unknown,fields:string[]){
  try{return exact(value,fields);}
  catch{return deny('RESULT_UNKNOWN',503);}
}

export function readOwnerSetupReply(value:unknown,call:SetupCall,privateWorkspace=false):SetupReply{
  if(!value||typeof value!=='object'||!('state' in value))return deny('RESULT_UNKNOWN',503);
  if(call.action==='status'){
    if(value.state==='empty'){
      const row=replyFields(value,['state','creationEnabled']);
      if(typeof row.creationEnabled==='boolean')return row;
    }
    if(privateWorkspace&&value.state==='private'){
      const row=replyFields(value,['state','siteId','creationEnabled']);
      if(uuid(row.siteId)&&typeof row.creationEnabled==='boolean')return row;
    }
    if(value.state==='ready'){
      const row=replyFields(value,['state','siteId','name','slug','contentLanguage']);
      if(uuid(row.siteId)&&(row.name===null||validOwnerSiteName(row.name))&&typeof row.slug==='string'&&
        validSiteSlug(row.slug)&&language(row.contentLanguage))return row;
    }
  }else{
    if(value.state==='created'){
      const row=replyFields(value,['state','siteId','requestId']);
      if(uuid(row.siteId)&&row.requestId===call.args.requestId)return row;
    }
    if(value.state==='unknown'||value.state==='conflict'||value.state==='closed')return replyFields(value,['state']);
  }
  return deny('RESULT_UNKNOWN',503);
}
