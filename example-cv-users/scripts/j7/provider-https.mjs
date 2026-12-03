import assert from 'node:assert/strict';
import {request as httpsRequest} from 'node:https';
import {request as proxyRequest} from 'node:http';
import {connect as connectTls} from 'node:tls';
import {once} from 'node:events';
import {Readable} from 'node:stream';
import {sha256} from '../j1-a/inputs.mjs';

const providerId=/^[\x21-\x7e]{1,512}$/;
const maxBodyBytes=48_000;
const safeErrorCodes=new Set([
  'EAI_AGAIN','EAI_FAIL','ENOTFOUND','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH',
  'ENETUNREACH','EPIPE','EACCES','EPERM','ABORT_ERR','ERR_SOCKET_CLOSED','ERR_HTTP_INVALID_STATUS_CODE',
  'ERR_TLS_CERT_ALTNAME_INVALID','ERR_TLS_HANDSHAKE_TIMEOUT','ERR_SSL_WRONG_VERSION_NUMBER',
  'CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'J7_HTTPS_RESPONSE','J7_HTTPS_RESPONSE_PROJECT','J7_HTTPS_RESPONSE_TIER','J7_HTTPS_MISSING_BODY',
  'J7_HTTPS_BODY_LIMIT','J7_HTTPS_ENDPOINT','J7_HTTPS_METHOD','J7_HTTPS_PROJECT',
  'J7_HTTPS_MODEL_BODY','J7_HTTPS_BODY_DIGEST','J7_PROXY_CONNECT_DENIED','J7_PROXY_UNEXPECTED_TUNNEL_BYTES',
]);
const safeErrorTypes=new Set([
  'Error','TypeError','SyntaxError','AssertionError','SystemError','AggregateError','AbortError','TimeoutError',
]);

function safeError(error){
  const errors=[error,error?.cause,...(Array.isArray(error?.errors)?error.errors.slice(0,4):[])];
  const code=errors.map(item=>item?.code).find(value=>safeErrorCodes.has(value));
  const assertion=error?.code==='ERR_ASSERTION'&&safeErrorCodes.has(error.message)?error.message:undefined;
  const type=safeErrorTypes.has(error?.name)?error.name:'UnclassifiedError';
  return {type,code:code??assertion??null};
}

function transportDiagnostic(intent,signal,record){
  const startedAt=new Date().toISOString(), start=performance.now();
  const identity={clientRequestId:intent.clientRequestId,kind:intent.kind,caseId:intent.caseId};
  let phase='request-validation',finished=false;
  let socketAssigned=false,dnsObserved=false,tcpConnected=false,tlsVerified=false,requestStreamFinished=false;
  let httpStatus=null,providerRequestIdReceived=false;
  let proxyTcpConnected=false,proxyConnectFinished=false,proxyConnectStatus=null;
  const headers=(status,requestId)=>{
    if(finished)return;
    if(Number.isInteger(status)&&status>=100&&status<=599)httpStatus=status;
    providerRequestIdReceived||=providerId.test(requestId??'');
    phase='http-headers';
  };
  function progress(event,status,requestId){
    if(finished)return;
    switch(event){
      case 'proxy-socket': case 'socket': socketAssigned=true; break;
      case 'proxy-tcp-connected': proxyTcpConnected=true; break;
      case 'proxy-connect-finished': proxyConnectFinished=true; break;
      case 'proxy-connect-response': proxyConnectStatus=status; break;
      case 'dns-resolved': case 'dns-error': dnsObserved=true; break;
      case 'tcp-connected': tcpConnected=true; break;
      case 'tls-verified': tlsVerified=true; break;
      case 'request-stream-finished': requestStreamFinished=true; return;
      case 'http-headers': headers(status,requestId); return;
    }
    phase=event;
  }
  function finish(outcome,error){
    if(finished)return;
    finished=true;
    record({...identity,event:'finish',startedAt,endedAt:new Date().toISOString(),
      elapsedMs:Math.max(0,Math.round(performance.now()-start)),phase,outcome,
      ...(error?{error:safeError(error)}:{}),httpStatus,providerRequestIdReceived,
      deadlineReached:signal.aborted&&signal.reason?.name==='TimeoutError',
      socketAssigned,dnsObserved,tcpConnected,tlsVerified,requestStreamFinished,
      ...(proxyTcpConnected||proxyConnectFinished||proxyConnectStatus!==null?{proxyTcpConnected,proxyConnectFinished,proxyConnectStatus}:{})});
  }
  record({...identity,event:'start',startedAt,phase});
  // The relay can settle UNKNOWN as soon as the shared signal aborts. Record
  // the last observed phase synchronously, without letting late I/O append to
  // a closed journal. A failed diagnostic write leaves an incomplete pair.
  const abort=()=>{try{finish('failed',signal.reason);}catch{/* relay still fails closed */}};
  signal.addEventListener('abort',abort,{once:true});
  return {progress,headers,finish,detach:()=>signal.removeEventListener('abort',abort)};
}

