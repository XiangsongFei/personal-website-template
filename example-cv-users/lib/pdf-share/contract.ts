import {assetId,filename} from '../assets/contract.ts';

export const ownerSharePath='/api/resume-shares';
export const recipientSharePath='/share/resume';
export const recipientPdfPath=recipientSharePath+'/pdf';
export const verifiedShareReaderOrigin='https://pdf-share-reader.internal.example-cv.com';
export const shareTokenPattern=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export const shareDigestPattern=/^[a-f0-9]{64}$/;
export const sharePresets=[1,7,30] as const;
export const shareMemoLimit=120;

export const pdfDownloadName=(name:string)=>/\.pdf$/i.test(name)?name:name+'.pdf';

export type ShareExpiry={minutes:number}|{at:string};
export type ShareCreate={action:'create';key:string;assetId:string;version:string;digest:string;expiry:ShareExpiry;memo:string};
export type ShareRevoke={action:'revoke';key:string;shareId:string};
export type ShareCommand=ShareCreate|ShareRevoke;
export type ShareAsset={id:string;version:string;name:string;language:'zh'|'en'};
export type ShareRecord=ShareAsset&{shareId:string;createdAt:string;expiresAt:string;revokedAt:string|null;memo:string};
export type ShareCatalog={assets:ShareAsset[];shares:ShareRecord[]};
export type ShareReceipt={key:string;state:'committed';action:ShareCommand['action'];changed:boolean;share:ShareRecord}|{key:string;state:'unknown'}|{key:string;state:'abandoned'};

function object(value:unknown):Record<string,unknown>|undefined {
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
}
const fields=(row:Record<string,unknown>,keys:string[])=>Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key));
export function utcInstant(value:unknown):value is string {
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value))return false;
  const date=new Date(value);
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,19)===value.slice(0,19);
}
function expiry(value:unknown):ShareExpiry|undefined {
  const row=object(value);
  if(!row)return;
  if(fields(row,['minutes'])&&typeof row.minutes==='number'&&Number.isSafeInteger(row.minutes)&&row.minutes>0&&row.minutes<=525_600)
    return {minutes:row.minutes};
  if(fields(row,['at'])&&utcInstant(row.at)&&row.at.slice(16)===':00.000Z')return {at:row.at};
}
export function shareCommand(value:unknown):ShareCommand|undefined {
  const row=object(value);
  if(!row||!assetId(row.key))return;
  if(row.action==='revoke'&&fields(row,['action','key','shareId'])&&assetId(row.shareId))
    return {action:row.action,key:row.key,shareId:row.shareId};
  if(row.action!=='create'||!fields(row,['action','key','assetId','version','digest','expiry','memo'])||
    !assetId(row.assetId)||!assetId(row.version)||typeof row.digest!=='string'||!shareDigestPattern.test(row.digest)||
    typeof row.memo!=='string'||Array.from(row.memo).length>shareMemoLimit||
    // eslint-disable-next-line no-control-regex -- Private memos cannot introduce line or control characters.
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(row.memo))return;
  const end=expiry(row.expiry);
  if(!end)return;
  return {action:row.action,key:row.key,assetId:row.assetId,version:row.version,digest:row.digest,expiry:end,memo:row.memo.trim()};
}
function asset(value:unknown):ShareAsset|undefined {
  const row=object(value);
  if(!row||!assetId(row.id)||!assetId(row.version)||(row.language!=='zh'&&row.language!=='en'))return;
  const name=filename(row.name);
  if(name)return {id:row.id,version:row.version,name,language:row.language};
}
function record(value:unknown):ShareRecord|undefined {
  const row=object(value), file=asset(value);
  if(!row||!file||!assetId(row.shareId)||!utcInstant(row.createdAt)||!utcInstant(row.expiresAt)||
    Date.parse(row.expiresAt)<=Date.parse(row.createdAt)||
    !(row.revokedAt===null||utcInstant(row.revokedAt)&&Date.parse(row.revokedAt)>=Date.parse(row.createdAt))||
    typeof row.memo!=='string'||Array.from(row.memo).length>shareMemoLimit)return;
  return {...file,shareId:row.shareId,createdAt:row.createdAt,expiresAt:row.expiresAt,revokedAt:row.revokedAt,memo:row.memo};
}
export function shareCatalog(value:unknown):ShareCatalog|undefined {
  const row=object(value);
  if(!row||!Array.isArray(row.assets)||!Array.isArray(row.shares)||row.assets.length>64||row.shares.length>200)return;
  const assets=row.assets.map(asset),shares=row.shares.map(record);
  if(assets.every(a=>a!==undefined)&&shares.every(a=>a!==undefined))return {assets,shares};
}
export function shareReceipt(value:unknown,key:string):ShareReceipt|undefined {
  const row=object(value);
  if(!row||row.key!==key)return;
  if(row.state==='unknown')return {key,state:'unknown'};
  if(row.state==='abandoned')return {key,state:'abandoned'};
  const item=record(row.share);
  if(row.state==='committed'&&item&&(row.action==='create'||row.action==='revoke')&&typeof row.changed==='boolean')
    return {key,state:row.state,action:row.action,changed:row.changed,share:item};
}
export function shareStatus(share:ShareRecord,now:number){
  return share.revokedAt?'revoked':Date.parse(share.expiresAt)<=now?'expired':'active';
}

export function createShareToken(){
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export async function tokenDigest(token:string){
  if(!shareTokenPattern.test(token))throw Error('INVALID_SHARE_TOKEN');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Verify the local wall time against the named zone. Testing offsets on both
// sides of the date distinguishes a nonexistent minute from a repeated one.
export function wallTimeUTC(value:string,zone:string):string|undefined {
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))return;
  const wall=value+':00.000Z';
  if(!utcInstant(wall))return;
  const minute=60_000, day=1440*minute, time=Date.parse(wall);
  let formatter:Intl.DateTimeFormat;
  try{
    formatter=new Intl.DateTimeFormat('en-GB',{timeZone:zone,calendar:'gregory',numberingSystem:'latn',
      year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  }catch{return;}
  function format(epoch:number){
    const parts=Object.fromEntries(formatter.formatToParts(epoch).map(p=>[p.type,p.value]));
    return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
  }
  const offsets=new Set([time-day,time,time+day].map(sample=>Date.parse(format(sample)+':00.000Z')-sample));
  const matches=[...offsets].map(offset=>time-offset).filter(candidate=>format(candidate)===value);
  if(matches.length===1)return new Date(matches[0]).toISOString();
}

export type ShareLookup={key:string;fingerprint:string;settle?:true};
export function shareLookup(value:unknown):ShareLookup|undefined {
  const row=object(value);
  if(row&&assetId(row.key)&&typeof row.fingerprint==='string'&&shareDigestPattern.test(row.fingerprint)){
    if(fields(row,['key','fingerprint']))return {key:row.key,fingerprint:row.fingerprint};
    if(fields(row,['key','fingerprint','settle'])&&row.settle===true)return {key:row.key,fingerprint:row.fingerprint,settle:true};
  }
}
export async function shareFingerprint(command:ShareCommand) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(command)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
