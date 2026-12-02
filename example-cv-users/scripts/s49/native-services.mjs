import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {closeSync,lstatSync,openSync,readFileSync,realpathSync,unlinkSync} from 'node:fs';
import {connect,createServer} from 'node:net';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {assertListenerOwner,assertSocketIdentity,portClosed} from '../j1-a/target.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j6aNativeTarget} from '../j6/native-target.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const apiLogin='ecv_s3_internal_api_login';
const restBinPath='../../s35-hosted-acceptance-20261122-58ae9ac7/example-cv-users/.runtime/s37-b-chain-20261126/postgrest';

export async function freeLocalPort(){
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}

export function localSocketClosed(options){
  return new Promise(resolve=>{
    const socket=connect(options);
    socket.once('error',error=>resolve(['ENOENT','ECONNREFUSED'].includes(error.code)));
    socket.once('connect',()=>{socket.destroy();resolve(false);});
  });
}

export function startS49Child(binary,args,{cwd,env,path}){
  const output=openSync(path,'wx',0o600);
  try{
    const child=spawn(binary,args,{cwd,env,stdio:['ignore',output,output]});
    return child;
  }finally{closeSync(output);}
}

export async function stopS49Child(child){
  if(!child?.pid||child.exitCode!==null||child.signalCode!==null)return;
  const done=once(child,'exit');
  child.kill('SIGTERM');
  const timer=setTimeout(()=>child.kill('SIGKILL'),3000);
  try{await done;}finally{clearTimeout(timer);}
}

async function until(child,signal,operation){
  for(let i=0;i<80;i++){
    signal?.throwIfAborted();
    if(!child.pid||child.exitCode!==null||child.signalCode!==null)throw Error('S49_NATIVE_PROCESS_EXITED');
    const value=await operation();
    if(value)return value;
    await wait(60,undefined,{signal});
  }
  throw Error('S49_NATIVE_SERVICE_NOT_READY');
}