async function readJsonBytes(response,signal){
  const stream=response.body;
  assert.ok(stream,'J7_HTTPS_MISSING_BODY');
  const reader=stream.getReader();
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    const chunks=[];
    let size=0;
    while(true){
      signal.throwIfAborted();
      const {value,done}=await reader.read();
      signal.throwIfAborted();
      if(done)break;
      size+=value.byteLength;
      assert.ok(size<=maxBodyBytes,'J7_HTTPS_BODY_LIMIT');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks,size);
  }finally{
    signal.removeEventListener('abort',abort);
    abort();
    reader.releaseLock();
  }
}

// There is deliberately no default sender, key lookup, or retry path.
export function createJ7HttpsExchange({plan,project,apiKey,send,claim,record,recordDiagnostic=()=>{}}){
  assert.ok(typeof apiKey==='string'&&/^sk-[!-~]{12,512}$/.test(apiKey),'J7_HTTPS_CREDENTIAL_FORMAT');
  assert.ok(typeof send==='function','J7_HTTPS_SENDER');
  const {modelEndpoint,countEndpoint,createEndpoint}=plan.transport;
  const endpoints={modelLookup:modelEndpoint,inputCount:countEndpoint,generation:createEndpoint};
  return async (url,{method,body,headers,redirect,signal})=>{
    signal.throwIfAborted();
    const intent=claim();
    assert.ok(intent,'J7_HTTPS_ENDPOINT');
    const diagnostic=transportDiagnostic(intent,signal,recordDiagnostic);
    let response;
    try{
      assert.ok(url.protocol==='https:'&&url.origin==='https://api.openai.com'&&
        url.href===endpoints[intent.kind]&&redirect==='error','J7_HTTPS_ENDPOINT');
      assert.equal(method,intent.kind==='modelLookup'?'GET':'POST','J7_HTTPS_METHOD');
      assert.ok(headers['OpenAI-Project']===project,'J7_HTTPS_PROJECT');
      const row=plan.cases.find(item=>item.id===intent.caseId);
      if(intent.kind==='modelLookup')assert.ok(body===undefined,'J7_HTTPS_MODEL_BODY');
      else assert.ok(row&&typeof body==='string'&&sha256(body)===
        (intent.kind==='inputCount'?row.countBodySha256:row.generationBodySha256),'J7_HTTPS_BODY_DIGEST');
      signal.throwIfAborted();
      diagnostic.progress('request-construction');
      response=await send(url,{method,body,signal,redirect:'error',credentials:'omit',cache:'no-store',
        observe:diagnostic.progress,headers:{
          Authorization:'Bearer '+apiKey,
          'OpenAI-Project':project,
          'X-Client-Request-Id':intent.clientRequestId,
          ...(method==='POST'?{'Content-Type':'application/json'}:{}),
        }});
      signal.throwIfAborted();
      const requestId=response.headers.get('x-request-id');
      diagnostic.headers(response.status,requestId);
      const providerRequestSHA256=providerId.test(requestId??'')?sha256(requestId):null;
      const returnedProject=response.headers.get('openai-project');
      record({clientRequestId:intent.clientRequestId,status:response.status,providerRequestSHA256});
      assert.ok(!response.redirected&&response.url===url.href&&response.status===200,'J7_HTTPS_RESPONSE');
      assert.ok(returnedProject===null||returnedProject===project,'J7_HTTPS_RESPONSE_PROJECT');
      diagnostic.progress('response-body');
      const bytes=await readJsonBytes(response,signal);
      diagnostic.progress('response-validation');
      if(intent.kind==='generation'){
        const envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
        assert.ok(envelope?.service_tier===plan.serviceTier,'J7_HTTPS_RESPONSE_TIER');
      }
      const verified=new Response(bytes,{headers:{'Content-Type':'application/json'}});
      Object.defineProperty(verified,'url',{value:url.href});
      diagnostic.finish('accepted');
      return verified;
    }catch(error){
      void response?.body?.cancel().catch(()=>{});
      diagnostic.finish('failed',error);
      throw error;
    }finally{diagnostic.detach();}
  };
}

