import {ASSET_BUCKET,assetObjectKey} from '../../../lib/business/asset-protocol.mjs';
import {createNativeAssetStorage} from '../../../lib/assets/native-storage.node.mjs';
import {nativeStorageRegistryRole} from '../../../lib/assets/postgres-native-witness.node.mjs';
import {assetSha256,assetLimit,slotKind} from '../../../lib/assets/contract.ts';
import {mediaBindings,uploadBindings} from '../pair/storage.mjs';
import {requireScope as check,validId,label,eligible} from '../pair/window.mjs';

const native={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
const nativeRoles={create:native,verify:native,read:native};

// Separate sources. Never infer the database caller from a successful HTTP
// response or infer a commit from a log line. No signed URL or upsert.
export function hostedWitness(scope,{gateway,policy,committed}){
  const sources=[gateway,policy,committed];
  check(new Set(sources).size===3&&sources.every(fn=>typeof fn==='function'));
  return async(input,signal)=>{
    const {requestId,operation,objectKey,nativeVersion,leaseId}=input;
    const create=operation==='create';
    signal.throwIfAborted();
    scope.live();
    check([requestId,leaseId].every(validId)&&['create','read','verify'].includes(operation)&&
      (create?nativeVersion===undefined:validId(nativeVersion)));
    const [site,asset,version,...rest]=objectKey.split('/');
    scope.select(site);
    check(!rest.length&&validId(asset)&&version.endsWith('.png')&&validId(version.slice(0,-4)));
    const [a,b]=await Promise.all([gateway(requestId,signal),policy(requestId,signal)]);
    check(a.length===1&&b.length===(create?2:1));
    const [http]=a;
    const db=b.find(r=>r.type==='caller');
    const registry=b.find(r=>r.type==='registry');
    check(db&&(!create||registry));
    for(const r of [http,...b])check(r.target===scope.target&&r.requestId===requestId&&
      r.bucket===ASSET_BUCKET&&r.objectKey===objectKey&&r.operation===operation);
    check(http.noCache===true&&http.method===(create?'POST':'GET')&&
      (http.status===200||(create&&http.status===201))&&db.sessionUser===native.sessionUser&&
      db.effectiveRole===native.effectiveRole&&db.allowed===true&&db.leaseId===leaseId&&
      [db.uid,db.sid,http.nativeVersion].every(validId)&&http.uid===db.uid&&http.sid===db.sid);
    const proof={requestId,operation,objectKey,leaseId,bucket:ASSET_BUCKET,uid:db.uid,sid:db.sid,
      nativeVersion:http.nativeVersion,role:'authenticated',allowed:true,...native};
    if(create){
      check(db.nativeVersion===null&&registry.nativeVersion===http.nativeVersion&&
        registry.sessionUser===native.sessionUser&&registry.effectiveRole===nativeStorageRegistryRole&&
        registry.uid===db.uid&&registry.xid===db.xid&&typeof db.xid==='string'&&
        /^[1-9][0-9]{0,19}$/.test(db.xid)&&BigInt(db.xid)<2n**64n);
      const rows=await committed([ASSET_BUCKET,objectKey,http.nativeVersion,db.xid],signal);
      check(rows.length===1&&rows[0].ownerUid===db.uid&&rows[0].version===http.nativeVersion&&
        rows[0].xmin===String(BigInt(db.xid)%4294967296n)&&rows[0].committed===true);
      Object.assign(proof,{committed:true,registryRole:registry.effectiveRole,committedXid:db.xid});
    }else{
      check(db.nativeVersion===nativeVersion&&http.nativeVersion===nativeVersion);
      proof.noCache=true;
    }
    signal.throwIfAborted();
    scope.live();
    return Object.freeze(proof);
  };
}

// Exactly six independently sealed upload intents. A changed request ID
// cannot turn an uncertain upload into a fresh object.
export function uploadPlan(scope,items){
  check(Array.isArray(items)&&items.length===6);
  const keys=new Map();
  const slots=new Set();
  for(const item of items){
    const {siteId,requestId,kind,size,sha256,edition}=item;
    const site=scope.select(siteId);
    check(['avatar','image'].includes(kind)&&validId(requestId)&&!keys.has(requestId)&&
      Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind)&&assetSha256(sha256)&&
      (edition===1||(site.slot===1&&edition===2)));
    slots.add([site.slot,kind,edition].join('/'));
    keys.set(requestId,Object.freeze({siteId,requestId,kind,size,sha256,edition}));
  }
  check(slots.size===6);
  for(const kind of ['avatar','image']){
    const alice=[...keys.values()].filter(x=>x.kind===kind&&scope.select(x.siteId).slot===1);
    check(alice[0].sha256!==alice[1].sha256);
  }
  return (asset)=>{
    const intent=keys.get(asset.requestId);
    check(intent&&['siteId','kind','size','sha256'].every(key=>intent[key]===asset[key]));
    return intent;
  };
}

