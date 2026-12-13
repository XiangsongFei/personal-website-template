import {assetLimit,assetSha256} from '../../../lib/assets/contract.ts';
import {assetObjectKey,ASSET_BUCKET} from '../../../lib/business/asset-protocol.mjs';
import {nativeStorageRegistryRole} from '../../../lib/assets/postgres-native-witness.node.mjs';
import {eligible,requireScope,validId} from './window.mjs';
import {currentPublication} from './visitor.mjs';

function checkImage(item,id,objectKey){
  requireScope(['avatar','image'].includes(item.kind)&&validId(id)&&validId(item.objectVersion)&&
    assetSha256(item.sha256)&&Number.isSafeInteger(item.size)&&item.size>0&&item.size<=assetLimit(item.kind)&&
    objectKey===assetObjectKey({site_id:item.siteId,asset_id:id,object_version:item.objectVersion,mime_type:'image/png'}));
}

// Issuance and witness collection are separate dependencies. The receiver
// retains the actual Storage transport, byte bounds, SHA-256 and proof checks.
function channel(scope,issue,witness,operations){
  requireScope(typeof issue==='function'&&typeof witness==='function'&&issue!==witness);
  const pending=new Map();
  async function lease(order,signal,check,onProof){
    scope.live();
    signal.throwIfAborted();
    const permit=await issue(Object.freeze({...order,target:scope.target,windowId:scope.windowId}),signal);
    const {id,uid,sid,objectKey,role,expiresAt}=permit;
    const valid=()=>{
      signal.throwIfAborted();
      scope.live();
      requireScope(Number.isSafeInteger(expiresAt)&&expiresAt<=scope.until&&Date.now()<expiresAt);
    };
    valid();
    requireScope([id,uid,sid].every(validId)&&!scope.sites.some(x=>x.ownerId===uid)&&
      permit.target===scope.target&&permit.windowId===scope.windowId&&
      permit.operation===order.operation&&permit.nativeVersion===order.nativeVersion&&
      role==='authenticated'&&objectKey===order.objectKey&&typeof permit.withCredential==='function');
    for(const [key,entry] of pending)if(entry.expiresAt<=Date.now())pending.delete(key);
    requireScope(!pending.has(id)&&pending.size<128);
    const entry={uid,sid,operation:order.operation,objectKey,nativeVersion:order.nativeVersion,expiresAt,valid,check,onProof,used:false};
    pending.set(id,entry);
    signal.addEventListener('abort',()=>{if(pending.get(id)===entry)pending.delete(id);},{once:true});
    return {id,uid,sid,role,objectKey,async withCredential(send){
      requireScope(pending.get(id)===entry&&!entry.used);
      entry.used=true;
      await check();
      valid();
      let sent=false;
      return permit.withCredential(async credential=>{
        requireScope(!sent);
        sent=true;
        await check();
        valid();
        return send(credential);
      });
    }};
  }
  async function observe(input){
    const {leaseId,operation,objectKey,nativeVersion,requestId,signal}=input;
    const entry=pending.get(leaseId);
    requireScope(entry?.used&&operations.includes(operation)&&validId(requestId)&&
      operation===entry.operation&&objectKey===entry.objectKey&&nativeVersion===entry.nativeVersion);
    pending.delete(leaseId);
    entry.valid();
    const data=await witness({leaseId,operation,objectKey,nativeVersion,requestId},signal);
    await entry.check();
    entry.valid();
    requireScope(data?.allowed===true&&data.bucket===ASSET_BUCKET&&data.requestId===requestId&&
      data.leaseId===leaseId&&data.operation===operation&&data.objectKey===objectKey&&
      data.uid===entry.uid&&data.sid===entry.sid&&validId(data.nativeVersion)&&
      data.role==='authenticated'&&data.sessionUser==='supabase_storage_admin'&&data.effectiveRole==='authenticated'&&
      (operation==='create'?data.committed===true&&data.registryRole===nativeStorageRegistryRole&&
        typeof data.committedXid==='string'&&/^[1-9][0-9]{0,19}$/.test(data.committedXid):
        data.noCache===true&&data.nativeVersion===nativeVersion));
    const proof=Object.freeze({...data});
    entry.onProof?.(proof);
    return proof;
  }
  return {lease,observe};
}

export function uploadBindings(scope,{issue,witness,readAdmission}){
  const io=channel(scope,issue,witness,['create','verify']);
  const creations=new WeakMap();
  return {
    async lease({actor,asset,operation,objectKey,nativeVersion,sourceProof,signal}){
      checkImage(asset,asset.id,objectKey);
      requireScope(asset.siteId===actor.siteId&&validId(asset.requestId));
      const check=()=>eligible(scope,actor,readAdmission,signal);
      await check();
      const order={operation,objectKey,nativeVersion,siteId:actor.siteId,uid:actor.uid,sid:actor.sid,
        grantId:actor.grantId,requestId:asset.requestId,size:asset.size,sha256:asset.sha256};
      if(operation==='verify'){
        const first=creations.get(sourceProof);
        requireScope(first&&first.actor===actor&&first.asset===asset&&first.key===objectKey&&
          sourceProof.nativeVersion===nativeVersion);
        creations.delete(sourceProof);
        order.createRequestId=sourceProof.requestId;
      }else requireScope(operation==='create'&&nativeVersion===undefined&&sourceProof===undefined);
      const onProof=operation==='create'?proof=>creations.set(proof,{actor,asset,key:objectKey}):undefined;
      const permit=await io.lease(order,signal,check,onProof);
      requireScope(permit.sid!==actor.sid);
      if(operation==='verify')requireScope(permit.uid===sourceProof.uid&&permit.sid===sourceProof.sid&&permit.id!==sourceProof.leaseId);
      return permit;
    },
    observe:io.observe,
  };
}

export function mediaBindings(scope,{issue,witness,readCheckpoint}){
  const io=channel(scope,issue,witness,['read']);
  return {
    async leaseVersion(selected,signal){
      const {siteId,hostname,assetId,nativeVersion,objectKey,snapshotId,publicationRevision,referenceId}=selected;
      const site=scope.select(siteId);
      checkImage(selected,assetId,objectKey);
      requireScope(hostname===site.hostname&&validId(referenceId)&&validId(nativeVersion)&&selected.version===nativeVersion);
      async function check(){
        const row=await currentPublication(scope,site,selected,readCheckpoint,signal);
        const hits=row.files.filter(f=>f.referenceId===referenceId);
        requireScope(hits.length===1&&['assetId','objectVersion','nativeVersion','kind','size','sha256']
          .every(field=>hits[0][field]===selected[field]));
      }
      await check();
      return io.lease({operation:'read',siteId,objectKey,nativeVersion,snapshotId,publicationRevision,referenceId},signal,check);
    },
    observe:io.observe,
  };
}
