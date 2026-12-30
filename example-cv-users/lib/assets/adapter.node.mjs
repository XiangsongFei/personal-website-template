import {
  assetId, assetKind, assetLimit, assetMime, assetSha256, expectedAssetSha256Header,
  filename, isPdf, parseCatalog, parseReceipt, referenceCommand,
} from './contract.ts';
import {preparePrivatePng, privatePngResponse} from '../business/private-png-content.node.mjs';
import {BusinessError, deny, sha256} from '../business/protocol.mjs';
import {validateBoundedPNG} from '../business/storage-png-validator.node.mjs';
import {validateResumePdf} from './pdf.node.mjs';
import {ownerUploadCapabilitiesPath,ownerUploadOrigin,readOwnerUploadCapabilities} from './owner-upload-contract.ts';

const origin = 'https://users.assets.example.invalid';
const allowed = new Set([400, 403, 404, 409, 413, 503]);
const unavailable = () => deny('ASSET_NOT_AVAILABLE', 404);
const invalid = () => deny('INVALID_CONTENT', 400);

async function bodyBytes(request, limit) {
  if (!request.body) invalid();
  const pieces = [];
  let size = 0;
  for await (const piece of request.body) {
    size += piece.byteLength;
    if (size > limit) deny('FILE_TOO_LARGE', 413);
    pieces.push(piece);
  }
  if (!size) invalid();
  return Buffer.concat(pieces, size);
}

async function inspectedUpload(request, actor, profile) {
  const kind = request.headers.get('x-asset-kind');
  const requestId = request.headers.get('x-request-id');
  let name;
  try { name = filename(decodeURIComponent(request.headers.get('x-asset-name') ?? '')); } catch { invalid(); }
  if (!assetKind(kind) || !assetId(requestId) || !name || request.headers.get('content-type') !== assetMime(kind)) invalid();
  const bytes = await bodyBytes(request, assetLimit(kind,profile));
  let png;
  if (isPdf(kind)) {
    await validateResumePdf(bytes);
  } else if(profile==='png-v2'){
    if(!validateBoundedPNG(bytes,{mime_type:'image/png',maxPixels:2000000}).valid)invalid();
  } else {
    png = await preparePrivatePng({
      request_id: requestId, site_id: actor.siteId, original_filename: name,
    }, assetMime(kind), bytes);
  }
  const digest = png?.prepare.sha256 ?? await sha256(bytes);
  const fingerprint = await sha256(new TextEncoder().encode(JSON.stringify(['upload', kind, name, digest, bytes.length])));
  return { requestId, kind, name, bytes, size:bytes.length, digest, fingerprint, png };
}

function receipt(value, requestId) {
  const result = parseReceipt(value, requestId);
  if (!result) deny('ASSET_UNAVAILABLE', 503);
  return Response.json(result);
}

// Private service binding, consumed only by the isolated Users Worker.
// Authority must resolve an active native Session, site ownership and current
// Grant. The repository must recheck them in each effect transaction.
export function createPrivateAssetAdapter(options) {
  return assetAdapter(options,origin);
}

// Only this separate binding may advertise or admit ordinary uploads. Its
// repository and native transport must establish their own current authority.
export function createOwnerUploadAdapter({authority,repository,transport,uploadCapabilities,observeWrite}) {
  if(![authority,repository?.admitUpload,repository?.sealReady,repository?.lookupUpload,
    transport?.writeAndVerify,uploadCapabilities].every(value=>typeof value==='function'))
    return deny('NATIVE_STORAGE_UNPROVEN',503);
  return assetAdapter({authority,repository,transport,observeWrite},ownerUploadOrigin,uploadCapabilities);
}

