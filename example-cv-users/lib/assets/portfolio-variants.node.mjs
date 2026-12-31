import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {inspectPhoto} from './photo-intake.node.mjs';
import {assetId} from './contract.ts';

// Read only an already pinned object. No public request may supply an owner,
// object ID, hash, content, dimensions or format.
export function portfolioVariants(read){
 if(typeof read!=='function')throw Error('VARIANT_SOURCE');
 const inFlight=new Map(),queue=[];
 let running=0;
 // Six encoders as before. Bound outstanding work to one full page plus six.
 function schedule(task){
  if(running>=6&&queue.length>=128)throw Error('VARIANT_BUSY');
  return new Promise((ok,fail)=>{
   const launch=()=>{
    running++;
    Promise.resolve().then(task).then(ok,fail).finally(()=>{
     running--;
     queue.shift()?.();
    });
   };
   if(running<6)launch();else queue.push(launch);
  });
 }
 async function build(site,asset,tier,kind,version){
  const pin=await read({site,asset,version});
  if(!pin||pin.site!==site||pin.asset!==asset||pin.kind!==kind||!assetId(pin.objectVersion)||
     !assetId(pin.nativeVersion)||!Number.isSafeInteger(pin.size))throw Error('VARIANT_PIN');
  return encodePinnedPhoto(pin,kind,tier);
 }
 return async({site,asset,tier,slot,version,stillCurrent,grant})=>{
  if(!assetId(site)||!assetId(asset)||!['detail','thumb'].includes(tier)||!Number.isSafeInteger(version)||version<1)throw Error('VARIANT_INPUT');
  const kind=slot==='avatar'?'avatar':'image';
  if(kind==='avatar'&&tier==='detail')throw Error('PORTRAIT_ONLY');
  const key=[site,asset,version,tier,kind,slot,grant].join('/');
  if(inFlight.has(key))return inFlight.get(key);
  const pending=schedule(async()=>{
   if(stillCurrent&&!await stillCurrent())throw Error('VARIANT_REVOKED');
   return build(site,asset,tier,kind,version);
  }).finally(()=>inFlight.delete(key));
  inFlight.set(key,pending);return pending;
 };
}


// Used when the authenticated Users reader already checked both R2 versions.
export async function encodePinnedPhoto(pin,kind,tier){
  if(!['avatar','image'].includes(kind)||!['thumb','detail'].includes(tier)||kind==='avatar'&&tier==='detail')throw Error('VARIANT_INPUT');
  const data=await inspectPhoto(pin.stream,kind,'png-v2',AbortSignal.timeout(12000));
  if(data.sha256!==pin.sha256||data.size!==pin.size)throw Error('VARIANT_CHANGED');
  const text=tier==='detail',limit=text?1572864:204800;
  for(const edge of text?[1600,1440,1280,1200]:[640,560,480]){
   const encoded=await sharp(data.bytes,{limitInputPixels:2000000,failOn:'warning'})
    .resize(edge,edge,{fit:'inside',withoutEnlargement:true})
    .webp({quality:text?94:84,alphaQuality:96,smartSubsample:true}).toBuffer();
   if(encoded.length<=limit&&createHash('sha256').update(encoded).digest('hex')!==data.sha256)return encoded;
  }
  throw Error('VARIANT_SIZE');
}
