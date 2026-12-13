import {requireScope} from './window.mjs';
import {mediaBindings,uploadBindings} from './storage.mjs';
import {scopedQuery} from './visitor.mjs';
import {startOwnerPublicMediaService} from '../../../lib/publication/owner-public-media.node.mjs';
import {startOwnerPublicProjectionService} from '../../../lib/publication/owner-public-projection.node.mjs';
import {createOwnerUploadService,handleOwnerUploadRequest} from '../../../lib/assets/owner-upload-service.node.mjs';
import {startPinnedPublicationService} from '../../../lib/publication/owner-public-projection.node.mjs';
import {ownerRpcPreflight} from '../../../lib/business/owner-ingress.node.mjs';
import {boundAccountContext} from '../../../lib/business/identity.mjs';
import {gateOwner} from './admission.mjs';

// Dependency loaders for openVisitor and openOwnerUpload. The launcher
// owns host, TLS, client fingerprint, DB role and Storage fetcher.
export function visitorLoader(scope,{Client,openMedia,readCheckpoint}){
  requireScope(typeof Client==='function'&&typeof readCheckpoint==='function');
  return async instance=>{
    scope.live();
    requireScope(instance==='site-projection'||instance==='site-media');
    const media=instance==='site-media';
    const service=media?startOwnerPublicMediaService:startOwnerPublicProjectionService;
    return {
      Client,
      start(options){
        requireScope(options.listenHost==='127.0.0.1'&&options.listenPort===(media?9454:9453));
        return service({...options,queryReadOnly:scopedQuery(scope,options.queryReadOnly,readCheckpoint)});
      },
      ...(media?{loadStorageProvider:async()=>({
        async createScopedStorageBindings({credentialsDirectory}){
          const {issue,witness}=await openMedia({credentialsDirectory});
          return mediaBindings(scope,{issue,witness,readCheckpoint});
        },
      })}:{}),
    };
  };
}

// Keep the original receiver and its independent account check intact.
export function restrictUploads(scope,identity,readAdmission,handle){
  return async request=>{
    scope.live();
    const header=request.headers.get('authorization');
    requireScope(header?.startsWith('Bearer ')&&header.length<=16384);
    const verified=await identity.verifyAccount(header.slice(7));
    const principal=boundAccountContext(verified,identity,'https://'+scope.target+'.supabase.co/auth/v1');
    await gateOwner(scope,principal,readAdmission,request.signal);
    return handle(request);
  };
}

export function uploadLoader(scope,{Client,createBusinessBinding,openUpload,readAdmission}){
  requireScope([Client,createBusinessBinding,openUpload,readAdmission].every(fn=>typeof fn==='function'));
  return async()=>{
    scope.live();
    async function startOwnerUploadService(options){
      const config=await ownerRpcPreflight(options);
      const {tls,trustedFingerprint,listenHost,listenPort,identity}=config;
      requireScope(listenHost==='127.0.0.1'&&listenPort===9449);
      const handle=restrictUploads(scope,identity,readAdmission,createOwnerUploadService({...options,...config}));
      return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,responseTimeoutMs:28000,
        requestTimeoutMs:25000,maxHeaderSize:24576,
        handle:(req,peer)=>handleOwnerUploadRequest(req,{...peer,trustedFingerprint,handle})});
    }
    return {Client,createBusinessBinding,startOwnerUploadService,loadStorageProvider:async()=>({
      async createUploadStorageBindings({credentialsDirectory}){
        const {issue,witness}=await openUpload({credentialsDirectory});
        return uploadBindings(scope,{issue,witness,readAdmission});
      },
    })};
  };
}
