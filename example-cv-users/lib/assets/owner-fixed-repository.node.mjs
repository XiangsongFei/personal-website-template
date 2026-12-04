import {createServer} from 'node:https';
import {request as unixRequest} from 'node:http';
import {TLSSocket} from 'node:tls';
import {businessBinding} from '../business/binding.mjs';
import {boundAccountContext} from '../business/identity.mjs';
import {ownerRpcPreflight} from '../business/owner-ingress.node.mjs';
import {workerOriginHeaders} from '../business/worker-origin-headers.node.mjs';
import {BusinessError,deny,exact,uuid} from '../business/protocol.mjs';
import {TARGET} from '../config.ts';
import {assetSha256} from './contract.ts';
import {ownerFixedRepositoryOrigin,ownerFixedRepositoryPath} from './owner-fixed-repository-contract.mjs';

const refusals=new Map([['42501',403],['PT404',404],['PT503',503],['22023',400]]);
const allowedHeaders=new Set(['host','authorization','content-type','content-length','connection','accept',
  'user-agent','accept-encoding','transfer-encoding',...workerOriginHeaders]);
const fingerprint=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

function ownerFixedRepositoryScope(binding){
  const scope=businessBinding(binding);
  if(scope?.project!==TARGET||scope.authIssuer!=='https://'+TARGET+'.supabase.co/auth/v1'||
    scope.privateOrigin!==ownerFixedRepositoryOrigin||scope.testOnly)return deny('NOT_CONFIGURED',503);
  return scope;
}

async function readJson(stream){
  let length=0;
  const chunks=[];
  for await(const chunk of stream){
    length+=chunk.length;
    if(length>2048)throw Error('BODY_LIMIT');
    chunks.push(chunk);
  }
  if(!stream.complete)throw Error('BODY_INCOMPLETE');
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,length));
}

function dispatchOwnerFixedAsset(socketPath,body,authorization,signal,open){
  return new Promise((resolve,reject)=>{
    const request=open({socketPath,path:ownerFixedRepositoryPath,method:'POST',agent:false,signal,
      headers:{authorization,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
        'Content-Profile':'site_api','Accept-Profile':'site_api'}},async response=>{
      try{
        if(response.headers['content-type']?.split(';')[0]!=='application/json')throw Error('CONTENT_TYPE');
        resolve({status:response.statusCode,json:JSON.parse(await readJson(response))});
      }catch(error){response.destroy();reject(error);}
    });
    request.once('error',reject);
    request.end(body);
  });
}

// Dedicated read-only ingress. A listener supplies the client certificate
// fingerprint. The original user JWT still passes through private PostgREST.
export async function handleOwnerFixedAssetRpc(req,{binding,peerFingerprint,trustedFingerprint,identity,signal,
  openUnixRequest=unixRequest}){
  let dispatched=false;
  try{
    const scope=ownerFixedRepositoryScope(binding);
    if(!fingerprint.test(trustedFingerprint)||peerFingerprint!==trustedFingerprint)return deny();
    if(req.method!=='POST'||req.url!==ownerFixedRepositoryPath)return deny('NOT_FOUND',404);
    const headers=new Map();
    for(let index=0;index<req.rawHeaders.length;index+=2){
      const name=req.rawHeaders[index].toLowerCase();
      if(!allowedHeaders.has(name)||headers.has(name))return deny('INVALID_INPUT',400);
      headers.set(name,req.rawHeaders[index+1]);
    }
    const authorization=headers.get('authorization');
    if(headers.get('host')!==scope.privateAuthority||headers.get('content-type')!=='application/json'||
      !authorization||authorization.length>16384||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))
      return deny();
    let body;
    try{body=await readJson(req);}catch{return deny('INVALID_INPUT',400);}
    let input;
    try{input=exact(JSON.parse(body),['asset_key','expected_sha256']);}catch{return deny('INVALID_INPUT',400);}
    if(JSON.stringify(input)!==body||!uuid(input.asset_key)||!assetSha256(input.expected_sha256))return deny('INVALID_INPUT',400);
    signal.throwIfAborted();
    const handle=await identity.verifyAccount(authorization.slice(7));
    const who=boundAccountContext(handle,identity,scope.authIssuer);
    signal.throwIfAborted();
    dispatched=true;
    const {status,json}=await dispatchOwnerFixedAsset(scope.socketPath,body,authorization,signal,openUnixRequest);
    signal.throwIfAborted();
    if(!json||typeof json!=='object'||Array.isArray(json))return deny('ASSET_UNAVAILABLE',503);
    if(status===200&&json.uid===who.uid&&json.sessionId===who.session_id)return {status,json};
    if(refusals.get(json.code)===status)return {status,json:{code:json.code}};
  }catch(error){
    if(!dispatched&&error instanceof BusinessError)return {status:error.status,json:{code:error.code}};
  }
  return {status:503,json:{code:'ASSET_UNAVAILABLE'}};
}

// Start only after the existing deployment preflight checks the private socket
// owner and the listener is configured with the approved peer certificate.
export async function startOwnerFixedAssetRpcService(options){
  const config=await ownerRpcPreflight(options);
  ownerFixedRepositoryScope(config.binding);
  const {tls,identity,trustedFingerprint}=config;
  if(!tls||![tls.ca,tls.cert,tls.key].every(value=>typeof value==='string'&&value.length)||
    typeof identity?.verifyAccount!=='function'||!fingerprint.test(trustedFingerprint))return deny('NOT_CONFIGURED',503);
  const server=createServer({ca:tls.ca,cert:tls.cert,key:tls.key,requestCert:true,rejectUnauthorized:true,
    minVersion:'TLSv1.2',headersTimeout:5000,requestTimeout:10000,maxHeaderSize:24576},async(req,res)=>{
    const socket=req.socket;
    const peerFingerprint=socket instanceof TLSSocket&&socket.authorized?socket.getPeerCertificate().fingerprint256:undefined;
    const controller=new AbortController();
    const stop=()=>controller.abort();
    res.once('close',stop);
    const timer=setTimeout(()=>{stop();res.destroy();},9000);
    try{
      const reply=await handleOwnerFixedAssetRpc(req,{...config,peerFingerprint,signal:controller.signal});
      if(!res.destroyed){
        res.writeHead(reply.status,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(reply.json));
      }
    }finally{clearTimeout(timer);res.off('close',stop);}
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(config.listenPort,config.listenHost,()=>{server.off('error',reject);resolve();});
  });
  return server;
}
