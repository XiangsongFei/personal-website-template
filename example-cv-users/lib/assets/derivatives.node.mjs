import {inspectPhoto} from './photo-intake.node.mjs';
import {gatedVisitor} from './recovery-gate.node.mjs';
// Trusted server-side interface. No public URL accepts an asset ID, a site ID,
// a private storage key or content supplied by the visitor.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { assetId, pngLimit } from './contract.ts';

export function derivativeStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS png_variants (
      site TEXT, asset TEXT, source_hash TEXT NOT NULL, body BLOB NOT NULL,
      PRIMARY KEY(site,asset))`);
  const find = db.prepare('SELECT source_hash,body FROM png_variants WHERE site=? AND asset=?');
  const add = db.prepare('INSERT INTO png_variants VALUES(?,?,?,?) ON CONFLICT DO NOTHING');
  async function prepare(site, asset, input, expected) {
    if (!assetId(site) || !assetId(asset) || !(input instanceof Uint8Array) ||
        !input.length || input.length > pngLimit) throw Error('IMAGE_INPUT');
    return derive(site,asset,Buffer.from(input),expected);
  }
  // For a trusted caller only. Resolve the immutable private version and
  // authorisation separately. Never accept the profile from a visitor.
  async function prepareV2(site,asset,stream,pin,signal){
    if(!assetId(site)||!assetId(asset)||!pin||pin.profile!=='png-v2')throw Error('PHOTO_PROFILE');
    const checked=await inspectPhoto(stream,pin.kind,pin.profile,signal);
    signal.throwIfAborted();
    return derive(site,asset,checked.bytes,pin.sha256,signal);
  }
  async function derive(site,asset,source,expected,signal){
    const digest = createHash('sha256').update(source).digest('hex');
    if (expected !== digest) throw Error('IMAGE_VERSION');
    const prior = find.get(site,asset);
    if (prior && prior.source_hash !== digest) throw Error('IMMUTABLE_SOURCE');
    if (!prior) {
      const img = sharp(source,{ limitInputPixels:4000000,failOn:'warning' });
      const info = await img.metadata();
      if (info.format !== 'png' || (info.pages??1)!==1 ||
          !info.width || !info.height || info.width>2000 || info.height>2000) throw Error('PNG_ONLY');
      // Decode and re-encode. Do not copy original metadata or fall back to the input.
      const body = await img.rotate().resize(192,192,{fit:'inside',withoutEnlargement:true})
        .png({palette:true,colours:128,compressionLevel:9}).toBuffer();
      if (!body.length || body.length>pngLimit || body.equals(source)) throw Error('DERIVATIVE_UNAVAILABLE');
      signal?.throwIfAborted();
      add.run(site,asset,digest,body);
      if (find.get(site,asset)?.source_hash!==digest) throw Error('IMMUTABLE_SOURCE');
    }
  }
  return { prepare, prepareV2, derivative:async({site,asset})=>find.get(site,asset)?.body,close:()=>db.close() };
}

// Resolve every request against both the approved publication and live permission.
// The caller binds this to exactly one site on the trusted side of its router.
export function visitor(policy, store, site, published) {
  if (!assetId(site) || typeof published!=='function') throw Error('SITE');
  const deny=()=>new Response(null,{status:404,headers:{'cache-control':'private, no-store','cdn-cache-control':'no-store'}});
  async function snapshot(){
    const version=await published(site);
    if(!Number.isSafeInteger(version)||version<1)return {};
    return policy.projected(site,version);
  }
  return {
    async links(){
      const projection=await snapshot();
      return Object.fromEntries(Object.entries(projection).map(([slot,h])=>[slot,'/images/'+h+'.png']));
    },
    async serve(request){
      const url=new URL(request.url), match=/^\/images\/([a-f0-9-]{36})\.png$/u.exec(url.pathname);
      if(!match||url.search||request.method!=='GET')return deny();
      const slot=Object.entries(await snapshot()).find(([,handle])=>handle===match[1])?.[0];
      if(!slot)return deny();
      const response=await policy.serve(site,slot,match[1],{published,derivative:store.derivative});
      response.headers.set('cdn-cache-control','no-store');
      response.headers.set('cross-origin-resource-policy','same-origin');
      return response;
    }
  };
}

// An offline restoration candidate must receive its externally assigned
// generation from the operator. Never derive it from a restored database.
export function restoredVisitor(policy,store,site,published,generation,control) {
  if(typeof control!=='function')throw Error('RECOVERY_AUTHORITY');
  return gatedVisitor(visitor(policy,store,site,published),generation,async()=>{
    const checkpoint=await control(site);
    if(checkpoint?.site!==site||checkpoint.reconciled!==true||checkpoint.cacheCleared!==true)return null;
    return checkpoint;
  });
}