// The relay supplies its original per-scenario deadline. The local cap also
// covers callers which only need to verify the handshake and send no HTTP.
const targetHost='api.openai.com';
const authority=targetHost+':443';
export function j7LoopbackProxy(port){
  assert.ok(Number.isInteger(port)&&port>=1&&port<=65535,'J7_PROXY_PORT');
  return {host:'127.0.0.1',port};
}

function transportDeadline(signal){
  return AbortSignal.any([signal,AbortSignal.timeout(20_000)]);
}

async function openTargetTls(proxy,signal,observe){
  signal.throwIfAborted();
  const request=proxyRequest({...proxy,method:'CONNECT',path:authority,
    headers:{Host:authority},agent:false,signal,maxHeaderSize:8192});
  let tunnel,secure;
  try{
    request.once('socket',socket=>{
      observe('proxy-socket');
      socket.once('connect',()=>observe('proxy-tcp-connected',socket.localPort));
    });
    request.once('finish',()=>observe('proxy-connect-finished'));
    const connected=once(request,'connect',{signal});
    request.end();
    const [response,socket,head]=await connected;
    tunnel=socket;
    observe('proxy-connect-response',response.statusCode);
    if(response.statusCode!==200)throw Object.assign(new Error('J7_PROXY_CONNECT_DENIED'),{code:'J7_PROXY_CONNECT_DENIED'});
    if(head.length)throw Object.assign(new Error('J7_PROXY_UNEXPECTED_TUNNEL_BYTES'),{code:'J7_PROXY_UNEXPECTED_TUNNEL_BYTES'});
    signal.throwIfAborted();
    secure=connectTls({socket:tunnel,servername:targetHost,rejectUnauthorized:true,signal});
    await once(secure,'secureConnect',{signal});
    signal.throwIfAborted();
    assert.equal(secure.authorized,true,'J7_PROXY_TARGET_CERTIFICATE');
    observe('tls-verified');
    return secure;
  }catch(error){
    secure?.destroy();tunnel?.destroy();request.destroy();
    throw error;
  }
}

export async function probeJ7TargetTls(proxyPort,signal,observe=()=>{}){
  const socket=await openTargetTls(j7LoopbackProxy(proxyPort),transportDeadline(signal),observe);
  const result={authorized:socket.authorized,servername:socket.servername,protocol:socket.getProtocol(),
    peerCertificateSHA256:socket.getPeerCertificate().fingerprint256,applicationBytesWritten:socket.bytesWritten};
  const closed=new Promise(resolve=>socket.once('close',resolve));
  socket.destroy();
  await closed;
  return result;
}

export async function sendJ7NativeHttps(url,{method,body,headers,signal,redirect,observe=()=>{},proxyPort}){
  assert.ok(url.origin==='https://api.openai.com'&&redirect==='error','J7_NATIVE_HTTPS_SCOPE');
  const deadline=transportDeadline(signal);
  const socket=await openTargetTls(j7LoopbackProxy(proxyPort),deadline,observe);
  try{
    deadline.throwIfAborted();
    // Node uses the supplied connection factory without a default Agent.
    // HTTP starts only on the already authenticated target TLS socket.
    return await new Promise((resolve,reject)=>{
      const request=httpsRequest(url,{method,headers,signal:deadline,
        createConnection:()=>socket,rejectUnauthorized:true},incoming=>{
        try{
          const status=incoming.statusCode;
          observe('http-headers',status,incoming.headers['x-request-id']);
          const hasBody=![204,205,304].includes(status);
          const response=new Response(hasBody?Readable.toWeb(incoming):null,
            {status,headers:incoming.headers});
          Object.defineProperty(response,'url',{value:url.href});
          if(!hasBody)incoming.resume();
          resolve(response);
        }catch(error){incoming.destroy();reject(error);}
      });
      request.once('finish',()=>observe('request-stream-finished'));
      request.once('error',reject);
      request.end(body);
    });
  }catch(error){socket.destroy();throw error;}
}
