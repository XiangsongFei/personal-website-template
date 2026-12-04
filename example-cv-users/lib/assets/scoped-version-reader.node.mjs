import {uuid} from '../business/protocol.mjs';
import {TARGET} from '../config.ts';
import {createNativeAssetStorage} from './native-storage.node.mjs';

const nativeRole={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};

// The protected service supplies a lease scoped to the selected version. The
// browser never supplies a Storage object key, credential or provenance.
export function createScopedVersionReader({publishableKey,fetcher,leaseVersion,observe}={}){
  if(typeof leaseVersion!=='function')throw Error('SCOPED_STORAGE_NOT_CONFIGURED');
  const storage=createNativeAssetStorage({storageOrigin:'https://'+TARGET+'.supabase.co',publishableKey,fetcher,observe,
    nativeRoles:{create:nativeRole,verify:nativeRole,read:nativeRole},
    async lease({asset,operation}){
      if(operation==='read')return asset.permit;
    },
    proof(){throw Error('SCOPED_STORAGE_READ_ONLY');},
  });
  return async(selected,signal)=>{
    signal.throwIfAborted();
    const permit=await leaseVersion(selected,signal);
    if(!uuid(permit?.uid)||!uuid(permit?.sid))throw Error('SCOPED_STORAGE_LEASE_UNAVAILABLE');
    signal.throwIfAborted();
    return storage.readReady({siteId:selected.siteId,uid:permit.uid,sid:permit.sid},
      {...selected,id:selected.assetId,permit},signal);
  };
}
