import {assetLimit,assetMime,assetSha256,slotKind} from '../assets/contract.ts';
import {createNativeAssetStorage} from '../assets/native-storage.node.mjs';
import {assetObjectKey} from '../business/asset-protocol.mjs';
import {BusinessError,exact,sha256,uuid} from '../business/protocol.mjs';
import {TARGET} from '../config.ts';
import {ownerReleaseFileOrigin,ownerReleaseHost} from './owner-site-release-contract.ts';
import {
  createPublicProjectionReader,matchesPublicationPeer,readPinnedPublicationRequest,startPinnedPublicationService,
} from './owner-public-projection.node.mjs';

const authority=new URL(ownerReleaseFileOrigin).host;
const fields=['hostname','siteId','assetId','version','snapshotId','publicationRevision','referenceId'];
const headers={'Cache-Control':'no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff'};
const notFound=Object.freeze({status:404,headers});
const unavailable=Object.freeze({status:503,headers});
const nativeRole={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};

function mediaRequest(value){
  const row=exact(value,fields);
  const {hostname,publicationRevision}=row;
  if(typeof hostname!=='string'||!ownerReleaseHost.test(hostname)||
    ![row.siteId,row.assetId,row.version,row.snapshotId,row.referenceId].every(uuid)||
    !Number.isSafeInteger(publicationRevision)||publicationRevision<1)return;
  return row;
}

function selectedMedia(value,request){
  if(value===null)return;
  const row=exact(value,['origin','siteId','snapshotId','publicationRevision','snapshot','references']);
  if(row.origin!=='https://'+request.hostname||row.siteId!==request.siteId||row.snapshotId!==request.snapshotId||
    row.publicationRevision!==request.publicationRevision||!Array.isArray(row.references)||row.references.length>1000)return;
  const references=row.references.filter(item=>item?.referenceId===request.referenceId);
  if(references.length!==1)return;
  const {slot}=exact(references[0],['referenceId','slot']);
  const kind=slotKind(slot);
  if(kind!=='avatar'&&kind!=='image')return;
  if(row.references.filter(item=>item?.slot===slot).length!==1)return;
  const material=row.snapshot?.material;
  if(!Array.isArray(material?.files)||material.files.length>1000||
    (kind==='image'&&material.appearance?.hidden?.includes('projects')))return;
  const files=material.files.filter(file=>file?.slot===slot);
  if(files.length!==1)return;
  const {assetId,objectVersion,nativeVersion,size,sha256:digest,kind:assetKind}=exact(files[0],
    ['slot','assetId','objectVersion','nativeVersion','size','sha256','kind','displayName']);
  if(assetId!==request.assetId||nativeVersion!==request.version||kind!==assetKind||!uuid(objectVersion)||
    !assetSha256(digest)||!Number.isSafeInteger(size)||size<1||size>assetLimit(kind))return;
  const mime=assetMime(kind);
  const objectKey=assetObjectKey({site_id:row.siteId,asset_id:assetId,object_version:objectVersion,mime_type:mime});
  return Object.freeze({...request,objectKey,objectVersion,nativeVersion,kind,mime,size,sha256:digest});
}

// Only the pinned service supplies an independently witnessed, read-only
// Storage lease. The visitor request never supplies a credential or object key.
export function createOwnerPublicMediaStorage({publishableKey,fetcher,leaseVersion,observe}={}){
  if(typeof leaseVersion!=='function')throw Error('PUBLIC_MEDIA_NOT_CONFIGURED');
  const storage=createNativeAssetStorage({storageOrigin:'https://'+TARGET+'.supabase.co',publishableKey,fetcher,observe,
    nativeRoles:{create:nativeRole,verify:nativeRole,read:nativeRole},
    async lease({asset,operation}){
      if(operation==='read')return asset.permit;
    },
    proof(){throw Error('PUBLIC_MEDIA_READ_ONLY');},
  });
  return async(selected,signal)=>{
    signal.throwIfAborted();
    const permit=await leaseVersion(selected,signal);
    if(!uuid(permit?.uid)||!uuid(permit?.sid))throw Error('PUBLIC_MEDIA_LEASE_UNAVAILABLE');
    signal.throwIfAborted();
    return storage.readReady({siteId:selected.siteId,uid:permit.uid,sid:permit.sid},
      {...selected,id:selected.assetId,permit},signal);
  };
}

export async function handleOwnerPublicMedia(req,{peerFingerprint,trustedFingerprint,readProjection,readPinned,signal}){
  if(!matchesPublicationPeer(peerFingerprint,trustedFingerprint))return notFound;
  let request;
  try{request=mediaRequest(await readPinnedPublicationRequest(req,authority,'/bytes',640));}catch{return notFound;}
  if(!request)return notFound;
  try{
    signal.throwIfAborted();
    const before=selectedMedia(await readProjection(request.hostname,signal),request);
    if(!before)return notFound;
    signal.throwIfAborted();
    const bytes=await readPinned(before,signal);
    if(!(bytes instanceof Uint8Array)||bytes.byteLength!==before.size)return notFound;
    const body=Uint8Array.from(bytes);
    if(await sha256(body)!==before.sha256)return notFound;
    signal.throwIfAborted();
    const after=selectedMedia(await readProjection(request.hostname,signal),request);
    if(!after||Object.keys(before).some(field=>before[field]!==after[field]))return notFound;
    signal.throwIfAborted();
    return {status:200,body,headers:{...headers,'Content-Type':before.mime,'Content-Length':String(before.size)}};
  }catch(error){
    return error?.code==='PT404'||error instanceof BusinessError&&[401,403,404].includes(error.status)?notFound:unavailable;
  }
}

export async function startOwnerPublicMediaService({
  enabled=false,tls,trustedFingerprint,listenHost,listenPort,queryReadOnly,storage,
}={}){
  if(enabled!==true)throw Error('PUBLIC_MEDIA_NOT_CONFIGURED');
  const readProjection=createPublicProjectionReader({queryReadOnly});
  const readPinned=createOwnerPublicMediaStorage(storage);
  return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,
    handle:(req,peer)=>handleOwnerPublicMedia(req,{...peer,trustedFingerprint,readProjection,readPinned})});
}
