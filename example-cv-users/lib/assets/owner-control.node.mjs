import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {ASSET_BUCKET,assetObjectKey} from '../business/asset-protocol.mjs';
import {deny,uuid} from '../business/protocol.mjs';
import {assetLimit,assetMime,parseAsset,parseCatalog,parseReceipt,referenceCommand} from './contract.ts';

const fail=()=>deny('ASSET_UNAVAILABLE',503);
const maxJson=96*1024;

function validAuthority(value){
  return value&&[value.uid,value.sid,value.siteId,value.grantId].every(uuid);
}

function decode(reply,body,name,observeResponse){
  let value;
  let json=false;
  if(reply.headers['content-type']?.split(';')[0]==='application/json'){
    try{value=JSON.parse(body);json=true;}catch{/* unreadable native response */}
  }
  const code=typeof value?.code==='string'&&/^(?:PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(value.code)?value.code:null;
  observeResponse?.({rpc:name,status:reply.statusCode,code});
  if(reply.statusCode===401||reply.statusCode===403)deny();
  if(!json)fail();
  if(reply.statusCode===200&&value&&typeof value==='object'&&!Array.isArray(value))return value;
  if(reply.statusCode===404&&value?.code==='PT404')deny('ASSET_NOT_AVAILABLE',404);
  if(reply.statusCode===409&&value?.code==='PT409')deny('ASSET_CONFLICT',409);
  if(reply.statusCode===400&&value?.code==='22023')deny('INVALID_INPUT',400);
  if(name==='s411_share_owner'&&reply.statusCode===429&&value?.code==='PT429')deny('SHARE_LIMIT',429);
  fail();
}

// The resolved owner handle holds the original JWT only inside this binding.
// It never supplies claims via SQL settings or connects to a remote hostname.
export function createPostgrestOwnerControl({socketPath,admitRequest,observeResponse,batchedReads=false}){
  if(!isAbsolute(socketPath)||typeof admitRequest!=='function')fail();
  const directory=dirname(socketPath);
  const metadata=lstatSync(socketPath);
  const parent=lstatSync(directory);
  if(realpathSync(directory)!==directory||!parent.isDirectory()||!metadata.isSocket()||
    metadata.uid!==process.getuid()||parent.uid!==process.getuid()||(metadata.mode&0o077)!==0||(parent.mode&0o077)!==0)fail();
  const credentials=new WeakMap();
  const reads=new WeakMap();

  async function rpc(name,token,input,signal,limit=maxJson){
    await admitRequest(name);
    const body=JSON.stringify(input);
    const deadline=AbortSignal.timeout(5000);
    const cancel=signal?AbortSignal.any([deadline,signal]):deadline;
    const {reply,bytes}=await new Promise((resolve,reject)=>{
      const connection=request({
        socketPath,path:'/rpc/'+name,method:'POST',signal:cancel,agent:false,
        headers:{authorization:'Bearer '+token,'content-type':'application/json','content-profile':'site_api',
          accept:'application/json','cache-control':'no-store','content-length':Buffer.byteLength(body)},
      },async response=>{
        try{
          const parts=[];
          let size=0;
          for await(const chunk of response){
            size+=chunk.length;
            if(size>limit){response.destroy();fail();}
            parts.push(chunk);
          }
          resolve({reply:response,bytes:Buffer.concat(parts,size)});
        }catch(error){reject(error);}
      });
      connection.once('error',reject);
      connection.end(body);
    });
    return decode(reply,bytes.toString('utf8'),name,observeResponse);
  }

  const call=(name,actor,input,signal)=>{
    const token=credentials.get(actor);
    if(!token)deny();
    return rpc(name,token,input,signal);
  };
  return {
    async pdfShare(args, token, signal){
      if(typeof token!=='string'||!/^[-_a-zA-Z0-9]+\.[-_a-zA-Z0-9]+\.[-_a-zA-Z0-9]+$/.test(token)||token.length>8192)
        deny();
      return rpc('s411_share_owner',token,args,signal,256*1024);
    },
    async authority(input){
      const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(input.headers.get('authorization')??'');
      if(!match||match[0].length>8192)deny();
      const token=match[1];
      let context;
      if(batchedReads&&input.method==='GET'){
        const path=new URL(input.url).pathname;
        const asset=path.match(/^\/api\/files\/([a-f0-9-]+)\/content$/)?.[1];
        if(path==='/api/files')context=await rpc('s49_catalog_context',token,{},input.signal);
        else if(uuid(asset)){
          const trace=randomUUID();
          context={...await rpc('s49_content_context',token,{asset_key:asset,trace_key:trace},input.signal),trace};
        }
      }
      const authority=context?context.authority:await rpc('s49_file_authority',token,{},input.signal);
      if(!validAuthority(authority))fail();
      const actor=Object.freeze({uid:authority.uid,sid:authority.sid,siteId:authority.siteId,grantId:authority.grantId});
      credentials.set(actor,token);
      if(context)reads.set(actor,context);
      return actor;
    },
    async confirmCurrent(actor){
      const next=await call('s49_file_authority',actor,{});
      if(!validAuthority(next)||['uid','sid','siteId','grantId'].some(key=>next[key]!==actor[key]))deny();
    },
    async lookup(actor,key){
      if(!uuid(key))deny();
      const value=parseReceipt(await call('s49_file_operation',actor,{operation_key:key}),key);
      if(!value)fail();
      return value;
    },
    async catalog(actor){
      const context=reads.get(actor);
      const value=parseCatalog(context?context.catalog:await call('s49_file_catalog',actor,{}));
      if(!value||value.siteId!==actor.siteId)fail();
      return value;
    },
    async ready(actor,id){
      if(!uuid(id))deny('NOT_FOUND',404);
      const context=reads.get(actor);
      const raw=context?context.asset:await call('s49_file_ready',actor,{asset_key:id});
      const asset=parseAsset(raw);
      if(!asset||asset.id!==id||asset.state!=='ready'||raw.siteId!==actor.siteId||
        ![raw.objectVersion,raw.nativeVersion,raw.permitId].every(uuid))fail();
      const mime=assetMime(asset.kind);
      const objectKey=assetObjectKey({site_id:actor.siteId,asset_id:id,object_version:raw.objectVersion,mime_type:mime});
      return {...asset,siteId:actor.siteId,objectVersion:raw.objectVersion,nativeVersion:raw.nativeVersion,permitId:raw.permitId,
        ...(context?{readTraceId:context.trace}:{}),
        png:{site_id:actor.siteId,asset_id:id,object_version:raw.objectVersion,bucket_id:ASSET_BUCKET,
          object_key:objectKey,mime_type:mime,byte_size:asset.size,sha256:asset.sha256,state:'ready'}};
    },
    async claimRead(actor,asset,traceId,signal){
      const token=credentials.get(actor);
      if(!token||!uuid(traceId)||!uuid(asset.nativeVersion)||asset.siteId!==actor.siteId)deny();
      const context=reads.get(actor);
      if(context&&traceId!==context.trace)fail();
      const lease=context?context.lease:await call('s49_file_read_lease',actor,{asset_key:asset.id,trace_key:traceId},signal);
      const key=assetObjectKey({site_id:actor.siteId,asset_id:asset.id,object_version:asset.objectVersion,mime_type:assetMime(asset.kind)});
      if(!uuid(lease?.id)||lease.traceId!==traceId||lease.nativeVersion!==asset.nativeVersion||
        lease.objectKey!==key||lease.role!=='authenticated'||lease.uid!==actor.uid||lease.sid!==actor.sid)fail();
      return {...lease,withCredential:callback=>callback(token)};
    },
    async reference(actor,input,fingerprint){
      const command=referenceCommand(input);
      if(!command||typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))deny('INVALID_INPUT',400);
      const value=parseReceipt(await call('s49_file_reference',actor,{
        operation_key:command.requestId,slot_arg:command.slot,desired:command.assetId,
        basis:command.expectedRevision,fingerprint_arg:fingerprint,
      }),command.requestId);
      if(!value||value.state!=='ready'||!Number.isSafeInteger(value.revision))fail();
      return value;
    },
    async admitUpload(actor,command){
      const {requestId,kind,name,size,digest,fingerprint}=command;
      if(!uuid(requestId)||!parseAsset({id:requestId,kind,name,size,sha256:digest,state:'pending'})||
        typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))deny('INVALID_INPUT',400);
      const result=await call('s49_prepare_upload',actor,{
        operation_key:requestId,kind_arg:kind,display_arg:name,size_arg:size,digest_arg:digest,fingerprint_arg:fingerprint,
      });
      if(result.receipt&&!result.claim){
        const receipt=parseReceipt(result.receipt,requestId);
        if(!receipt)fail();
        return {receipt};
      }
      const c=result.claim;
      if(!c||result.receipt||![c.id,c.objectVersion,c.permitId,c.claimKey,c.authorizeVerifyKey].every(uuid)||
        new Set([c.claimKey,c.authorizeVerifyKey,requestId]).size!==3||
        c.siteId!==actor.siteId||c.requestId!==requestId||c.size!==size||c.kind!==kind||c.sha256!==digest)fail();
      return {claim:Object.freeze({id:c.id,objectVersion:c.objectVersion,permitId:c.permitId,
        claimKey:c.claimKey,authorizeVerifyKey:c.authorizeVerifyKey,requestId,siteId:c.siteId,kind,size,sha256:digest})};
    },
    async claimUpload(actor,asset,traceId,signal){
      if(!uuid(asset?.permitId)||!uuid(asset.claimKey)||!uuid(traceId)||asset.siteId!==actor.siteId||
        !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>assetLimit(asset.kind))deny();
      const expectedKey=assetObjectKey({site_id:actor.siteId,asset_id:asset.id,
        object_version:asset.objectVersion,mime_type:assetMime(asset.kind)});
      const lease=await call('s49_claim_upload',actor,{
        permit_key:asset.permitId,operation_key:asset.claimKey,trace_key:traceId,
      },signal);
      if(![lease.id,lease.uid,lease.sid].every(uuid)||lease.uid===actor.uid||lease.sid===actor.sid||
        lease.traceId!==traceId||lease.objectKey!==expectedKey||lease.role!=='authenticated')fail();
      return {id:lease.id,uid:lease.uid,sid:lease.sid,traceId,objectKey:expectedKey,role:lease.role};
    },
  };
}
