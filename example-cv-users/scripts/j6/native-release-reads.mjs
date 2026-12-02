import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {checkedFile} from '../j1-a/inputs.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc,waitForRest} from '../j1-a/target.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {localSocketClosed,startS49Child,stopS49Child} from '../s49/native-services.mjs';
import {j6aNativeTarget} from './native-target.mjs';
import {j6AnonymousLogin} from './release-window.mjs';

const ownerURL='https://users.j6-owner-release.example.invalid/rpc/j6_owner_release';
const mySiteURL='https://users.draft.example.invalid/rpc/get_my_site';
const versionsURL='https://users.appearance.example.invalid/rpc/j5_owner_site_version';
const publicURL='https://users.j6-projection.example.invalid/current';
const headers={'Cache-Control':'no-store'};
const denied=()=>Response.json({code:'42501'},{status:403,headers});

export function bindJ6ReleaseOwnerReads({run,socketPath,owners,jwk,take}){
  const native=j6aNativeTarget(run);
  assert.equal(socketPath,native.restSocket,'J6_A_OWNER_RPC_SOCKET');
  const socket=assertSocketIdentity(socketPath);
  assert.equal(owners.length,2);
  const credentials=new Map();
  for(const {token,uid,sid,siteId} of owners){
    const claims=verifyGoTrueClaims(token,jwk);
    assert.ok([uid,sid,siteId].every(uuid)&&claims.sub===uid&&claims.session_id===sid&&claims.iss===issuer&&
      claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false,'J6_A_READ_OWNER');
    assert.ok(!credentials.has(token),'J6_A_DUPLICATE_READ_OWNER');
    credentials.set(token,siteId);
  }
  assert.equal(new Set(credentials.values()).size,2,'J6_A_READ_OWNER_SITES');
  return async request=>{
    take({binding:1});
    if(![ownerURL,mySiteURL,versionsURL].includes(request.url)||request.method!=='POST'||request.headers.has('cookie')||
      request.headers.get('content-type')!=='application/json')return denied();
    const token=/^Bearer ([\w.-]+)$/.exec(request.headers.get('authorization')??'')?.[1];
    const siteId=credentials.get(token);
    if(!siteId)return denied();
    const argumentsText=await request.text();
    let args;
    try{args=JSON.parse(argumentsText);}catch{return denied();}
    if(!args||Array.isArray(args)||typeof args!=='object')return denied();
    const nativeArgs={target:siteId};
    let functionName;
    if(request.url===mySiteURL){
      if(Object.keys(args).length!==0)return denied();
      functionName='j6_release_site';
    }else if(request.url===versionsURL){
      if(Object.keys(args).sort().join(',')!=='action,command,target'||args.target!==siteId||args.action!=='list'||
        (args.command!==null&&(!args.command||Object.keys(args.command).join(',')!=='after'||!uuid(args.command.after))))return denied();
      nativeArgs.after_id=args.command?.after??null;
      functionName='j6_release_versions';
    }else{
      if(Object.keys(args).sort().join(',')!=='command,target,view_key'||args.target!==siteId||args.view_key!=='status'||args.command!==null)
        return denied();
      nativeArgs.view_key='status';
      nativeArgs.command=null;
      functionName='j6_owner_release';
    }
    assertSocketIdentity(socketPath,socket);
    take({rpc:1});
    const reply=await unixRpc(socketPath,functionName,nativeArgs,token,'site_api',request.signal,8192);
    return Response.json(reply.status===200?reply.body:{code:reply.body?.code},{status:reply.status,headers});
  };
}

export async function openJ6AnonymousProjection({run,foundation,postgrest,addresses,take,signal}){
  const native=j6aNativeTarget(run);
  assert.equal(foundation.target.root,native.root,'J6_A_ANONYMOUS_ROOT');
  assert.equal(foundation.database,native.database,'J6_A_ANONYMOUS_DATABASE');
  const hosts=new Set(addresses.map(row=>row.hostname));
  assert.ok(hosts.size===2&&[...hosts].every(host=>/^s49-acceptance-(alice|bob)\.sites\.example\.test$/.test(host)));
  checkedFile(postgrest.path,postgrest.sha256);
  const socketPath=join(native.root,'anonymous-rest.sock');
  assert.ok(!existsSync(socketPath),'J6_A_ANONYMOUS_SOCKET_IN_USE');
  const child=startS49Child(postgrest.path,[],{cwd:native.root,path:join(native.root,'anonymous-postgrest.log'),env:{
    PATH:'/usr/bin:/bin',PGRST_DB_URI:foundation.target.dsn(j6AnonymousLogin,native.database),PGRST_DB_SCHEMAS:'site_api',
    PGRST_DB_ANON_ROLE:'anon',PGRST_DB_CONFIG:'false',PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'1',
    PGRST_OPENAPI_MODE:'disabled',PGRST_SERVER_UNIX_SOCKET:socketPath,PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'info',
  }});
  async function close(){
    await stopS49Child(child);
    assert.ok(await localSocketClosed({path:socketPath}),'J6_A_ANONYMOUS_SOCKET_SURVIVED');
  }
  try{
    const socket=await waitForRest(child,socketPath);
    const dispatch=async(hostname,requestSignal)=>{
      signal?.throwIfAborted();
      assertSocketIdentity(socketPath,socket);
      take({rpc:1});
      return unixRpc(socketPath,'j6_current_public_release',{hostname},null,'site_api',requestSignal,2_001_024);
    };
    let ready=false;
    for(let attempt=0;attempt<8;attempt++){
      const probe=await dispatch('reserved.sites.example.test',signal);
      if(probe.status===404&&probe.body?.code==='PT404'){ready=true;break;}
      assert.ok(['PGRST002','PGRST202'].includes(probe.body?.code),'J6_A_ANONYMOUS_PROBE');
      await wait(100,undefined,{signal});
    }
    assert.ok(ready,'J6_A_ANONYMOUS_SCHEMA_NOT_READY');
    return {
      close,
      async fetch(request){
        take({binding:1});
        const missing=()=>new Response(null,{status:404,headers});
        if(request.method!=='POST'||request.url!==publicURL||request.headers.has('cookie')||
          request.headers.has('authorization')||request.headers.get('content-type')!=='application/json')return missing();
        const args=await request.json().catch(()=>null);
        if(!args||Object.keys(args).length!==1||!hosts.has(args.hostname))return missing();
        const reply=await dispatch(args.hostname,request.signal);
        if(reply.status!==200)return new Response(null,{status:reply.status===404?404:503,headers});
        return Response.json(reply.body,{headers});
      },
    };
  }catch(error){await close();throw error;}
}
