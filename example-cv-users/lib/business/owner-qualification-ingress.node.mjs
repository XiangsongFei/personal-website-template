import {request as unixRequest} from 'node:http';
import {createServer} from 'node:https';
import {TLSSocket} from 'node:tls';
import {TARGET} from '../config.ts';
import {businessBinding} from './binding.mjs';
import {boundAccountContext,createIdentityAdapter,withCredential} from './identity.mjs';
import {ownerQualificationOrigin,ownerQualificationPaths} from './owner-qualification-contract.mjs';
import {privateRpcPreflight} from './private-ingress.node.mjs';
import {BusinessError,deny,exact,sha256} from './protocol.mjs';

const issuer='https://'+TARGET+'.supabase.co/auth/v1';
const events=new Map(Object.entries(ownerQualificationPaths).map(([kind,path])=>[path,kind]));
const allowedHeaders=new Set(['host','authorization','cache-control','content-length','connection',
  'accept','accept-encoding','user-agent','cf-connecting-ip','cf-worker','cf-ray','cf-visitor','cdn-loop',
  'x-forwarded-proto','x-forwarded-for']);
const certificate=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;
const freshnessSeconds=60;
const denied=Object.freeze({status:403});
const unavailable=Object.freeze({status:503});
const accepted=Object.freeze({status:204});
const validScope=scope=>scope?.project===TARGET&&scope.authIssuer===issuer&&
  scope.privateOrigin===ownerQualificationOrigin&&!scope.testOnly;

function readHeader(req,authority){
  const fields=new Map();
  for(let i=0;i<req.rawHeaders.length;i+=2){
    const name=req.rawHeaders[i].toLowerCase();
    if(!allowedHeaders.has(name)||fields.has(name))return;
    fields.set(name,req.rawHeaders[i+1]);
  }
  const bearer=fields.get('authorization');
  if(fields.get('host')!==authority||
     (fields.has('content-length')&&fields.get('content-length')!=='0')||
     typeof bearer!=='string'||bearer.length>16384||
     !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer))return;
  return bearer.slice(7);
}

function eventTimestamp(kind,claims,clock){
  const now=clock();
  const {iat,exp,amr}=claims;
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(iat)||iat<1||iat>now||now-iat>freshnessSeconds||
     !Number.isSafeInteger(exp)||exp<=now||exp<=iat||!Array.isArray(amr)||claims.client_id!==undefined)return;
  if(amr.some(entry=>['otp','recovery'].includes(entry?.method)))return;
  const starts=amr.filter(entry=>entry?.method==='password').map(entry=>entry.timestamp);
  if(!starts.length||!starts.every(value=>Number.isSafeInteger(value)&&value>0&&value<=iat))return;
  const login=Math.max(...starts);
  if(kind==='refresh')return iat;
  if(now-login<=freshnessSeconds&&!amr.some(entry=>entry?.method==='token_refresh'))return login;
}

async function readBootstrap(response){
  if(response.statusCode===403)deny();
  if(response.statusCode!==200||response.headers['content-type']?.split(';')[0]!=='application/json'){
    throw Error('QUALIFICATION_BOOTSTRAP_UNKNOWN');
  }
  let size=0;
  const chunks=[];
  for await(const chunk of response){
    size+=chunk.length;
    if(size>512)throw Error('QUALIFICATION_BOOTSTRAP_UNKNOWN');
    chunks.push(chunk);
  }
  if(!response.complete)throw Error('QUALIFICATION_BOOTSTRAP_UNKNOWN');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
  return exact(JSON.parse(text),['state','uid','sessionId','epoch']);
}

function prepareOwnerQualification(scope,token,signal,openUnixRequest){
  return new Promise((resolve,reject)=>{
    const req=openUnixRequest({socketPath:scope.socketPath,path:'/rpc/prepare_owner_qualification',
      method:'POST',agent:false,signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',
        'Content-Length':'2','Content-Profile':'site_api','Accept-Profile':'site_api'}},async response=>{
      try{resolve(await readBootstrap(response));}
      catch(error){response.destroy();reject(error);}
    });
    req.once('error',reject);
    req.end('{}');
  });
}

