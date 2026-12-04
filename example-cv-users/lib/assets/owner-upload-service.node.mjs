import {request as unixRequest} from 'node:http';
import {Readable} from 'node:stream';
import {ASSET_BUCKET,assetObjectKey} from '../business/asset-protocol.mjs';
import {businessBinding} from '../business/binding.mjs';
import {boundAccountContext,withCredential} from '../business/identity.mjs';
import {callPostgrest} from '../business/owner-rpc.node.mjs';
import {privateRpcPreflight} from '../business/private-ingress.node.mjs';
import {BusinessError,deny,exact,sha256,uuid} from '../business/protocol.mjs';
import {TARGET} from '../config.ts';
import {matchesPublicationPeer,readPinnedPublicationHeaders,startPinnedPublicationService}
  from '../publication/owner-public-projection.node.mjs';
import {assetMime} from './contract.ts';
import {createNativeAssetStorage} from './native-storage.node.mjs';
import {createOrdinaryNativeUpload} from './owner-upload-admission.node.mjs';
import {ownerUploadCapabilitiesPath,ownerUploadOrigin} from './owner-upload-contract.ts';
import {nativeStorageRegistryRole} from './postgres-native-witness.node.mjs';

const issuer='https://'+TARGET+'.supabase.co/auth/v1';
const completion='owner_upload_completion';
const recordSql='SELECT site_private.record_owner_upload_observation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::integer,$9::text,$10::text) AS recorded';
const bearer=/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const nativeRole={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
const privateHeaders=['authorization','cache-control','x-asset-kind','x-asset-name','x-request-id'];
const forwardedHeaders=['authorization','content-type','x-asset-kind','x-asset-name','x-request-id'];
const operationPath=/^\/api\/files\/operations\/[a-f0-9-]{36}$/;
const noStore={'Cache-Control':'no-store'};
const closed=Object.freeze({status:404,headers:noStore});
const denied=Object.freeze({status:403,headers:noStore});
const unavailable=Object.freeze({status:503,headers:noStore});
const refusal=new Map([['42501',403],['22023',400],['PT404',404],['PT409',409],['PT503',503]]);
const fail=()=>deny('NATIVE_STORAGE_UNPROVEN',503);

function requireWitness(evidence,objectKey,operation){
  if(!evidence||evidence.allowed!==true||evidence.operation!==operation||evidence.bucket!==ASSET_BUCKET||
    evidence.objectKey!==objectKey||evidence.role!=='authenticated'||evidence.sessionUser!==nativeRole.sessionUser||
    evidence.effectiveRole!==nativeRole.effectiveRole||
    ![evidence.uid,evidence.sid,evidence.leaseId,evidence.requestId,evidence.nativeVersion].every(uuid))return fail();
}

export function createOwnerUploadService({enabled=false,binding,identity,publishableKey,fetcher,lease,observe,executeVerifier,
  openUnixRequest=unixRequest}={}){
  const scope=businessBinding(binding);
  if(enabled!==true||scope?.project!==TARGET||scope.authIssuer!==issuer||scope.testOnly||
    scope.privateOrigin!==ownerUploadOrigin||typeof identity?.verifyAccount!=='function'||
    ![lease,executeVerifier,openUnixRequest].every(fn=>typeof fn==='function'))return fail();

  const handles=new WeakMap();
  const proofs=new WeakMap();

  function call(handle,routine,action,args,signal){
    return withCredential(handle,async token=>{
      signal.throwIfAborted();
      const {status,json}=await callPostgrest('/rpc/'+routine,scope.socketPath,'Bearer '+token,
        JSON.stringify({action,args}),signal,openUnixRequest,3072);
      if(status===200)return json;
      if(refusal.get(json?.code)===status)throw new BusinessError(json.code,status);
      return fail();
    });
  }

  function authorized(actor,routine,action,args,signal){
    const handle=handles.get(actor);
    boundAccountContext(handle,identity,issuer);
    return call(handle,routine,action,args,signal);
  }

  const transport=createNativeAssetStorage({storageOrigin:'https://'+TARGET+'.supabase.co',publishableKey,fetcher,observe,
    nativeRoles:{create:nativeRole,verify:nativeRole,read:nativeRole},
    async lease(input){
      if(input.operation!=='create'&&input.operation!=='verify')return fail();
      return lease(input);
    },
    async proof({actor,asset,create,verify,signal}){
      const objectKey=assetObjectKey({site_id:actor.siteId,asset_id:asset.id,
        object_version:asset.objectVersion,mime_type:assetMime(asset.kind)});
      requireWitness(create,objectKey,'create');
      requireWitness(verify,objectKey,'verify');
      if(create.committed!==true||create.registryRole!==nativeStorageRegistryRole||
        !/^[1-9][0-9]{0,19}$/.test(create.committedXid)||verify.noCache!==true||
        create.nativeVersion!==verify.nativeVersion||create.requestId===verify.requestId||create.leaseId===verify.leaseId||
        create.uid!==verify.uid||create.sid!==verify.sid||create.uid===actor.uid||create.sid===actor.sid)return fail();
      const evidence=await sha256(new TextEncoder().encode(JSON.stringify([
        'owner-upload-v1',scope.project,actor.siteId,actor.uid,actor.sid,actor.grantId,asset.requestId,asset.id,
        asset.objectVersion,verify.nativeVersion,create.uid,create.sid,create.requestId,create.leaseId,create.committedXid,
        verify.requestId,verify.leaseId,asset.size,asset.sha256,
      ])));
      signal.throwIfAborted();
      const handle=Object.freeze({});
      proofs.set(handle,{actor,asset,nativeVersion:verify.nativeVersion,createTrace:create.requestId,
        verifyTrace:verify.requestId,evidence});
      return handle;
    },
  });

  return createOrdinaryNativeUpload({transport,
    async authority(request){
      const auth=request.headers.get('authorization');
      if(!auth||auth.length>16384||!bearer.test(auth))return deny();
      const handle=await identity.verifyAccount(auth.slice(7));
      const who=boundAccountContext(handle,identity,issuer);
      const actor=Object.freeze(exact(await call(handle,completion,'scope',{},request.signal),
        ['uid','sid','siteId','grantId']));
      if(actor.uid!==who.uid||actor.sid!==who.session_id||!uuid(actor.siteId)||!uuid(actor.grantId))return deny();
      handles.set(actor,handle);
      return actor;
    },
    callAdmission:(actor,routine,{action,args},signal)=>authorized(actor,routine,action,args,signal),
    recoverUpload:(actor,requestId,signal)=>authorized(actor,completion,'seal',{requestId},signal),
    async sealReady(actor,asset,proof,signal){
      const verified=proofs.get(proof);
      if(!verified||verified.actor!==actor||verified.asset!==asset)return fail();
      proofs.delete(proof);
      boundAccountContext(handles.get(actor),identity,issuer);
      signal.throwIfAborted();
      const rows=await executeVerifier(recordSql,[actor.siteId,asset.requestId,asset.id,asset.objectVersion,
        verified.nativeVersion,verified.createTrace,verified.verifyTrace,asset.size,asset.sha256,verified.evidence],signal);
      if(!Array.isArray(rows)||rows.length!==1||exact(rows[0],['recorded']).recorded!==true)return fail();
      return authorized(actor,completion,'seal',{requestId:asset.requestId},signal);
    },
  });
}

export async function handleOwnerUploadRequest(req,{peerFingerprint,trustedFingerprint,handle,signal}){
  if(!matchesPublicationPeer(peerFingerprint,trustedFingerprint))return denied;
  const upload=req.method==='POST'&&req.url==='/api/files/upload';
  const lookup=req.method==='GET'&&(req.url===ownerUploadCapabilitiesPath||operationPath.test(req.url));
  if(!upload&&!lookup)return closed;
  try{
    const supplied=readPinnedPublicationHeaders(req,new URL(ownerUploadOrigin).host,privateHeaders);
    if(!supplied)return denied;
    if(lookup){
      if(supplied.has('transfer-encoding')||(supplied.has('content-length')&&supplied.get('content-length')!=='0'))return closed;
      for await(const chunk of req){if(chunk.length)return closed;}
      if(req.complete!==true)return closed;
    }
    const headers=new Headers();
    for(const name of forwardedHeaders){if(supplied.has(name))headers.set(name,supplied.get(name));}
    const init={method:req.method,headers,signal,...(upload?{body:Readable.toWeb(req),duplex:'half'}:{})};
    const reply=await handle(new Request(ownerUploadOrigin+req.url,init));
    return {status:reply.status,headers:{...noStore,'Content-Type':'application/json'},body:await reply.text()};
  }catch{return unavailable;}
}

export async function startOwnerUploadService(options={}){
  const config=await privateRpcPreflight(options);
  const handle=createOwnerUploadService({...options,...config});
  const {tls,trustedFingerprint,listenHost,listenPort}=config;
  return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,responseTimeoutMs:28_000,requestTimeoutMs:25_000,
    maxHeaderSize:24576,
    handle:(req,peer)=>handleOwnerUploadRequest(req,{...peer,trustedFingerprint,handle})});
}
