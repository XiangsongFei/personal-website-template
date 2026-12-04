import {createServer} from 'node:https';
import {TLSSocket} from 'node:tls';
import {exact,uuid} from '../business/protocol.mjs';
import {ownerReleaseHost,ownerReleaseProjectionOrigin} from './owner-site-release-contract.ts';

const host=new URL(ownerReleaseProjectionOrigin).host;
const path='/current';
const projectionSQL=`SELECT CASE
 WHEN current_database()='postgres'
 AND session_user='ecv_owner_projection_login' AND current_user=session_user
 AND current_setting('transaction_read_only')='on'
 THEN site_api.read_owner_public_release($1::text)
 END AS release`;
const fingerprint256=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;
const allowedHeaders=new Set(['host','connection','content-type','content-length','transfer-encoding',
  'accept','accept-encoding','user-agent','cf-connecting-ip','cf-worker','cf-ray','cf-visitor','cdn-loop',
  'x-forwarded-proto','x-forwarded-for']);
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const closed=Object.freeze({status:404,body:'{"code":"PUBLIC_NOT_FOUND"}'});
const unavailable=Object.freeze({status:503,body:'{"code":"PROJECTION_UNAVAILABLE"}'});
const requestLimit=256;
const replyLimit=2_000_000;

// The deployment supplies a query adapter for the dedicated read-only database
// principal. The listener forwards neither a client credential nor SQL text
// derived from an HTTP request.
export function createPublicProjectionReader({queryReadOnly}){
  if(typeof queryReadOnly!=='function')throw Error('PUBLIC_PROJECTION_QUERY_REQUIRED');
  return async (hostname,signal)=>{
    if(typeof hostname!=='string'||!ownerReleaseHost.test(hostname))throw Error('PUBLIC_PROJECTION_HOST');
    const rows=await queryReadOnly(projectionSQL,[hostname],signal);
    if(!Array.isArray(rows)||rows.length!==1||!rows[0]?.release)throw Error('PUBLIC_PROJECTION_DB_SCOPE');
    return exact(rows[0],['release']).release;
  };
}

export function readPinnedPublicationHeaders(req,authority,additional=[]){
  const supplied=new Map();
  for(let i=0;i<req.rawHeaders.length;i+=2){
    const name=req.rawHeaders[i].toLowerCase();
    if((!allowedHeaders.has(name)&&!additional.includes(name))||supplied.has(name))return;
    supplied.set(name,req.rawHeaders[i+1]);
  }
  if(supplied.get('host')===authority)return supplied;
}

export async function readPinnedPublicationRequest(req,authority,requestPath,limit,additional=[]){
  if(req.method!=='POST'||req.url!==requestPath)return;
  const supplied=readPinnedPublicationHeaders(req,authority,additional);
  if(supplied?.get('content-type')!=='application/json')return;
  const chunks=[];
  let size=0;
  for await(const part of req){
    size+=part.length;
    if(size>limit)return;
    chunks.push(part);
  }
  if(req.complete!==true)return;
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
  const input=JSON.parse(raw);
  if(JSON.stringify(input)!==raw)return;
  return input;
}

export function matchesPublicationPeer(peerFingerprint,trustedFingerprint){
  return fingerprint256.test(trustedFingerprint)&&peerFingerprint===trustedFingerprint;
}

// Only the TLS listener resolves the peer pin.
export async function handleOwnerPublicProjection(req,{peerFingerprint,trustedFingerprint,read,signal}){
  if(!matchesPublicationPeer(peerFingerprint,trustedFingerprint))return closed;
  let hostname;
  try{({hostname}=exact(await readPinnedPublicationRequest(req,host,path,requestLimit),['hostname']));}catch{return closed;}
  if(typeof hostname!=='string'||!ownerReleaseHost.test(hostname))return closed;
  try{
    signal.throwIfAborted();
    const output=await read(hostname,signal);
    signal.throwIfAborted();
    if(output===null)return closed;
    const dto=exact(output,['origin','siteId','snapshotId','publicationRevision','snapshot','references']);
    if(dto.origin!=='https://'+hostname||!uuid(dto.siteId)||!uuid(dto.snapshotId)||
      !Number.isSafeInteger(dto.publicationRevision)||dto.publicationRevision<1||
      !dto.snapshot||typeof dto.snapshot!=='object'||Array.isArray(dto.snapshot)||
      !Array.isArray(dto.references)||dto.references.length>1000)return unavailable;
    const body=JSON.stringify(dto);
    return Buffer.byteLength(body)<=replyLimit?{status:200,body}:unavailable;
  }catch(error){return error?.code==='PT404'?closed:unavailable;}
}

export async function startOwnerPublicProjectionService({
  enabled=false,tls,trustedFingerprint,listenHost,listenPort,queryReadOnly,
}={}){
  if(enabled!==true)throw Error('PUBLIC_PROJECTION_NOT_CONFIGURED');
  const read=createPublicProjectionReader({queryReadOnly});
  return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,
    handle:(req,peer)=>handleOwnerPublicProjection(req,{...peer,read, trustedFingerprint})});
}

export async function startPinnedPublicationService({
  tls,trustedFingerprint,listenHost,listenPort,handle,responseTimeoutMs=5000,requestTimeoutMs=10000,maxHeaderSize=8192,
}){
  if(!tls||![tls.ca,tls.cert,tls.key].every(value=>typeof value==='string'&&value.length)||
    !fingerprint256.test(trustedFingerprint)||typeof listenHost!=='string'||!listenHost.length||
    !Number.isSafeInteger(listenPort)||listenPort<1024||listenPort>65535)throw Error('PUBLIC_PROJECTION_NOT_CONFIGURED');
  const server=createServer({ca:tls.ca,cert:tls.cert,key:tls.key,requestCert:true,rejectUnauthorized:true,
    minVersion:'TLSv1.2',headersTimeout:5000,requestTimeout:requestTimeoutMs,maxHeaderSize},async(req,res)=>{
    const socket=req.socket;
    const peerFingerprint=socket instanceof TLSSocket&&socket.authorized?socket.getPeerCertificate().fingerprint256:undefined;
    const controller=new AbortController();
    const stop=()=>controller.abort();
    res.once('close',stop);
    const timer=setTimeout(()=>{stop();res.destroy();},responseTimeoutMs);
    try{
      const reply=await handle(req,{peerFingerprint,signal:controller.signal});
      if(!res.destroyed){
        res.writeHead(reply.status,reply.headers??headers);
        res.end(reply.body);
      }
    }finally{clearTimeout(timer);res.off('close',stop);}
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(listenPort,listenHost,()=>{server.off('error',reject);resolve();});
  });
  return server;
}
