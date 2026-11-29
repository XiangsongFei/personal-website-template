import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {runtime} from '../../tests/runtime.mjs';
import {freeLocalPort,localSocketClosed} from './native-services.mjs';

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
  return undefined;
}

export async function openS49UsersWorker({root,auth,budget,recordHttp,recordDispatched,authorizeTextRpc,makeRuntime=runtime}){
  const port=await freeLocalPort();
  const origin='https://localhost:'+port;
  const key=join(root,'worker-local.key'), certificate=join(root,'worker-local.pem');
  execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
    '-subj','/CN=localhost','-keyout',key,'-out',certificate],{cwd:root,timeout:5000,stdio:'ignore'});
  chmodSync(key,0o600);
  let assets;
  const mf=makeRuntime({bindings:{
    USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:auth.publishableKey,
    USERS_APP_ORIGIN:origin,USERS_PRIVATE_ASSETS_MODE:'candidate',
    ...(authorizeTextRpc?{USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',
      USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private'}:{}),
  },serviceBindings:{
    USERS_PRIVATE_ASSETS:request=>assets?assets(request):Response.json({code:'ASSET_UNAVAILABLE'},{status:503}),
    ...(authorizeTextRpc?{USERS_INTRODUCTION_RPC:authorizeTextRpc,USERS_RESUME_TEXT_RPC:authorizeTextRpc}:{}),
  },outboundService:request=>auth.fromWorker(request)});
  let internal;
  const listener=createServer({key:readFileSync(key),cert:readFileSync(certificate)},async(incoming,out)=>{
    try{
      assert.equal(incoming.headers.host,'localhost:'+port);
      assert.ok(incoming.url?.startsWith('/')&&!incoming.url.startsWith('//'));
      const url=new URL(incoming.url,origin);
      assert.equal(url.origin,origin);
      const label=routeLabel(url.pathname,incoming.method);
      const headers=new Headers(incoming.headers);
      if(label){
        const writing=label==='file_upload'||label==='file_reference'||label==='project_save';
        const original=label==='file_original'||label==='project_original';
        budget.http('worker',label,...(writing?['operationEntrances']:original?['originalKeyReads']:[]),
          ...(label==='project_save'&&authorizeTextRpc?['explicitProjectSaves']:[]));
        if(label==='file_upload'){
          const key=headers.get('x-request-id');
          if(uuid(key))recordDispatched({label,key});
        }
      }
      const response=await mf.dispatchFetch(url.toString(),{method:incoming.method,headers,redirect:'manual',
        ...(!['GET','HEAD'].includes(incoming.method)?{body:Readable.toWeb(incoming),duplex:'half'}:{})});
      if(label)recordHttp({layer:'worker',route:label,status:response.status,
        noStore:/\bno-store\b/.test(response.headers.get('cache-control')??'')});
      out.statusCode=response.status;
      for(const [name,value] of response.headers)if(name!=='set-cookie')out.setHeader(name,value);
      const cookies=response.headers.getSetCookie();
      if(cookies.length)out.setHeader('set-cookie',cookies);
      if(response.body)await pipeline(Readable.fromWeb(response.body),out);
      else out.end();
    }catch(error){
      if(out.headersSent)out.destroy();
      else{
        out.writeHead(503,{'Content-Type':'application/json','Cache-Control':'private, no-store'});
        out.end(JSON.stringify({code:'LOCAL_ACCEPTANCE_STOP'}));
      }
      recordHttp({layer:'worker',route:'local_failure',status:503,error:error.name});
    }
  });
  try{
    internal=await mf.ready;
    assert.equal(internal.hostname,'127.0.0.1');
    listener.listen(port,'127.0.0.1');
    await once(listener,'listening');
  }catch(error){
    listener.close();
    await mf.dispose();
    throw error;
  }
  return {
    port,origin,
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
