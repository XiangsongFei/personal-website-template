import {ASSET_BUCKET,assetObjectKey} from '../business/asset-protocol.mjs';
import {deny,sha256,uuid} from '../business/protocol.mjs';
import {assetMime,parseReceipt} from './contract.ts';
import {nativeStorageRegistryRole} from './postgres-native-witness.node.mjs';

const fail=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
const authoriseSql='SELECT site_private.s49_authorize_verify($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::xid8,$6::uuid) AS result';
const sealSql='SELECT site_private.s49_seal_verified_file($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text) AS result';

function keyFor(actor,asset){
  if(!uuid(asset?.permitId)||!uuid(asset?.requestId)||asset.siteId!==actor.siteId)fail();
  return assetObjectKey({site_id:actor.siteId,asset_id:asset.id,object_version:asset.objectVersion,mime_type:assetMime(asset.kind)});
}

function validateWitness(evidence,key,operation){
  if(!evidence||evidence.objectKey!==key||evidence.operation!==operation||evidence.bucket!==ASSET_BUCKET||
    evidence.allowed!==true||evidence.role!=='authenticated'||evidence.sessionUser!=='supabase_storage_admin'||
    evidence.effectiveRole!=='authenticated'||![evidence.uid,evidence.sid,evidence.leaseId,evidence.requestId,evidence.nativeVersion].every(uuid))fail();
  if(operation==='create'&&(evidence.committed!==true||evidence.registryRole!==nativeStorageRegistryRole||
    !/^[1-9][0-9]{0,19}$/.test(evidence.committedXid)))fail();
  if(operation==='verify'&&evidence.noCache!==true)fail();
}

export function nativeSealFingerprint(asset,create,verify){
  return sha256(Buffer.from(JSON.stringify([
    's49-native-v1',asset.permitId,asset.requestId,create.requestId,create.committedXid,
    verify.requestId,verify.leaseId,verify.nativeVersion,asset.size,asset.sha256,
  ])));
}

// The supplied executor is the separate verifier-login connection. Only
// evidence already correlated with the two native logs reaches this adapter.
export function createVerifierControl({execute}){
  if(typeof execute!=='function')fail();
  const authorizations=new Map();
  const sealedEvidence=new WeakMap();
  async function command(sql,args,signal){
    const rows=await execute(sql,args,signal);
    if(!Array.isArray(rows)||rows.length!==1||!rows[0]?.result)fail();
    return rows[0].result;
  }
  return {
    async authorizeVerify(actor,asset,sourceProof,traceId,signal){
      const objectKey=keyFor(actor,asset);
      validateWitness(sourceProof,objectKey,'create');
      if(!uuid(traceId)||!uuid(asset.authorizeVerifyKey)||traceId===sourceProof.requestId||
        sourceProof.uid===actor.uid||sourceProof.sid===actor.sid)fail();
      const lease=await command(authoriseSql,[
        asset.permitId, asset.authorizeVerifyKey, sourceProof.requestId, sourceProof.nativeVersion,
        sourceProof.committedXid, traceId,
      ],signal);
      if(!uuid(lease.id)||lease.traceId!==traceId||lease.objectKey!==objectKey||lease.role!=='authenticated'||
        lease.uid!==sourceProof.uid||lease.sid!==sourceProof.sid||lease.nativeVersion!==sourceProof.nativeVersion)fail();
      authorizations.set(traceId,{actor,permit:asset.permitId,create:sourceProof.requestId,lease:lease.id});
      return lease;
    },
    proof({actor,asset,create,verify}){
      const objectKey=keyFor(actor,asset);
      validateWitness(create,objectKey,'create');
      validateWitness(verify,objectKey,'verify');
      const pending=authorizations.get(verify.requestId);
      if(!pending||pending.actor!==actor||pending.permit!==asset.permitId||pending.create!==create.requestId||pending.lease!==verify.leaseId||
        create.nativeVersion!==verify.nativeVersion||create.uid!==verify.uid||create.sid!==verify.sid)fail();
      authorizations.delete(verify.requestId);
      const handle=Object.freeze({});
      sealedEvidence.set(handle,{actor,permit:asset.permitId,create,verify});
      return handle;
    },
    async sealReady(actor,asset,proof){
      const held=sealedEvidence.get(proof);
      if(!held||held.actor!==actor||held.permit!==asset.permitId)fail();
      sealedEvidence.delete(proof);
      const {create,verify}=held;
      const fingerprint=await nativeSealFingerprint(asset,create,verify);
      const raw=await command(sealSql,[
        asset.permitId,asset.requestId,verify.requestId,verify.nativeVersion,asset.size,asset.sha256,fingerprint,
      ]);
      const result=parseReceipt(raw,asset.requestId);
      if(!result||result.state!=='ready'||result.assetId!==asset.id)fail();
      return result;
    },
  };
}