// V41 checks the actual password session and site in the signed SQL.
export function createV41OwnerUploadAdapter({authority,repository,transport,uploadCapabilities,profile}) {
  if(![authority,repository?.admitUpload,repository?.sealReady,repository?.lookupUpload,
     transport?.writeAndVerify,uploadCapabilities].every(value=>typeof value==='function'))
    return deny('NATIVE_STORAGE_UNPROVEN',503);
  return assetAdapter({authority,repository,transport},ownerUploadOrigin,uploadCapabilities,true,profile);
}
function assetAdapter({authority,repository,transport,observeWrite},endpoint,uploadCapabilities,v41Session=false,profile=undefined) {
  const ordinary=typeof uploadCapabilities==='function';
  return async function handle(request) {
    const target = new URL(request.url);
    if (target.origin !== endpoint || target.search || !/^\/api\/files(?:\/|$)/.test(target.pathname) || request.headers.has('cookie')) return new Response(null, {status:404});
    const parts = target.pathname.split('/');
    const lookup=request.method==='GET'&&parts.length===5&&parts[3]==='operations'&&assetId(parts[4]);
    const status=request.method==='GET'&&target.pathname===ownerUploadCapabilitiesPath;
    const upload=request.method==='POST'&&target.pathname==='/api/files/upload';
    if(ordinary&&!lookup&&!status&&!upload)return new Response(null,{status:404});
    let writeKey;
    let uploadAdmitted = false;
    let observation;
    const finish=state=>{
      const notify=observation;
      observation=undefined;
      notify?.(state);
    };
    function writeReceipt(value){
      const response=receipt(value,writeKey);
      finish(value.state);
      return response;
    }
    try {
      const actor = await authority(request);
      if (!actor || (![actor.uid, actor.sid, actor.siteId].every(assetId) || (!v41Session&&!assetId(actor.grantId)))) deny();
      const {method} = request;
      if(ordinary&&status){
        const caps=readOwnerUploadCapabilities(await uploadCapabilities(actor,request.signal));
        if(caps.siteId!==actor.siteId)deny('BUSINESS_DENIED',403);
        return Response.json(caps,{headers:{'Cache-Control':'no-store'}});
      }
      if (method === 'GET' && target.pathname === '/api/files') {
        const catalog = parseCatalog(await repository.catalog(actor));
        if (!catalog || catalog.siteId !== actor.siteId) deny('ASSET_UNAVAILABLE', 503);
        return Response.json(catalog);
      }
      if (lookup) {
        const found=ordinary?await repository.lookupUpload(actor,parts[4],request.signal):await repository.lookup(actor,parts[4]);
        return receipt(found,parts[4]);
      }
      if (method === 'GET' && parts.length === 5 && assetId(parts[3]) && parts[4] === 'content') {
        const expected = request.headers.get(expectedAssetSha256Header);
        if (expected !== null && !assetSha256(expected)) invalid();
        const ready = await repository.ready(actor, parts[3]);
        if (!ready || ready.siteId !== actor.siteId || ready.id !== parts[3] || ready.state !== 'ready' ||
            (expected !== null && ready.sha256 !== expected)) unavailable();
        const bytes = await transport.readReady(actor, ready, request.signal);
        if (!(bytes instanceof Uint8Array) || bytes.length !== ready.size || await sha256(bytes) !== ready.sha256) unavailable();
        await repository.confirmCurrent(actor);
        const mime = assetMime(ready.kind);
        if (mime === 'image/png') {
          const checked = await privatePngResponse({site_id:actor.siteId, asset_id:ready.id}, ready.png, bytes);
          await checked.body?.cancel();
        }
        return new Response(bytes, {headers:{'content-type':mime,'x-asset-sha256':ready.sha256}});
      }
      if (method === 'POST' && target.pathname === '/api/files/reference') {
        if (request.headers.get('content-type') !== 'application/json') invalid();
        const bytes = await bodyBytes(request, 2048);
        let command;
        try { command = referenceCommand(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes))); } catch { invalid(); }
        if (!command) invalid();
        writeKey = command.requestId;
        const digest = await sha256(new TextEncoder().encode(JSON.stringify(['reference', command.slot, command.assetId, command.expectedRevision])));
        observation=observeWrite?.({operation:'reference',actor,intent:{...command,fingerprint:digest}});
        return writeReceipt(await repository.reference(actor, command, digest));
      }
      if (upload) {
        if(ordinary){
          const kind=request.headers.get('x-asset-kind');
          if(!assetKind(kind))invalid();
          const caps=readOwnerUploadCapabilities(await uploadCapabilities(actor,request.signal));
          if(caps.siteId!==actor.siteId||!(isPdf(kind)?caps.pdf:caps.png))return deny('NATIVE_STORAGE_UNPROVEN',503);
        }
        const input = await inspectedUpload(request, actor, profile);
        writeKey = input.requestId;
        const {bytes, png, ...intent} = input;
        // A settled receipt can replay. A previously admitted operation is
        // never dispatched again; recovery is an independent original-key read.
        observation=observeWrite?.({operation:'upload',actor,intent});
        const admission = await repository.admitUpload(actor,intent,request.signal);
        if (!admission.claim) return writeReceipt(admission.receipt);
        uploadAdmitted = true;
        const proof = await transport.writeAndVerify(actor, admission.claim, {bytes, png}, request.signal);
        return writeReceipt(await repository.sealReady(actor, admission.claim, proof, request.signal));
      }
      return new Response(null, {status:404});
    } catch (error) {
      const status = error instanceof BusinessError && allowed.has(error.status) ? error.status : 503;
      if (writeKey && (uploadAdmitted || status === 503)) {
        finish('unknown');
        return Response.json({requestId:writeKey, state:'unknown'}, {status:503});
      }
      finish('rejected');
      return Response.json({code:status === 503 ? 'ASSET_UNAVAILABLE' : error.code}, {status});
    }
  };
}
