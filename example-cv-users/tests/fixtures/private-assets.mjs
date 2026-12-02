// Offline transaction model. Map rows and byte versions are synthetic.
// This module is never bundled into either Worker.
import {PDFDocument, PDFName} from 'pdf-lib';
import {createPrivateAssetAdapter} from '../../lib/assets/adapter.node.mjs';
import {assetMime, maxFiles, slotKind} from '../../lib/assets/contract.ts';
import {ASSET_BUCKET, assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {deny, sha256} from '../../lib/business/protocol.mjs';

export const fixturePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAABT0lEQVR4nO3aywnDQBRDUdeVYlJAus4im1ThDhyYPH0GX1AB0sEYPJ7j/f2QixzxBuUBCCCAAAKoOAABBBBAABUHIIAAAgig4gAE0O5Aj+frOjcF+ulSIpUBWtBJGbmBlmlSTFagER2zkQ9oUMdpZAIa17EZAVQAJNLxGMmBpDoGI4AAagYy6KiNAAIIIIAAAggggAACCKA+II+RtD9AAJUDqY3U5TmTBmgLIIWRpzZ/VpuApoychbndUQm0ZhTpyQ2zViCeoDGXW7ykR1wiUnys5oAMNAYmFZBZR2ckAYroiIyGgYI0IqZJoLiLwmgMKC4iMpoBilvojAaA4gpSo3+B4vvVRgApgeLLDUbrQPHNHqNFoPhamxFAAqD4TqcRQNNA8YVmI4AAcgLFt/mNAALIBhRfFTECCCCAAAIIoMIABBBAAAFUHIAAAgigDYBOjsgtLUYyiJ8AAAAASUVORK5CYII=', 'base64');
export const fixtureReplacementPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAQklEQVR4nO3OQQ0AIAwAsbnAFaoQjguOR5MK6Kx9vjL5QEhISKgeCAkJCdUDISEhoXogJCQkVA+EhISE6oGQkNBjF+SUMXln76k9AAAAAElFTkSuQmCC','base64');
export async function fixturePdf(active = false, title) {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  if (title) pdf.setTitle(title);
  if (active) pdf.catalog.set(PDFName.of('OpenAction'), PDFName.of('Print'));
  return pdf.save({useObjectStreams:false});
}

const missing = () => deny('ASSET_NOT_AVAILABLE', 404);
const conflict = () => deny('ASSET_CONFLICT', 409);
const unknown = requestId => ({requestId, state:'unknown'});

export function privateAssetsFixture({auth, accounts, siteIds, now = Date.now, projectIdsFor}) {
  const sites = new Map(accounts.map((uid, i) => [uid, {
    siteId:siteIds[i], grantId:crypto.randomUUID(), revoked:false, expires:Infinity,
    revision:0, files:new Map(), operations:new Map(), references:{}, history:[], audit:[],
    projects:new Set([crypto.randomUUID()]),
  }]));
  const objects = new Map();
  const controls = {lost:false, hold:false, corrupt:false, rollback:false, pdf:true, changedCatalogRead:0, readOnly:false};
  const hits = [];
  function get(actor) {
    const site = sites.get(actor.uid);
    const current = auth.principal(actor.request);
    if (!site || site.revoked || !current || current.sid !== actor.sid ||
      site.siteId !== actor.siteId || site.grantId !== actor.grantId || now() >= site.expires) deny();
    if (projectIdsFor) site.projects = new Set(projectIdsFor(site.siteId));
    return site;
  }
  function original(site, actor, key, fingerprint) {
    const operation = site.operations.get(key);
    if (!operation) return;
    if (operation.sid !== actor.sid || operation.fingerprint !== fingerprint) conflict();
    return operation.receipt;
  }
  const repository = {
    async catalog(actor) {
      const site = get(actor);
      const projectIds = [...site.projects];
      const references = Object.fromEntries(Object.entries(site.references).filter(([slot]) =>
        slotKind(slot) !== 'image' || site.projects.has(slot.slice(8))));
      const changed = controls.changedCatalogRead > 0 && --controls.changedCatalogRead === 0;
      return {siteId:site.siteId, revision:site.revision + Number(changed), projectIds, references,
        files:[...site.files.values()].filter(file => file.state === 'ready'),
        capabilities:controls.readOnly?{png:false,pdf:false,reference:false}:{png:true,pdf:controls.pdf}};
    },
    confirmCurrent: get,
    async ready(actor, id) {
      const value = get(actor).files.get(id);
      if (value?.state !== 'ready') missing();
      return value;
    },
    async lookup(actor, key) {
      const operation = get(actor).operations.get(key);
      return operation?.sid === actor.sid ? operation.receipt : unknown(key);
    },
    async admitUpload(actor, input) {
      const site = get(actor);
      if(controls.readOnly)deny();
      const prior = original(site, actor, input.requestId, input.fingerprint);
      if (prior) return {receipt:prior};
      if (assetMime(input.kind) === 'application/pdf' && !controls.pdf) deny();
      if (site.files.size >= maxFiles) conflict();
      const {requestId,kind,name,digest,fingerprint,bytes,size} = input;
      assertNoBytes(bytes);
      const id = crypto.randomUUID(), objectVersion = crypto.randomUUID();
      const png = {site_id:site.siteId,asset_id:id,object_version:objectVersion,
        mime_type:assetMime(kind),bucket_id:ASSET_BUCKET};
      png.object_key = assetObjectKey(png);
      const receipt = {requestId,state:'pending',assetId:id};
      const claim = {id, siteId:site.siteId, objectVersion, kind, name, size, sha256:digest, requestId, png};
      site.files.set(id, { ...claim, state:'pending' });
      site.operations.set(requestId, {sid:actor.sid,fingerprint,receipt});
      return {claim};
    },
    async sealReady(actor, claim, verified) {
      const site = get(actor);
      const file = site.files.get(claim.id);
      const operation = site.operations.get(claim.requestId);
      if (file.state !== 'pending' || operation.sid !== actor.sid || verified.sha256 !== claim.sha256 ||
          verified.size !== claim.size || verified.version !== claim.objectVersion || verified.key !== claim.png.object_key) conflict();
      if (controls.rollback) deny('COMMIT_UNKNOWN', 503);
      const receipt = {requestId:claim.requestId,state:'ready',assetId:claim.id};
      site.files.set(claim.id, {...file, state:'ready', size:verified.size,
        png:{...file.png,state:'ready',byte_size:verified.size,sha256:claim.sha256}});
      operation.receipt = receipt;
      site.audit.push({type:'upload',assetId:claim.id,requestId:claim.requestId});
      if (controls.lost) {
        controls.lost = false;
        deny('COMMIT_UNKNOWN', 503);
      }
      return receipt;
    },
    async reference(actor, command, fingerprint) {
      const {requestId, slot, assetId, expectedRevision} = command;
      const site = get(actor);
      if(controls.readOnly)deny();
      const previous = original(site, actor, requestId, fingerprint);
      if (previous) return previous;
      if (expectedRevision !== site.revision) conflict();
      const kind = slotKind(slot);
      if (kind === 'image' && !site.projects.has(slot.slice(8))) missing();
      const file = site.files.get(assetId);
      if (assetId !== null && (file?.state !== 'ready' || file.kind !== kind)) missing();
      if (controls.rollback) deny('COMMIT_UNKNOWN', 503);
      if ((site.references[slot] ?? null) !== assetId) {
        if (assetId === null) delete site.references[slot];
        else site.references[slot] = assetId;
        site.revision++;
        site.history.push(Object.freeze({...site.references}));
        site.audit.push({type:'reference',assetId,slot,requestId});
      }
      const receipt = {requestId,state:'ready',assetId:assetId??undefined,revision:site.revision};
      site.operations.set(requestId, {sid:actor.sid,fingerprint,receipt});
      return receipt;
    },
  };
  const transport = {
    async readReady(actor, ready) {
      get(actor);
      const object = objects.get(ready.png.object_key);
      if (!object || object.version !== ready.objectVersion) missing();
      const bytes = Buffer.from(object.bytes);
      if (controls.corrupt) bytes[bytes.length - 1] ^= 1;
      return bytes;
    },
    async writeAndVerify(actor, claim, {bytes}) {
      get(actor);
      if (controls.hold) deny('COMMIT_UNKNOWN', 503);
      const key = claim.png.object_key;
      if (objects.has(key)) conflict();
      objects.set(key, {version:claim.objectVersion,bytes:Buffer.from(bytes)});
      const verified = objects.get(key);
      if (await sha256(verified.bytes) !== claim.sha256) missing();
      return {key, version:verified.version, size:verified.bytes.length, sha256:claim.sha256};
    },
  };
  const handle = createPrivateAssetAdapter({
    async authority(request) {
      const current = auth.principal(request);
      const site = current && sites.get(current.id);
      if (!site) return;
      const principal = {uid:current.id,sid:current.sid,siteId:site.siteId,grantId:site.grantId,request};
      get(principal);
      return principal;
    },
    repository, transport,
  });
  return {sites, objects, controls, hits, async handle(request) {
    hits.push({method:request.method,path:new URL(request.url).pathname});
    return handle(request);
  }};
}

function assertNoBytes(bytes) {
  if (bytes !== undefined) throw Error('Repository must not receive upload bytes');
}
