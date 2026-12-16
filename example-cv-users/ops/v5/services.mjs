import {observeApiLaunch,requireApiStop} from '../../scripts/shared/private-postgrest.node.mjs';
// Separate OS processes and credential directories. The build has no approved target by default.
import {createHash,X509Certificate} from 'node:crypto';
import {createSecureContext} from 'node:tls';
import {createRequire} from 'node:module';
import {request} from 'node:http';
import {lstat,readFile,writeFile,rename,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {v5Target} from '../../lib/v5-target.ts';
import {createBusinessBinding} from '../../lib/business/binding.mjs';
import {createOwnerAuth} from '../../lib/business/owner-auth.node.mjs';
import {createOwnerRpc} from '../../lib/business/owner-rpc.node.mjs';
import {startOwnerQualificationIngressService} from '../../lib/business/owner-qualification-ingress.node.mjs';
import {createPhaseOneRegistrar,createPhaseOneRegistration} from '../../lib/business/phase1-registration.node.mjs';
import {readCredential,readReceiverCredentials} from '../sgp1/receiver-credentials.mjs';
import {registrarServer} from '../phase1/registrar.mjs';
import {startGoalCHostedTextPostgrest} from '../../scripts/s36-hosted/goal-c-text-postgrest.mjs';

const require=createRequire(new URL('../../scripts/s36-hosted/package.json',import.meta.url));
const registrarSocket='/run/ecv-staging-registrar.sock';
const readiness='/run/ecv-staging-api/ready';
const sha=value=>createHash('sha256').update(value).digest('hex');

export function v5Receivers(){
  const t=v5Target();
  const binding=channel=>createBusinessBinding({project:t.project,authIssuer:t.issuer,privateOrigin:channel.origin,
    registrarHost:t.database.databaseHost,socketPath:t.database.socketPath});
  const rpc=(channel,routines)=>createOwnerRpc({origin:channel.origin,profile:t.database.profile,routines,v5Channel:channel.service});
  return {binding,setup:rpc(t.setupChannel,[t.setup]),text:rpc(t.textChannel,t.text)};
}

async function checkRegistrar(){
  const socket=await lstat(registrarSocket);
  if(!socket.isSocket()||socket.uid!==process.geteuid()||(socket.mode&0o7777)!==0o600)throw Error('V5_SOCKET');
}

// Read and validate the entire set before starting even the first listener.
export async function receiverCredentials(directory){
  const t=v5Target();
  const result=new Map();
  for(const channel of t.channels){
    const cred=await readReceiverCredentials(directory,new URL(channel.origin).hostname,channel.service+'-');
    if(cred.publishableKey!==t.publishableKey)throw Error('V5_RECEIVER_PROJECT');
    const server=new X509Certificate(cred.tls.cert);
    if(!(server.validToDate.getTime()>t.expiresAt))throw Error('V5_RECEIVER_EXPIRY');
    if(t.vpc){
      const r=t.vpc.routes[channel.service],ca=new X509Certificate(cred.tls.ca);
      const single=pem=>pem.trim().match(/-----BEGIN CERTIFICATE-----/g)?.length===1;
      if(!single(cred.tls.ca)||!single(cred.tls.cert)||!ca.ca||server.ca||
        sha(server.raw)!==r.serverSha256||sha(ca.raw)!==r.caSha256||
        ca.validFromDate.getTime()>Date.now()||ca.validToDate.getTime()<=t.expiresAt||
        !server.checkIssued(ca)||!server.verify(ca.publicKey))throw Error('V5_VPC_TLS');
    }
    createSecureContext({...cred.tls,minVersion:'TLSv1.2'});
    result.set(channel.service,cred);
  }
  return result;
}

async function register(proof,signal){
  v5Target();
  await checkRegistrar();
  await new Promise((resolve,reject)=>{
    const body=JSON.stringify(proof);
    const req=request({socketPath:registrarSocket,path:'/register',method:'POST',agent:false,
      signal:AbortSignal.any([signal,AbortSignal.timeout(3000)]),
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
      res.once('error',reject);
      res.once('end',()=>res.complete&&res.statusCode===204?resolve():reject(Error('V5_REGISTER_UNKNOWN')));
      res.resume();
    });
    req.once('error',reject);
    req.end(body);
  });
}

async function signingKey(read,t){
  const slot=JSON.parse(await read('signing-key'));
  const {id,notBefore,signUntil,verifyUntil,material,revoked}=slot;
  if(Object.keys(slot).length!==6||revoked!==false||typeof id!=='string'||typeof material!=='string')throw Error('V5_SLOT');
  const now=Math.floor(Date.now()/1000);
  if(!/^goal-c-s3-r3-[a-f0-9]{16}$/.test(id)||![notBefore,signUntil,verifyUntil].every(Number.isSafeInteger)||
     notBefore*1000<t.createdAt||notBefore>now||now>=signUntil||signUntil>verifyUntil||verifyUntil*1000>t.expiresAt||
     !/^[A-Za-z0-9_-]{43}$/.test(material??''))throw Error('V5_KEY_WINDOW');
  const raw=Buffer.from(material,'base64url');
  try{
    if(raw.length!==32||raw.toString('base64url')!==material)throw Error('V5_KEY');
    const macKey=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const key=Object.freeze({project:t.project,id,notBefore,signUntil,verifyUntil,macKey,revoked:false});
    return value=>value===id?key:undefined;
  }finally{raw.fill(0);}
}

export async function drain(listeners){
  const results=await Promise.allSettled(listeners.map(listener=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>listener.closeAllConnections(),8000);
    timer.unref();
    listener.close(error=>{clearTimeout(timer);if(error)reject(error);else resolve();});
  })));
  if(results.some(result=>result.status==='rejected'))throw Error('V5_DRAIN_FAILED');
}

