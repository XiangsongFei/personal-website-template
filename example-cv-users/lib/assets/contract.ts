export const filesPath='/api/files';
export const assetReconcileHeader='x-asset-reconcile';
export const expectedAssetSha256Header='x-asset-expected-sha256';
export const assetSha256=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const expectedAssetNativeVersionHeader='x-asset-expected-native-version';
export const expectedAssetObjectVersionHeader='x-asset-expected-object-version';
export const confirmedAssetNativeVersionHeader='x-asset-native-version';
export const confirmedAssetObjectVersionHeader='x-asset-object-version';
export const pngLimit=65_536;
// V2 is only negotiated through a versioned owner catalog. Legacy callers
// (including the native v41 writer) keep the original byte limit.
export type PhotoProfile='png-v2';
export const photoLimitBytes=(kind:'avatar'|'image',profile?:PhotoProfile)=>
  profile==='png-v2'?(kind==='avatar'?256:800)*1024:pngLimit;
export const pdfLimit=5*1024*1024;
export const maxFiles=64;
export const assetKinds=['avatar','image','pdf-zh','pdf-en'] as const;
export type AssetKind=(typeof assetKinds)[number];
export type AssetState='pending'|'ready'|'failed';
export type Asset={
  id:string; name:string; kind:AssetKind; size:number; sha256:string; state:AssetState;
};
export type Catalog={
  siteId:string; revision:number; files:Asset[]; references:Record<string,string>; projectIds:string[];
  capabilities:{png:boolean;pdf:boolean;pngOnly?:boolean;photoProfile?:PhotoProfile;legacyWriteOnly?:boolean;reference?:boolean;imageConsent?:boolean};
};
export type Receipt={requestId:string;state:'pending'|'ready'|'failed'|'unknown';assetId?:string;revision?:number};

export function assetId(value:unknown):value is string {
  return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
export function assetKind(value:unknown):value is AssetKind {
  return typeof value==='string'&&assetKinds.some(kind=>kind===value);
}
export const isPdf=(kind:AssetKind)=>kind==='pdf-zh'||kind==='pdf-en';
export const assetMime=(kind:AssetKind)=>isPdf(kind)?'application/pdf':'image/png';
export const assetLimit=(kind:AssetKind,profile?:PhotoProfile)=>kind==='avatar'||kind==='image'?photoLimitBytes(kind,profile):pdfLimit;
export function filename(value:unknown){
  if(typeof value!=='string')return;
  const name=value.normalize('NFC').trim();
  // eslint-disable-next-line no-control-regex -- Control and bidi characters are forbidden in display filenames.
  if(!name||name==='.'||name==='..'||new TextEncoder().encode(name).length>240||/[/\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name))return;
  return name;
}
export function slotKind(slot:unknown):AssetKind|undefined{
  if(slot==='avatar'||slot==='pdf-zh'||slot==='pdf-en')return slot;
  if(typeof slot==='string'&&slot.startsWith('project:')&&assetId(slot.slice(8)))return 'image';
}
function object(value:unknown):Record<string,unknown>|undefined{
  if(value&&typeof value==='object'&&!Array.isArray(value))return value as Record<string,unknown>;
}
const natural=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function parseAsset(value:unknown,profile?:PhotoProfile):Asset|undefined{
  const v=object(value);
  if(!v||!assetId(v.id)||!assetKind(v.kind)||!natural(v.size)||v.size<1||v.size>((v.kind==='avatar'||v.kind==='image')?photoLimitBytes(v.kind,profile):assetLimit(v.kind))||
    !assetSha256(v.sha256)||
    (v.state!=='ready'&&v.state!=='pending'&&v.state!=='failed'))return;
  const name=filename(v.name);
  if(!name)return;
  return {id:v.id,name,kind:v.kind,size:v.size,sha256:v.sha256,state:v.state};
}
export function parseCatalog(value:unknown):Catalog|undefined{
  const v=object(value);
  if(!v||!assetId(v.siteId)||!natural(v.revision)||!Array.isArray(v.files)||v.files.length>maxFiles)return;
  if(!Array.isArray(v.projectIds)||v.projectIds.length>128||!v.projectIds.every(assetId)||new Set(v.projectIds).size!==v.projectIds.length)return;
  const caps=object(v.capabilities), refs=object(v.references);
  if(!caps||typeof caps.png!=='boolean'||typeof caps.pdf!=='boolean'||
    (caps.reference!==undefined&&typeof caps.reference!=='boolean')||!refs||Object.keys(refs).length>128)return;
  if(caps.photoProfile!==undefined&&caps.photoProfile!=='png-v2')return;
  const profile=caps.photoProfile;
  const files:Asset[]=[];
  const byId=new Map<string,Asset>();
  for(const item of v.files){
    const asset=parseAsset(item,profile);
    if(!asset||byId.has(asset.id))return;
    files.push(asset);
    byId.set(asset.id,asset);
  }
  const references:Record<string,string>={};
  for(const [slot,id] of Object.entries(refs)){
    const kind=slotKind(slot), asset=typeof id==='string'?byId.get(id):undefined;
    if(!kind||!asset||asset.kind!==kind||asset.state!=='ready'||kind==='image'&&!v.projectIds.includes(slot.slice(8)))return;
    references[slot]=asset.id;
  }
  return {siteId:v.siteId,revision:v.revision,files,references,projectIds:v.projectIds,capabilities:{...(profile?{photoProfile:profile}:{}),...(caps.legacyWriteOnly===true?{legacyWriteOnly:true}:{}),...(caps.pngOnly===true?{pngOnly:true}:{}),...(caps.imageConsent===true?{imageConsent:true}:{}),png:caps.png,pdf:caps.pdf,...(caps.reference===undefined?{}:{reference:caps.reference})}};
}
export function parseReceipt(value:unknown,requestId:string):Receipt|undefined{
  const v=object(value);
  if(!v||v.requestId!==requestId||(v.state!=='ready'&&v.state!=='pending'&&v.state!=='failed'&&v.state!=='unknown'))return;
  if(v.assetId!==undefined&&!assetId(v.assetId)||v.revision!==undefined&&!natural(v.revision))return;
  return {requestId,state:v.state,assetId:v.assetId as Receipt['assetId'],revision:v.revision as Receipt['revision']};
}
export function referenceCommand(value:unknown) {
  const v=object(value);
  if(!v||Object.keys(v).length!==4||!assetId(v.requestId)||!slotKind(v.slot)||!natural(v.expectedRevision)||
    (v.assetId!==null&&!assetId(v.assetId)))return;
  return {requestId:v.requestId,slot:v.slot as string,assetId:v.assetId,expectedRevision:v.expectedRevision};
}