export function privateBucket(scope,{publishableKey,fetcher,issue,witness,readAdmission,
  readCheckpoint,plan,reserve,proof}){
  check([issue,witness,fetcher,plan,reserve,proof,readAdmission,readCheckpoint].every(f=>typeof f==='function'));
  const base={storageOrigin:scope.storageOrigin,publishableKey,fetcher,nativeRoles};
  check(scope.storageOrigin==='https://'+scope.target+'.supabase.co');
  const uploads=uploadBindings(scope,{issue,witness,readAdmission});
  const write=createNativeAssetStorage({...base,proof,...uploads});
  const media=mediaBindings(scope,{issue,witness,readCheckpoint});
  const read=createNativeAssetStorage({...base,observe:media.observe,
    lease:({operation,asset})=>{check(operation==='read');return asset.permit;},
    proof(){throw Error('DH1_READ_ONLY');}});
  return Object.freeze({
    async writeAndVerify(actor,asset,payload,signal){
      signal.throwIfAborted();
      scope.live();
      const intent=plan(asset);
      check(intent.siteId===actor.siteId&&validId(asset.id)&&validId(asset.objectVersion)&&
        payload.bytes instanceof Uint8Array&&payload.bytes.length===intent.size&&label(payload.bytes)===intent.sha256);
      await eligible(scope,actor,readAdmission,signal);
      signal.throwIfAborted();
      check(await reserve(intent,signal)===true);
      return write.writeAndVerify(actor,asset,payload,signal);
    },
    async readPinned(selected,signal){
      const permit=await media.leaseVersion(selected,signal);
      return read.readReady({siteId:selected.siteId,uid:permit.uid,sid:permit.sid},
        {...selected,id:selected.assetId,permit},signal);
    },
  });
}

export function selectImage(release,request){
  check(release.origin==='https://'+request.hostname&&release.snapshotId===request.snapshotId&&
    release.siteId===request.siteId&&release.publicationRevision===request.publicationRevision&&
    [request.referenceId,request.version,request.siteId,request.snapshotId,request.assetId].every(validId));
  const refs=release.references.filter(x=>x.referenceId===request.referenceId);
  check(refs.length===1);
  const {slot}=refs[0];
  const kind=slotKind(slot),material=release.snapshot.material;
  const files=material.files.filter(f=>f.slot===slot);
  check(['avatar','image'].includes(kind)&&files.length===1&&release.references.filter(x=>x.slot===slot).length===1&&
    !(kind==='image'&&material.appearance?.hidden?.includes('projects')));
  const {assetId,nativeVersion,objectVersion,sha256,size}=files[0];
  check(request.assetId===assetId&&nativeVersion===request.version&&files[0].kind===kind&&validId(objectVersion)
    &&assetSha256(sha256)&&Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind));
  const objectKey=assetObjectKey({site_id:request.siteId,asset_id:assetId,object_version:objectVersion,mime_type:'image/png'});
  return Object.freeze({...request,objectVersion,nativeVersion,kind,size,sha256,objectKey});
}
