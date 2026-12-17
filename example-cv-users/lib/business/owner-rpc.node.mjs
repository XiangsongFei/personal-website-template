import {v5Scope,v5Target} from '../v5-target.ts';
import {request as unixRequest} from 'node:http';
import {createServer} from 'node:https';
import {TLSSocket} from 'node:tls';
import {businessBinding} from './binding.mjs';
import {boundAccountContext} from './identity.mjs';
import {ownerRpcPreflight} from './owner-ingress.node.mjs';
import {workerOriginHeaders} from './worker-origin-headers.node.mjs';
import {BusinessError,deny} from './protocol.mjs';
import {TARGET} from '../config.ts';
import {STAGING_CANDIDATE,stagingCandidateScope} from '../staging-candidate.ts';
const projectIssuer='https://'+TARGET+'.supabase.co/auth/v1';
const certificate=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;
const refusals=new Map([['42501',403],['22023',400],['PT404',404],['PT409',409],['PT429',429],['PT503',503]]);
// Proxy metadata has no role in authentication and is discarded.
const allowedHeaders=new Set(['host','authorization','content-type','content-length','connection',
  'accept','accept-encoding','user-agent','transfer-encoding',...workerOriginHeaders]);

async function readJson(message,limit,invalid){
  let size=0;
  const chunks=[];
  try{
    for await(const part of message){
      size+=part.length;
      if(size>limit)throw Error('TOO_LARGE');
      chunks.push(part);
    }
    if(message.complete!==true)throw Error('INCOMPLETE');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
    const json=JSON.parse(raw);
    return {raw,json};
  }catch{
    return invalid?deny('INVALID_INPUT',400):deny('RESULT_UNKNOWN',503);
  }
}

export function callPostgrest(route,socketPath,authorization,body,signal,open,responseLimit,profile='site_api'){
  if(profile!=='site_api'&&profile!=='goal_c_r3_api'&&profile!=='cv_product_api')return deny('NOT_CONFIGURED',503);
  return new Promise((resolve,reject)=>{
    const request=open({socketPath,path:route,method:'POST',agent:false,signal,
      headers:{authorization,'Content-Type':'application/json','Content-Profile':profile,
        'Accept-Profile':profile,'Content-Length':Buffer.byteLength(body)}},async response=>{
      try{
        if(response.headers['content-type']?.split(';')[0]!=='application/json')throw Error('CONTENT_TYPE');
        const {json}=await readJson(response,responseLimit,false);
        resolve({status:response.statusCode,json});
      }catch(error){response.destroy();reject(error);}
    });
    request.once('error',reject);
    request.end(body);
  });
}

export function createOwnerRpc({origin,routine,readCall,readReply,requestLimit=2048,responseLimit=1024,routines,profile='site_api',
  stagingCandidate=false,v5Channel=undefined}){
  const allowed=new Map((routines??[{routine,readCall,readReply,requestLimit,responseLimit}]).map(config=>['/rpc/'+config.routine,config]));
  const hosted=v5Channel!==undefined?v5Target():undefined;
  if(hosted){
    const policies=v5Channel==='setup'?[hosted.setup]:v5Channel==='text'?hosted.text:[];
    if(stagingCandidate||profile!=='goal_c_r3_api'||!policies.length||allowed.size!==policies.length||
      policies.some(policy=>allowed.get('/rpc/'+policy.routine)!==policy))deny('NOT_CONFIGURED',503);
  }
  const validScope=scope=>hosted ? scope?.privateOrigin===origin&&v5Scope(scope,v5Channel) : stagingCandidate===true ?
    profile==='goal_c_r3_api'&&((origin===STAGING_CANDIDATE.setup&&stagingCandidateScope(scope,'setup'))||
      (origin===STAGING_CANDIDATE.text&&stagingCandidateScope(scope,'text'))) :
    scope?.project===TARGET&&scope.authIssuer===projectIssuer&&scope.privateOrigin===origin&&!scope.testOnly;

  // Only the dedicated mTLS listener supplies the peer pin. PostgREST verifies
  // the original account JWT and the SQL routine checks business qualification.
  async function handle(req,{binding,peerFingerprint,trustedFingerprint,identity,signal,openUnixRequest=unixRequest}){
    let issued=false;
    try{
      const scope=businessBinding(binding);
      if(!validScope(scope)||(stagingCandidate===true&&openUnixRequest===unixRequest))return deny('NOT_CONFIGURED',503);
      if(hosted&&(openUnixRequest!==unixRequest||trustedFingerprint!==hosted.channels.find(c=>c.service===v5Channel).trustedFingerprint))return deny();
      if(!certificate.test(trustedFingerprint)||peerFingerprint!==trustedFingerprint)return deny();
      const route=req.url;
      const policy=allowed.get(route);
      if(req.method!=='POST'||!policy)return {status:404,json:{code:'NOT_FOUND'}};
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
      const {json,raw}=await readJson(req,policy.requestLimit??2048,true);
      if(JSON.stringify(json)!==raw)return deny('INVALID_INPUT',400);
      const call=policy.readCall(json);
      signal.throwIfAborted();
      const handle=await identity.verifyAccount(authorization.slice(7));
      boundAccountContext(handle,identity,scope.authIssuer);
      signal.throwIfAborted();
      issued=true;
      const result=await callPostgrest(route,scope.socketPath,authorization,raw,signal,openUnixRequest,policy.responseLimit??1024,profile);
      signal.throwIfAborted();
      if(result.status===200)return {status:200,json:policy.readReply(result.json,call)};
      if((profile==='goal_c_r3_api'||profile==='cv_product_api')&&result.status===401&&result.json?.code==='42501')return {status:403,json:{code:'42501'}};
      if(result.json&&refusals.get(result.json.code)===result.status)return {status:result.status,json:{code:result.json.code}};
    }catch(error){
      if(!issued&&error instanceof BusinessError){
        if(error.status===400)return {status:400,json:{code:'22023'}};
        if(error.status===401||error.status===403)return {status:403,json:{code:'42501'}};
      }
    }
    return {status:503,json:{code:'RESULT_UNKNOWN'}};
  }

  async function start(options){
    if(stagingCandidate===true)return deny('NOT_CONFIGURED',503);
    const config=await ownerRpcPreflight(options);
    const {tls,identity,trustedFingerprint}=config;
    if(!validScope(businessBinding(config.binding))||!tls||![tls.ca,tls.cert,tls.key].every(value=>typeof value==='string'&&value.length)||
      typeof identity?.verifyAccount!=='function'||!certificate.test(trustedFingerprint))return deny('NOT_CONFIGURED',503);
    const server=createServer({ca:tls.ca,cert:tls.cert,key:tls.key,requestCert:true,rejectUnauthorized:true,
      minVersion:'TLSv1.2',headersTimeout:5000,requestTimeout:10000,maxHeaderSize:24576},async(req,res)=>{
      const socket=req.socket;
      const peerFingerprint=socket instanceof TLSSocket&&socket.authorized?socket.getPeerCertificate().fingerprint256:undefined;
      const controller=new AbortController();
      const stop=()=>controller.abort();
      res.once('close',stop);
      const timer=setTimeout(()=>{stop();res.destroy();},9000);
      try{
        const reply=await handle(req,{...config,peerFingerprint,signal:controller.signal});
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
  return {handle,start};
}
