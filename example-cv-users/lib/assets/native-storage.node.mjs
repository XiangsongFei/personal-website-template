import {randomUUID} from 'node:crypto';
import {ASSET_BUCKET, assetObjectKey} from '../business/asset-protocol.mjs';
import {BusinessError, deny, sha256, uuid} from '../business/protocol.mjs';
import {assetKind, assetLimit, assetMime} from './contract.ts';
import {servedFromGatewayCache} from './gateway-response.mjs';

const unavailable = () => deny('NATIVE_STORAGE_UNPROVEN', 503);

// The binding supplies an approved authority for the current owner, a
// distinct leased writer/verifier and an independent native observation.
// It has no fallback to service_role, a signed URL, or an unauthenticated read.
export function createNativeAssetStorage({
  storageOrigin, publishableKey, fetcher, lease, observe, proof, nativeRoles, deployment = 'gateway',
}) {
  const origin = new URL(storageOrigin);
  const standalone = deployment === 'standalone-loopback';
  const permittedOrigin = standalone
    ? origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Boolean(origin.port)
    : deployment === 'gateway' && origin.protocol === 'https:';
  const roleName = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,62}$/.test(value);
  const expectedRoles = Object.fromEntries(['create','verify','read'].map(operation=>{
    const role = nativeRoles?.[operation];
    if (!roleName(role?.sessionUser) || !roleName(role?.effectiveRole)) unavailable();
    return [operation,{sessionUser:role.sessionUser,effectiveRole:role.effectiveRole}];
  }));
  if (origin.origin !== storageOrigin || !permittedOrigin ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey) ||
      ![fetcher, lease, observe, proof].every(fn => typeof fn === 'function')) unavailable();

  function key(actor, asset) {
    if (asset.siteId !== actor.siteId || !assetKind(asset.kind) ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > assetLimit(asset.kind) ||
      !/^[0-9a-f]{64}$/.test(asset.sha256)) unavailable();
    return assetObjectKey({site_id:actor.siteId, asset_id:asset.id, object_version:asset.objectVersion, mime_type:assetMime(asset.kind)});
  }

  async function send(actor, asset, operation, objectKey, nativeVersion, signal, body, sourceProof) {
    // Reserve this exact trace identity before the native request. Binding it
    // afterwards would leave an uncorrelated permit during policy evaluation.
    const readTraceId = operation==='read' ? asset.readTraceId : undefined;
    const traceId = standalone ? (readTraceId??randomUUID()) : undefined;
    if(standalone&&!uuid(traceId))unavailable();
    const step = await lease({actor,asset,operation,objectKey,nativeVersion,traceId,sourceProof,signal});
    if (!step || !uuid(step.uid) || !uuid(step.sid) || !uuid(step.id) || step.objectKey !== objectKey ||
      step.role !== 'authenticated' || (standalone && step.traceId !== traceId) || typeof step.withCredential !== 'function') unavailable();
    if (operation === 'read' ? step.uid !== actor.uid || step.sid !== actor.sid :
      step.uid === actor.uid || step.sid === actor.sid) unavailable();
    const create = operation === 'create';
    const route = create ? '/object/' : '/object/authenticated/';
    const target = new URL((standalone ? '' : '/storage/v1') + route + ASSET_BUCKET + '/' + objectKey, origin);
    if (!create) {
      if (!uuid(nativeVersion)) unavailable();
      target.searchParams.set('versionId', nativeVersion);
    }
    const headers = new Headers({apikey:publishableKey,'Cache-Control':'no-store'});
    // Standalone Storage consumes this ID in its native trace context. The
    // response carries no gateway-generated ID, so independent observation
    // must prove the same correlation and original native object version.
    if (traceId) headers.set('sb-request-id', traceId);
    if (create) {
      headers.set('Content-Type',assetMime(asset.kind));
      headers.set('x-upsert','false');
    }
    signal?.throwIfAborted();
    const response = await step.withCredential(token => {
      if (typeof token !== 'string' || !/^\S+$/.test(token)) unavailable();
      headers.set('Authorization','Bearer '+token);
      return fetcher(target.href,{
        method:create?'POST':'GET',body,headers,signal,redirect:'error',cache:'no-store',
      });
    });
    // Bytes served by a gateway cache cannot satisfy a native Storage lease.
    if (!standalone && servedFromGatewayCache(response.headers)) {
      await response.body?.cancel().catch(() => {});
      return unavailable();
    }
    const responseId = response.headers.get('sb-request-id');
    const requestId = traceId ?? responseId;
    if (!(create ? [200,201].includes(response.status) : response.status === 200) ||
      response.redirected || !uuid(requestId) || (traceId && responseId && responseId !== traceId)) {
      await response.body?.cancel();
      if (!create && operation === 'read' && [401,403,404].includes(response.status)) {
        if (response.status === 404) deny('ASSET_NOT_AVAILABLE',404);
        deny();
      }
      unavailable();
    }
    try {
      let bytes;
      if (!create) {
        if (response.headers.get('content-type') !== assetMime(asset.kind) ||
          response.headers.get('content-length') !== String(asset.size) || !response.body) unavailable();
        // Stock Storage writes its response log when the stream finishes.
        // Drain the bounded body before waiting for that observation, and
        // keep the bytes private until both witnesses have been verified.
        bytes = new Uint8Array(asset.size);
        let offset = 0;
        for await (const part of response.body) {
          if (offset + part.byteLength > bytes.length) unavailable();
          bytes.set(part,offset);
          offset += part.byteLength;
        }
        if (offset !== asset.size || await sha256(bytes) !== asset.sha256) unavailable();
      }
      const evidence = await observe({requestId,operation,objectKey,nativeVersion,leaseId:step.id,signal});
      const roles = expectedRoles[operation];
      if (!evidence || evidence.sessionUser !== roles.sessionUser || evidence.effectiveRole !== roles.effectiveRole || evidence.requestId !== requestId || evidence.operation !== operation ||
        evidence.leaseId !== step.id || evidence.objectKey !== objectKey || evidence.bucket !== ASSET_BUCKET ||
        evidence.uid !== step.uid || evidence.sid !== step.sid || evidence.role !== step.role ||
        !uuid(evidence.nativeVersion) || (nativeVersion && evidence.nativeVersion !== nativeVersion) ||
        (!create && evidence.noCache !== true)) unavailable();
      return create?{evidence}:{bytes,evidence};
    } catch (error) {
      if (error instanceof BusinessError) throw error;
      unavailable();
    } finally {
      await response.body?.cancel().catch(() => {});
    }
  }

  return {
    async writeAndVerify(actor, asset, {bytes}, signal) {
      const objectKey = key(actor,asset);
      if (!(bytes instanceof Uint8Array) || bytes.length !== asset.size || await sha256(bytes) !== asset.sha256) unavailable();
      const create = await send(actor,asset,'create',objectKey,undefined,signal,bytes);
      const verify = await send(actor,asset,'verify',objectKey,create.evidence.nativeVersion,signal,undefined,create.evidence);
      if (verify.evidence.requestId === create.evidence.requestId) unavailable();
      return proof({actor,asset,create:create.evidence,verify:verify.evidence,signal});
    },
    async readReady(actor, asset, signal) {
      if (!uuid(asset.nativeVersion)) unavailable();
      return (await send(actor,asset,'read',key(actor,asset),asset.nativeVersion,signal)).bytes;
    },
  };
}
