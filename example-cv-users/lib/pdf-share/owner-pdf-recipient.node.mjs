import {assetSha256,filename,pdfLimit} from '../assets/contract.ts';
import {createScopedVersionReader} from '../assets/scoped-version-reader.node.mjs';
import {assetObjectKey} from '../business/asset-protocol.mjs';
import {BusinessError,exact,sha256,uuid} from '../business/protocol.mjs';
import {matchesPublicationPeer,readPinnedPublicationHeaders,startPinnedPublicationService}
  from '../publication/owner-public-projection.node.mjs';
import {recipientPdfPath,shareDigestPattern,utcInstant,verifiedShareReaderOrigin} from './contract.ts';

const authority=new URL(verifiedShareReaderOrigin).host;
const sql='SELECT site_api.read_owner_pdf_recipient($1::text) AS share';
const headers={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
  'Cloudflare-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const mime='application/pdf';
const closed=Object.freeze({status:404,headers});
const ended=Object.freeze({status:410,headers});
const unavailable=Object.freeze({status:503,headers});

export function createOwnerPdfRecipientRepository({queryReadOnly}){
  if(typeof queryReadOnly!=='function')throw Error('PDF_RECIPIENT_QUERY_REQUIRED');
  return async (digest,signal)=>{
    if(typeof digest!=='string'||!shareDigestPattern.test(digest))throw Error('PDF_RECIPIENT_DIGEST');
    const rows=await queryReadOnly(sql,[digest],signal);
    if(!Array.isArray(rows)||rows.length!==1)throw Error('PDF_RECIPIENT_DB_SCOPE');
    return exact(rows[0],['share']).share;
  };
}

async function readDigest(req){
  if((req.method!=='GET'&&req.method!=='HEAD')||req.url!==recipientPdfPath)return;
  const supplied=readPinnedPublicationHeaders(req,authority,['x-share-digest','cache-control']);
  const digest=supplied?.get('x-share-digest');
  if(!digest||!shareDigestPattern.test(digest)||supplied.get('cache-control')!=='no-store'||
    supplied.has('transfer-encoding')||(supplied.has('content-length')&&supplied.get('content-length')!=='0'))return;
  for await(const part of req){if(part.length)return;}
  if(req.complete===true)return digest;
}

function selectedShare(value,clock){
  if(value===null)return;
  if(value?.state==='ended'){exact(value,['state']);return ended;}
  const row=exact(value,['state','shareId','siteId','assetId','objectVersion','nativeVersion','name','kind','size','sha256','expiresAt']);
  const {shareId,siteId,assetId,objectVersion,nativeVersion,name,kind,size,expiresAt}=row;
  if(row.state!=='ready'||![shareId,siteId,assetId,objectVersion,nativeVersion].every(uuid)||
    (kind!=='pdf-zh'&&kind!=='pdf-en')||typeof name!=='string'||filename(name)!==name||
    !Number.isSafeInteger(size)||size<1||size>pdfLimit||!assetSha256(row.sha256)||!utcInstant(expiresAt))
    throw Error('PDF_RECIPIENT_INVALID_RECORD');
  const now=clock();
  if(!Number.isFinite(now))throw Error('PDF_RECIPIENT_CLOCK');
  if(Date.parse(expiresAt)<=now)return ended;
  return Object.freeze({...row,mime,objectKey:assetObjectKey({
    site_id:siteId,asset_id:assetId,object_version:objectVersion,mime_type:mime,
  })});
}

export async function handleOwnerPdfRecipient(req,{peerFingerprint,trustedFingerprint,resolve,readPinned,signal,clock=Date.now}){
  if(!matchesPublicationPeer(peerFingerprint,trustedFingerprint))return closed;
  let digest;
  try{digest=await readDigest(req);}catch{return closed;}
  if(!digest)return closed;
  try{
    signal.throwIfAborted();
    const first=selectedShare(await resolve(digest,signal),clock);
    if(!first)return closed;
    if(first===ended)return ended;
    signal.throwIfAborted();
    const metadata={...headers,'Content-Type':mime,'Content-Length':String(first.size),
      'x-pdf-name':encodeURIComponent(first.name),'x-share-expires':first.expiresAt,'x-asset-sha256':first.sha256};
    if(req.method==='HEAD')return {status:200,headers:metadata};

    const bytes=await readPinned(first,signal);
    if(!(bytes instanceof Uint8Array)||bytes.length!==first.size)return closed;
    const body=Uint8Array.from(bytes);
    if(await sha256(body)!==first.sha256)return closed;
    signal.throwIfAborted();
    const live=selectedShare(await resolve(digest,signal),clock);
    if(live===ended)return ended;
    if(!live||Object.keys(first).some(field=>first[field]!==live[field]))return closed;
    signal.throwIfAborted();
    return {status:200,headers:metadata,body};
  }catch(error){
    return error instanceof BusinessError&&[401,403,404].includes(error.status)?closed:unavailable;
  }
}

export async function startOwnerPdfRecipientService({
  enabled=false,tls,trustedFingerprint,listenHost,listenPort,queryReadOnly,storage,
}={}){
  if(enabled!==true)throw Error('PDF_RECIPIENT_NOT_CONFIGURED');
  const resolve=createOwnerPdfRecipientRepository({queryReadOnly});
  const readPinned=createScopedVersionReader(storage);
  return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,responseTimeoutMs:25_000,
    handle:(req,peer)=>handleOwnerPdfRecipient(req,{...peer,trustedFingerprint,resolve,readPinned})});
}
