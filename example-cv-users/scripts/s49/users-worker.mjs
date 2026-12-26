import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {ownerSharePath,recipientPdfPath,recipientSharePath} from '../../lib/pdf-share/contract.ts';
import {runtime} from '../../tests/runtime.mjs';
import {localSocketClosed} from './native-services.mjs';
import {readStrictLocalIdentity,strictLocalTls} from './local-tls.mjs';

function routeLabel(path,method){
  if(path==='/api/account/login'&&method==='POST')return 'login';
  if(path==='/api/account/logout'&&method==='POST')return 'logout';
  if(path==='/api/files'&&method==='GET')return 'file_catalog';
  if(path==='/api/files/upload'&&method==='POST')return 'file_upload';
  if(path==='/api/files/reference'&&method==='POST')return 'file_reference';
  if(/^\/api\/files\/[a-f0-9-]+\/content$/.test(path)&&method==='GET')return 'file_content';
  if(/^\/api\/files\/operations\/[a-f0-9-]+$/.test(path)&&method==='GET')return 'file_original';
  if(path==='/api/sites/resume-text/save'&&method==='POST')return 'project_save';
  if(path==='/api/sites/resume-text/operation'&&method==='POST')return 'project_original';
  if(path.startsWith('/api/sites/'))return 'site_data';
  if(path.startsWith('/api/'))return 'other_api';
  if(path==='/dashboard'||path.startsWith('/dashboard/'))return 'dashboard';
  if(/^\/(?:favicon\.ico|apple-touch-icon(?:-precomposed)?\.png)$/.test(path))return 'browser_icon';
  return undefined;
}