export function createS49NativeServices({root,output,catalog,sql,evidence,signal,countStartupHttp,j4Source,j5Source,j6aSource}){
  assert.ok([j4Source,j5Source,j6aSource].filter(Boolean).length<=1,'NATIVE_SOURCE_PROFILE');
  const source=j4Source??j5Source??j6aSource;
  const pinned=j6aSource?j6aNativeTarget(j6aSource.run):j5Source?j5NativeTarget(j5Source.run):undefined;
  if(source){
    if(j4Source)assert.match(j4Source.run,/^j4-[a-f0-9]{16}$/,'J4_SOURCE_NATIVE_RUN');
    assert.equal(root,pinned?.root??'/private/tmp/ecv-'+source.run);
    assert.equal(output,root);
  }
  const restBin=realpathSync(source?.rest??restBinPath);
  assert.equal(digest(readFileSync(restBin)),'458c268cd6099659e9ef985520d857000b5c99f5f9076e31a7dc8acfe70dbe92');
  assert.equal(digest(readFileSync(catalog.auth.binary)),'0d9fed811548b67c45b6a97306ca4eefcb6714011e5294c836e8abdaacfaeda1');
  const socketPath=join(root,'rest.sock');
  const restLog=join(output,'postgrest.log');
  let auth,rest,restIdentity,authPort,temporaryLogin=false;
  const assertAuthListener=()=>assertListenerOwner(auth,authPort);
  const schemaLoads=()=>[...readFileSync(restLog,'utf8').matchAll(
    /Schema cache loaded (\d+) Relations?[,;] (\d+) Relationships?[,;] (\d+) (?:Functions?|RPCs?)/gi)];
  async function reloadSchema(functions){
    const prior=schemaLoads().length;
    assert.ok(rest?.kill('SIGUSR1'));
    const loaded=await until(rest,signal,()=>schemaLoads()[prior]);
    assert.equal(Number(loaded[3]),functions);
  }
  return {
    async start(){
      const restVersion=execFileSync(restBin,['--version'],{encoding:'utf8',timeout:5000}).trim();
      assert.match(restVersion,/^PostgREST 16\.6(?:\s|$)/);
      authPort=pinned?.authPort??(source?19442:await freeLocalPort());
      if(source)assert.ok(await portClosed(authPort),'NATIVE_SOURCE_AUTH_PORT_BUSY');
      const authOrigin='http://127.0.0.1:'+authPort;
      auth=startS49Child(catalog.auth.binary,['serve'],{cwd:catalog.auth.cwd,path:join(output,'gotrue.log'),
        env:{...catalog.auth.env,API_EXTERNAL_URL:authOrigin,PORT:String(authPort)},
      });
      const authHealth=await until(auth,signal,async()=>{
        if(source){
          try{assertAuthListener();}catch{return null;}
        }
        countStartupHttp?.('auth','startup_health');
        try{
          const response=await fetch(authOrigin+'/health',{signal:AbortSignal.timeout(350),redirect:'error'});
          return response.ok?await response.json():null;
        }catch{return null;}
      });
      assert.equal(authHealth.version,'v2.198.0');
      if(source)assertAuthListener();
      countStartupHttp?.('auth','startup_jwks');
      const response=await fetch(authOrigin+'/.well-known/jwks.json',{signal:AbortSignal.timeout(2000),redirect:'error'});
      assert.equal(response.status,200);
      const jwks=await response.json();
      assert.equal(jwks.keys.length,1);
      for(const field of ['kty','crv','x','y','kid'])assert.equal(jwks.keys[0][field],catalog.auth.publicKey[field]);
      assert.equal(jwks.keys[0].d,undefined);
      evidence.auth={version:authHealth.version,loopback:true,jwksSha256:digest(JSON.stringify(jwks))};
      return {authOrigin,jwks,...(source?{assertAuthListener}:{})};
    },
    async startPostgrest(jwks,functions=21){
      const loginGuard=sql(`SELECT (NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
        AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit)
        FROM pg_roles WHERE rolname='${apiLogin}';`);
      assert.equal(loginGuard,'t');
      if(source)temporaryLogin=true;
      sql(`ALTER ROLE ${apiLogin} LOGIN;`);
      if(!source)temporaryLogin=true;
      rest=startS49Child(restBin,[],{cwd:root,path:restLog,env:{
        PATH:'/usr/bin:/bin',PGRST_DB_URI:catalog.dsn(apiLogin)+'&application_name=s49-native-postgrest',PGRST_DB_SCHEMAS:'site_api',
        PGRST_DB_CONFIG:'false',PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:countStartupHttp?'4':'1',
        PGRST_OPENAPI_MODE:'disabled',PGRST_JWT_AUD:'authenticated',PGRST_JWT_SECRET:JSON.stringify(jwks),
        PGRST_SERVER_UNIX_SOCKET:socketPath,PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'info',
      }});
      const loaded=await until(rest,signal,()=>schemaLoads().at(-1));
      const socket=lstatSync(socketPath);
      if(source)restIdentity=assertSocketIdentity(socketPath);
      const mode=(socket.mode&0o777).toString(8);
      evidence.postgrestListener={socket:socket.isSocket(),owned:socket.uid===process.getuid(),mode,functions:Number(loaded[3])};
      assert.deepEqual(evidence.postgrestListener,{socket:true,owned:true,mode:'600',functions});
      assert.ok(Number(loaded[3])>=8);
      const logPath=sql("SELECT pg_current_logfile('jsonlog');");
      assert.match(logPath,/^log\/postgresql-[0-9_-]+[.]json$/);
      const login=await until(rest,signal,()=>{
        return readFileSync(join(root,'pg',logPath),'utf8').trim().split('\n').some(line=>{
          const entry=JSON.parse(line);
          return entry.user===apiLogin&&entry.dbname==='ecv_s49_r02'&&entry.remote_host==='[local]'&&
            entry.message.startsWith('connection authorized:');
        });
      });
      const clients=JSON.parse(sql(`SELECT json_build_object(
        'login',${login},
        'tcp',EXISTS(SELECT FROM pg_stat_activity WHERE client_addr IS NOT NULL),
        'ownerRpcOpen',has_function_privilege('authenticated','site_api.s49_file_authority()','EXECUTE'),
        'globalBusinessOpen',(SELECT enabled OR proof_verifier_ready FROM site_private.business_runtime));`));
      evidence.postgrestCatalog=clients;
      assert.deepEqual(clients,{login:true,tcp:false,ownerRpcOpen:false,globalBusinessOpen:false});
      evidence.postgrest={version:'16.6',schema:'site_api',functions:Number(loaded[3]),socketMode:'0600',...clients};
      return socketPath;
    },
    reloadSchema,
    async reloadPrivateTextSchema(functions=24){
      await reloadSchema(functions);
      return {functions,added:['s49_private_text','s49_catalog_context','s49_content_context']};
    },
    async close(){
      await Promise.all([stopS49Child(rest),stopS49Child(auth)]);
      if(temporaryLogin){
        sql(`ALTER ROLE ${apiLogin} NOLOGIN;`);
        assert.equal(sql(`SELECT NOT rolcanlogin AND NOT EXISTS(
          SELECT FROM pg_stat_activity WHERE usename='${apiLogin}') FROM pg_roles WHERE rolname='${apiLogin}';`),'t');
      }
      const [restClosed,authClosed]=await Promise.all([
        localSocketClosed({path:socketPath}),
        authPort?localSocketClosed({host:'127.0.0.1',port:authPort}):true,
      ]);
      if(source&&restIdentity&&restClosed){
        try{assertSocketIdentity(socketPath,restIdentity);unlinkSync(socketPath);}
        catch(error){if(error.code!=='ENOENT')throw error;}
      }
      evidence.closedNativeServices={authClosed,restClosed,temporaryLoginClosed:true};
      return authClosed&&restClosed;
    },
  };
}
