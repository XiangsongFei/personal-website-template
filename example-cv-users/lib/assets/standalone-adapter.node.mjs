import {deny,uuid} from '../business/protocol.mjs';
import {createPrivateAssetAdapter} from './adapter.node.mjs';
import {createNativeAssetStorage} from './native-storage.node.mjs';
import {createPostgrestOwnerControl} from './owner-control.node.mjs';
import {createPostgresNativeWitness} from './postgres-native-witness.node.mjs';
import {createStandaloneStorageObserver} from './standalone-observer.node.mjs';
import {createVerifierControl} from './verifier-control.node.mjs';

export function createStandaloneAssetAdapter({
  socketPath, storageOrigin, publishableKey, storageLog, postgresLog, tenant,
  admitPostgrestRequest, sendStorageRequest, readOnlyQuery, executeVerifier, worker, beforeNativeCreate, observeWrite, observeOwnerRpc, observeNativeWitness,
  batchedReads=false,
}){
  if(!worker||!uuid(worker.uid)||!uuid(worker.sid)||typeof worker.withCredential!=='function')
    deny('NATIVE_STORAGE_UNPROVEN',503);
  const owner=createPostgrestOwnerControl({socketPath,admitRequest:admitPostgrestRequest,observeResponse:observeOwnerRpc,batchedReads});
  const verifier=createVerifierControl({execute:executeVerifier});
  const databaseWitness=createPostgresNativeWitness({logPath:postgresLog,readOnlyQuery});
  const observe=createStandaloneStorageObserver({logPath:storageLog,tenant,readDatabaseWitness:databaseWitness});
  const nativeRole={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
  const transport=createNativeAssetStorage({
    deployment:'standalone-loopback',storageOrigin,publishableKey,
    nativeRoles:{create:nativeRole,verify:nativeRole,read:nativeRole},
    fetcher:sendStorageRequest,proof:verifier.proof,
    async observe(context){
      const proof=await observe(context);
      observeNativeWitness?.(proof);
      return proof;
    },
    async lease({actor,asset,operation,traceId,sourceProof,signal}){
      if(operation==='read')return owner.claimRead(actor,asset,traceId,signal);
      const lease=operation==='create'?await owner.claimUpload(actor,asset,traceId,signal):
        await verifier.authorizeVerify(actor,asset,sourceProof,traceId,signal);
      if(lease.uid!==worker.uid||lease.sid!==worker.sid)deny('NATIVE_STORAGE_UNPROVEN',503);
      if(operation==='create')await beforeNativeCreate?.({actor,asset,lease:{...lease},signal});
      return {...lease,withCredential:worker.withCredential.bind(worker)};
    },
  });
  return createPrivateAssetAdapter({
    authority:owner.authority,repository:{...owner,sealReady:verifier.sealReady},transport,observeWrite,
  });
}