// The protected dispatcher owns durable deduplication by eventKey and R3 issuance.
// The original JWT is accessible only through the established opaque identity handle.
export function createOwnerQualificationIngress({
  enabled=false,binding,auth,trustedFingerprint,dispatch,
  clock=()=>Math.floor(Date.now()/1000),openUnixRequest=unixRequest,
}={}){
  const scope=businessBinding(binding);
  if(enabled!==true||!validScope(scope)||!certificate.test(trustedFingerprint)||
    typeof auth?.getClaims!=='function'||typeof auth?.getUser!=='function'||
    typeof dispatch!=='function'||typeof clock!=='function'||typeof openUnixRequest!=='function')deny('NOT_CONFIGURED',503);
  const getClaims=auth.getClaims.bind(auth);
  const getUser=auth.getUser.bind(auth);

  return async function handle(req,peerFingerprint,signal){
    const kind=events.get(req.url);
    if(peerFingerprint!==trustedFingerprint)return denied;
    if(req.method!=='POST'||!kind)return {status:404};
    try{
      const token=readHeader(req,scope.privateAuthority);
      if(!token)return denied;
      for await(const chunk of req){if(chunk.length)return denied;}
      if(req.complete!==true)return denied;
      signal.throwIfAborted();

      let claims;
      const identity=createIdentityAdapter({issuer,clock,auth:{async getClaims(token){
        const result=await getClaims(token);
        claims=result?.data?.claims;
        return result;
      },getUser}});
      const handle=await identity.verifyAccount(token);
      const who=boundAccountContext(handle,identity,issuer);
      const timestamp=eventTimestamp(kind,claims,clock);
      if(timestamp===undefined)return denied;
      signal.throwIfAborted();

      let epoch;
      if(kind==='login'){
        const row=await withCredential(handle,bearer=>prepareOwnerQualification(scope,bearer,signal,openUnixRequest));
        if(row.state!=='eligible'||row.uid!==who.uid||row.sessionId!==who.session_id||
           typeof row.epoch!=='string'||!/^(?:0|[1-9][0-9]{0,15})$/.test(row.epoch)||
           !Number.isSafeInteger(Number(row.epoch)))return unavailable;
        epoch=Number(row.epoch);
      }
      const eventKey=await sha256(new TextEncoder().encode(JSON.stringify(
        ['owner-qualification-v1',scope.project,kind,who.uid,who.session_id,timestamp])));
      // A native response that stalled cannot dispatch an event outside its freshness window.
      boundAccountContext(handle,identity,issuer);
      if(eventTimestamp(kind,claims,clock)!==timestamp)return denied;
      signal.throwIfAborted();
      await dispatch(Object.freeze({kind,eventKey,handle,identity,epoch}),signal);
      signal.throwIfAborted();
      return accepted;
    }catch(error){
      return error instanceof BusinessError&&(error.status===401||error.status===403)?denied:unavailable;
    }
  };
}

export function createOwnerQualificationIngressServer(options={}){
  const {tls}=options;
  if(!tls||![tls.ca,tls.cert,tls.key].every(value=>typeof value==='string'&&value.length))deny('NOT_CONFIGURED',503);
  const handle=createOwnerQualificationIngress(options);
  return createServer({ca:tls.ca,cert:tls.cert,key:tls.key,requestCert:true,rejectUnauthorized:true,
    minVersion:'TLSv1.2',headersTimeout:4000,requestTimeout:4500,maxHeaderSize:24576},async(req,res)=>{
    const socket=req.socket;
    const peer=socket instanceof TLSSocket&&socket.authorized?socket.getPeerCertificate().fingerprint256:undefined;
    const controller=new AbortController();
    const stop=()=>controller.abort();
    res.once('close',stop);
    const timer=setTimeout(()=>{stop();res.destroy();},4000);
    try{
      const reply=await handle(req,peer,controller.signal);
      if(!res.destroyed)res.writeHead(reply.status,{'Cache-Control':'no-store'}).end();
    }finally{clearTimeout(timer);res.off('close',stop);}
  });
}

export async function startOwnerQualificationIngressService(options={}){
  const config=await privateRpcPreflight(options);
  const server=createOwnerQualificationIngressServer({...options,...config});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(config.listenPort,config.listenHost,()=>{server.off('error',reject);resolve();});
  });
  return server;
}