async function serve(role,directory,signal){
  const t=v5Target();
  if(!['api','registrar','receivers'].includes(role)||!directory?.startsWith('/')||process.geteuid()===0)
    throw Error('V5_SERVICE');
  const read=name=>readCredential(directory,name);
  const ca=await read('db-ca');
  if(sha(ca)!==t.caSha256)throw Error('V5_CA');
  const identity=sha(t.project+'/postgres/'+t.database.serverVersionNum);
  const listeners=[];
  try{
    if(role==='api'){
      const runtime=await observeApiLaunch(startGoalCHostedTextPostgrest,{projectRef:t.project,authIssuer:t.issuer,
        serverVersionNum:t.database.serverVersionNum,jwksSha256:t.jwksSha256,caSha256:t.caSha256,
        caFile:join(directory,'db-ca'),binary:'/opt/ecv-staging/current/bin/postgrest',groupAccess:true,
        password:(await read('api-password')).trimEnd(),identityToken:(await read('startup-token')).trim(),
        socketPath:t.database.socketPath,signal});
      try{
        signal.throwIfAborted();
        await writeFile(readiness+'.pending',identity,{mode:0o600,flag:'wx'});
        await chmod(readiness+'.pending',0o640);
        await rename(readiness+'.pending',readiness);
        requireApiStop(await runtime.exited,signal,t.expiresAt);
      }finally{await runtime.close();}
      return;
    }
    const {Client}=require('pg');
    if(role==='registrar'){
      if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1'||
        process.env.LISTEN_FDNAMES!=='v5-registrar')throw Error('V5_FD');
      const run=createPhaseOneRegistrar({project:t.project,Client,ca,password:(await read('registrar-password')).trimEnd()});
      const server=registrarServer((proof,s)=>{v5Target();return run(proof,s);});
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({fd:3},resolve);});
      listeners.push(server);
    }else{
      const {uid,gid}=JSON.parse(await read('api-owner'));
      if(![uid,gid].every(x=>Number.isSafeInteger(x)&&x>0)||uid===process.geteuid())throw Error('V5_API_OWNER');
      for(let i=0;i<150;i++){
        signal.throwIfAborted();
        const ready=await lstat(readiness).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
        if(ready){
          if(!ready.isFile()||ready.uid!==uid||ready.gid!==gid||(ready.mode&0o7777)!==0o640||
            await readFile(readiness,'utf8')!==identity)throw Error('V5_API_SCOPE');
          break;
        }
        if(i===149)throw Error('V5_API_TIMEOUT');
        await wait(100,undefined,{signal});
      }
      const {binding,setup,text}=v5Receivers();
      await checkRegistrar();
      const credentials=await receiverCredentials(directory);
      const endpoint=(channel,listenPort)=>{
        const cred=credentials.get(channel.service);
        const auth=createOwnerAuth({publishableKey:cred.publishableKey,hostedV5:true});
        return {enabled:true,binding:binding(channel),...auth,tls:cred.tls,trustedFingerprint:channel.trustedFingerprint,
          listenHost:'127.0.0.1',listenPort,peerPolicy:{uid,gid,access:'phase1-group-readonly'}};
      };
      const qualification=endpoint(t.qualificationChannel,9541);
      const setupOptions=endpoint(t.setupChannel,9542);
      const textOptions=endpoint(t.textChannel,9543);
      const lookupKey=await signingKey(read,t);
      const phaseOneRegistration=createPhaseOneRegistration({binding:qualification.binding,Client,ca,
        verifierPassword:(await read('verifier-password')).trimEnd(),lookupKey,register});
      signal.throwIfAborted();
      listeners.push(await startOwnerQualificationIngressService({...qualification,phaseOne:true,phaseOneActivity:false,
        preparePrivateWorkspace:true,initial:{enabled:true,phaseOneRegistration,lookupKey,lookupSigningKey:lookupKey}}));
      signal.throwIfAborted();
      listeners.push(await setup.start(setupOptions));
      signal.throwIfAborted();
      listeners.push(await text.start(textOptions));
    }
    if(!signal.aborted)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  }finally{await drain(listeners);}
}

if(import.meta.main){
  const controller=new AbortController();
  const stop=()=>controller.abort();
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  const timeout=setTimeout(stop,v5Target().expiresAt-Date.now());
  try{await serve(process.argv[2],process.env.CREDENTIALS_DIRECTORY,controller.signal);}
  catch(error){
    if(process.argv[2]==='api'||!controller.signal.aborted||error.name!=='AbortError'){
      console.error('V5 service closed or unavailable');
      process.exitCode=1;
    }
  }finally{clearTimeout(timeout);}
}