async function completeBody(stream){
  const reader=stream.getReader();
  const parts=[];
  let size=0,timedOut=false,atEnd=false;
  const timer=setTimeout(()=>{
    timedOut=true;
    void reader.cancel('LOCAL_AUDIT_TIMEOUT').catch(()=>{});
  },8000);
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done){atEnd=true;break;}
      size+=value.byteLength;
      assert.ok(size<=16*1024*1024,'Local response exceeds the audit limit');
      parts.push(Buffer.from(value));
    }
    assert.equal(timedOut,false,'Local response did not reach EOF in the audit window');
    return Buffer.concat(parts);
  }finally{
    clearTimeout(timer);
    if(!atEnd)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function openS49UsersWorker({root,auth,budget,recordHttp,recordDispatched,authorizeTextRpc,share,responseAudit,completeResponses=false,makeRuntime=runtime,listenPort,dispatch}){
  const auditedCapture=strictLocalTls||completeResponses;
  let port,origin,shareOrigin,mf;
  if(listenPort!=null)assert.ok(Number.isSafeInteger(listenPort)&&listenPort>1024&&listenPort<=65535);
  let tls;
  if(strictLocalTls)tls=readStrictLocalIdentity();
  else{
    const key=join(root,'worker-local.key'),certificate=join(root,'worker-local.pem');
    execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
      '-subj','/CN=localhost',...(share?['-addext','subjectAltName=DNS:localhost,IP:127.0.0.1']:[]),
      '-keyout',key,'-out',certificate],{cwd:root,timeout:5000,stdio:'ignore'});
    chmodSync(key,0o600);
    tls={key:readFileSync(key),cert:readFileSync(certificate)};
  }
  let assets;
  const createWorker=()=>makeRuntime({bindings:{
    USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:auth.publishableKey,
    USERS_APP_ORIGIN:origin,USERS_PRIVATE_ASSETS_MODE:'candidate',
    ...(authorizeTextRpc?{USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',
      USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private'}:{}),
    ...(share?{USERS_PDF_SHARE_MODE:'candidate',USERS_PDF_SHARE_ORIGIN:shareOrigin,USERS_HISTORY_MODE:'synthetic'}:{}),
  },serviceBindings:{
    USERS_PRIVATE_ASSETS:request=>assets?assets(request):Response.json({code:'ASSET_UNAVAILABLE'},{status:503}),
    ...(authorizeTextRpc?{USERS_INTRODUCTION_RPC:authorizeTextRpc,USERS_RESUME_TEXT_RPC:authorizeTextRpc}:{}),
    ...(share?{USERS_PDF_SHARE_OWNER:share.owner,USERS_PDF_SHARE_READER:share.reader,USERS_HISTORY_RPC:share.history}:{}),
  },outboundService:request=>auth.fromWorker(request)});
  let internal;
  const sockets=new WeakMap();
  const listener=createServer({key:tls.key,cert:tls.cert},async(incoming,out)=>{
    if(!internal){out.writeHead(503,{'Cache-Control':'no-store',Connection:'close'});out.end();return;}
    const socket=incoming.socket;
    const state=sockets.get(socket)??{active:0,finished:0};
    sockets.set(socket,state);
    state.active++;
    out.once('finish',()=>{state.finished++;state.active--;});
    out.once('close',()=>{if(!out.writableFinished)state.active--;});
    let browser,requestId,registeredResponse=false,streamingResponse=false,upstreamFailed=false,stage='request';
    try{
      if(responseAudit){
        const agent=incoming.headers['user-agent']??'';
        browser=agent.includes('Chrome/')?'chrome':agent.includes('Version/')&&agent.includes('Safari/')?'safari':'other';
        requestId=responseAudit.request({method:incoming.method,url:incoming.url,headers:incoming.headers,browser});
      }
      const recipient=incoming.headers.host==='127.0.0.1:'+port&&Boolean(shareOrigin);
      assert.ok(recipient||incoming.headers.host==='localhost:'+port);
      assert.ok(incoming.url?.startsWith('/')&&!incoming.url.startsWith('//'));
      const boundOrigin=recipient?shareOrigin:origin;
      const url=new URL(incoming.url,boundOrigin);
      assert.equal(url.origin,boundOrigin);
      const shareLabel=url.pathname===ownerSharePath?(incoming.method==='POST'?'share_submit':'share_list'):
        url.pathname===ownerSharePath+'/receipt'?'share_receipt':
        url.pathname===recipientSharePath?'recipient_page':url.pathname===recipientPdfPath?'recipient_pdf':undefined;
      const label=(share?shareLabel:undefined)??routeLabel(url.pathname,incoming.method)??(share?'page_or_asset':undefined);
      const auditRoute=shareLabel??label??(url.pathname.startsWith('/_next/static/')?'static_asset':
        url.pathname==='/login'?'login_page':'page_or_asset');
      const headers=new Headers(incoming.headers);
      if(label){
        const writing=label==='file_upload'||label==='file_reference'||label==='project_save';
        const original=label==='file_original'||label==='project_original'||label==='share_receipt';
        budget.http('worker',label,...(writing?['operationEntrances']:original?['originalKeyReads']:[]),
          ...(recipient&&shareLabel?['recipientHttp']:[]));
        if(label==='file_upload'){
          const key=headers.get('x-request-id');
          if(uuid(key))recordDispatched({label,key});
        }
      }
      const requestInit={method:incoming.method,headers,redirect:'manual',
        ...(!['GET','HEAD'].includes(incoming.method)?{body:Readable.toWeb(incoming),duplex:'half'}:{})};
      const forward=body=>mf.dispatchFetch(url.toString(),body===undefined?requestInit:{...requestInit,body});
      stage='dispatch';
      const response=await (dispatch?dispatch({url,method:incoming.method,headers,body:requestInit.body},forward):forward());
      stage='response';
      if(label)recordHttp({layer:'worker',route:label,status:response.status,
        ...(recipient?{recipient:true,accountCookie:headers.has('cookie')}:{}),
        noStore:/\bno-store\b/.test(response.headers.get('cache-control')??'')});
      out.statusCode=response.status;
      for(const [name,value] of response.headers)if(name!=='set-cookie')out.setHeader(name,value);
      const cookies=response.headers.getSetCookie();
      if(cookies.length)out.setHeader('set-cookie',cookies);
      const sendBody=response.body!==null&&incoming.method!=='HEAD'&&![204,304].includes(response.status);
      let tap;
      if(responseAudit){
        if(auditedCapture){
          const mark='ecv_audit_'+requestId;
          const previous=out.getHeader('server-timing');
          out.setHeader('server-timing',previous?previous+', '+mark:mark);
          const bytes=sendBody?await completeBody(response.body):Buffer.alloc(0);
          responseAudit.response({requestId,route:auditRoute,status:out.statusCode,headers:out.getHeaders(),browser,hasBody:sendBody},bytes);
          registeredResponse=true;
          responseAudit.assertNoMatch();
          out.end(bytes);
          return;
        }
        tap=responseAudit.response({requestId,route:auditRoute,status:out.statusCode,headers:out.getHeaders(),browser,hasBody:sendBody});
        registeredResponse=true;
      }
      if(sendBody){
        if(dispatch&&!responseAudit&&(out.closed||out.destroyed)){
          await response.body.cancel().catch(()=>{});
          recordHttp({layer:'worker',route:'local_failure',status:response.status,
            stage:'response',code:'CLIENT_CLOSED_BEFORE_PIPE',clientClosed:true});
          return;
        }
        streamingResponse=true;
        const source=Readable.fromWeb(response.body);
        source.once('error',()=>{upstreamFailed=!out.destroyed;});
        await pipeline(source,...(tap?[tap]:[]),out);
      }else{
        out.end();
        await response.body?.cancel().catch(()=>{});
      }
    }catch(error){
      const clientClosed=streamingResponse&&!upstreamFailed&&out.destroyed&&
        ['ERR_STREAM_PREMATURE_CLOSE','ECONNRESET','ABORT_ERR'].includes(error.code);
      if(out.headersSent||clientClosed)out.destroy();
      else{
        out.statusCode=503;
        out.setHeader('content-type','application/json');
        out.setHeader('cache-control','private, no-store');
        const failure=Buffer.from(JSON.stringify({code:'LOCAL_ACCEPTANCE_STOP'}));
        if(requestId&&!registeredResponse){
          if(auditedCapture)out.setHeader('server-timing','ecv_audit_'+requestId);
          const tap=responseAudit.response({requestId,route:'local_failure',status:503,headers:out.getHeaders(),browser,hasBody:true});
          await pipeline(Readable.from([failure]),tap,out).catch(()=>out.destroy());
        }else out.end(failure);
      }
      recordHttp({layer:'worker',route:'local_failure',status:503,error:error.name,stage,
        ...(typeof error.code==='string'&&/^[A-Z_]+$/.test(error.code)?{code:error.code}:{}),...(clientClosed?{clientClosed:true}:{})});
    }
  });
  if(responseAudit&&auditedCapture){
    listener.on('tlsClientError',(error,socket)=>responseAudit.gatewayFault('tls',error,socket));
    listener.on('clientError',(error,socket)=>{
      const events=sockets.get(socket);
      responseAudit.gatewayFault('http',error,socket,events?.active===0&&events.finished>0);
      socket.destroy();
    });
  }
  try{
    // Hold the actual loopback socket while constructing the runtime. Probing
    // then releasing a free port raced other listeners in parallel CI.
    listener.listen(listenPort??0,'127.0.0.1');
    await once(listener,'listening');
    port=listener.address().port;
    assert.ok(Number.isSafeInteger(port)&&port>1024&&port<=65535);
    origin='https://localhost:'+port;
    shareOrigin=share?'https://127.0.0.1:'+port:undefined;
    mf=createWorker();
    internal=await mf.ready;
    assert.equal(internal.hostname,'127.0.0.1');
  }catch(error){
    listener.closeAllConnections();
    const cleanup=await Promise.allSettled([
      listener.listening&&new Promise((resolve,reject)=>listener.close(e=>e?reject(e):resolve())),
      mf?.dispose(),
    ]);
    const failed=cleanup.filter(item=>item.status==='rejected');
    if(failed.length)throw new AggregateError([error,...failed.map(item=>item.reason)],'Worker setup and cleanup failed');
    throw error;
  }
  return {
    port,origin,shareOrigin,
    bindAssets(handler){
      assert.equal(assets,undefined);
      assert.equal(typeof handler,'function');
      assets=handler;
    },
    async close(){
      assets=undefined;
      listener.closeAllConnections();
      await Promise.all([new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve())),mf.dispose()]);
      const workerClosed=await localSocketClosed({host:'127.0.0.1',port:Number(internal.port)});
      return workerClosed&&await localSocketClosed({host:'127.0.0.1',port});
    },
  };
}
