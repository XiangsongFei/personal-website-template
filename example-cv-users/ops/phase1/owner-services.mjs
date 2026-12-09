import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { TARGET } from '../../lib/config.ts';
import { createBusinessBinding } from '../../lib/business/binding.mjs';
import { deny, exact } from '../../lib/business/protocol.mjs';
import { createOwnerRpc } from '../../lib/business/owner-rpc.node.mjs';
import { startOwnerQualificationIngressService } from '../../lib/business/owner-qualification-ingress.node.mjs';
import { createPhaseOneRegistration } from '../../lib/business/phase1-registration.node.mjs';
import { ownerQualificationOrigin } from '../../lib/business/owner-qualification-contract.mjs';
import { ownerSetupOrigin, ownerWorkspaceSetupRoutine, readOwnerSetupCall, readOwnerSetupReply } from '../../lib/site/owner-setup-contract.ts';
import { ownerDraftTextOrigin, ownerTextPolicies } from '../../lib/site/owner-text-contract.ts';
import { supportsPhaseOnePostgres } from '../../scripts/s36-hosted/goal-c-text-postgrest.mjs';
import { registrarSocket } from './registrar.mjs';
import { clientFingerprint, readCredential, readReceiverCredentials } from '../sgp1/receiver-credentials.mjs';
import { signingKeys } from '../sgp1/owner-qualification.mjs';

const require = createRequire(new URL('../../scripts/s36-hosted/package.json', import.meta.url));
const issuer = 'https://' + TARGET + '.supabase.co/auth/v1';
const registrarHost = 'db.' + TARGET + '.supabase.co';
const workspaceStatus = value => {
  const input = readOwnerSetupCall(value);
  if (input.action !== 'status') deny('BUSINESS_DENIED',403);
  return input;
};

function submitRegistration(proof,signal){
  return new Promise((resolve,reject)=>{
    const body=JSON.stringify(proof);
    const req=request({socketPath:registrarSocket,path:'/register',method:'POST',agent:false,
      signal:AbortSignal.any([signal,AbortSignal.timeout(3000)]),
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},response=>{
      response.resume();
      response.once('error',reject);
      response.once('end',()=>response.complete&&response.statusCode===204?resolve():reject(Error('REGISTRATION_UNKNOWN')));
    });
    req.once('error',reject);
    req.end(body);
  });
}

export async function openPhaseOneServices(directory, signal) {
  if (!isAbsolute(directory ?? '')) throw new Error('PHASE1_NOT_CONFIGURED');
  const {activityEnabled=false,...settingsFields}=JSON.parse(await readCredential(directory,'settings'));
  const settings = exact(settingsFields,
    ['enabled','projectRef','serverVersionNum','caSha256','postgrestUid','postgrestGid','qualificationPeer','setupPeer','textPeer']);
  const dbVersion=(await readCredential(directory,'db-version')).trim();
  if (typeof activityEnabled!=='boolean' || settings.enabled !== true || settings.projectRef !== TARGET || !supportsPhaseOnePostgres(settings.serverVersionNum) ||
      dbVersion!==String(settings.serverVersionNum) ||
      ![settings.qualificationPeer,settings.setupPeer,settings.textPeer].every(clientFingerprint))
    throw new Error('PHASE1_NOT_CONFIGURED');

  const [qualification, setup, text, keys, ca, verifierPassword] = await Promise.all([
    ...[[ownerQualificationOrigin,'qualification'],[ownerSetupOrigin,'setup'],[ownerDraftTextOrigin,'text']].map(
      ([origin,name]) => readReceiverCredentials(directory,new URL(origin).hostname,name+'-')),
    signingKeys(directory),
    ...['db-ca','verifier-password'].map(name=>readCredential(directory,name)),
  ]);
  if (!verifierPassword.trimEnd() || createHash('sha256').update(ca).digest('hex')!==settings.caSha256)
    throw new Error('PHASE1_CREDENTIAL_SCOPE');
  const registrarStat=await lstat(registrarSocket);
  if(!registrarStat.isSocket()||registrarStat.uid!==process.geteuid()||(registrarStat.mode&0o7777)!==0o600)
    throw new Error('PHASE1_REGISTRAR_SOCKET');
  const socketPath='/run/ecv-phase1-api/rpc/postgrest.sock';
  const readinessPath='/run/ecv-phase1-api/ready';
  for(let attempt=0;attempt<150;attempt++){
    signal.throwIfAborted();
    try {
      const ready=await lstat(readinessPath);
      if(!ready.isFile()||ready.uid!==settings.postgrestUid||ready.gid!==settings.postgrestGid||(ready.mode&0o7777)!==0o640||
          await readFile(readinessPath,'utf8')!==dbVersion+'\n')
        throw new Error('PHASE1_POSTGREST_NOT_READY');
      break;
    }catch(error){
      if(error.code!=='ENOENT'||attempt===149)throw error;
      await wait(100,undefined,{signal});
    }
  }
  const binding = privateOrigin => createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin,registrarHost,socketPath});
  const lookupKey = id => keys.get(id);
  const qualificationBinding = binding(ownerQualificationOrigin);
  const phaseOneRegistration = createPhaseOneRegistration({binding:qualificationBinding,Client:require('pg').Client,
    ca,verifierPassword:verifierPassword.trimEnd(),lookupKey,register:submitRegistration});
  const qualificationOptions = {enabled:true,phaseOne:true,phaseOneActivity:activityEnabled,preparePrivateWorkspace:true,binding:qualificationBinding,
    initial:{enabled:true,phaseOneRegistration,lookupSigningKey:lookupKey,lookupKey}};
  const ownerSetup = createOwnerRpc({origin:ownerSetupOrigin,profile:'goal_c_r3_api',routine:ownerWorkspaceSetupRoutine,
    readCall:workspaceStatus,readReply:(reply,call)=>readOwnerSetupReply(reply,call,true)});
  const ownerText = createOwnerRpc({origin:ownerDraftTextOrigin,profile:'goal_c_r3_api',routines:ownerTextPolicies});
  const peerPolicy={uid:settings.postgrestUid,gid:settings.postgrestGid,access:'phase1-group-readonly'};
  const endpoint=(listenPort,trustedFingerprint,credentials)=>({
    listenHost:'127.0.0.1',listenPort,trustedFingerprint,peerPolicy,...credentials,
  });

  const listeners=[];
  let closing;
  const close=()=>closing??=(async()=>{
    await Promise.all(listeners.map(server=>new Promise(resolve=>{
      const timer=setTimeout(()=>server.closeAllConnections(),10000);
      timer.unref();
      server.close(()=>{clearTimeout(timer);resolve();});
    })));
  })();
  try {
    listeners.push(await startOwnerQualificationIngressService({...qualificationOptions,...endpoint(9441,settings.qualificationPeer,qualification)}));
    signal.throwIfAborted();
    listeners.push(await ownerSetup.start({enabled:true,binding:binding(ownerSetupOrigin),...endpoint(9442,settings.setupPeer,setup)}));
    signal.throwIfAborted();
    listeners.push(await ownerText.start({enabled:true,binding:binding(ownerDraftTextOrigin),...endpoint(9443,settings.textPeer,text)}));
    signal.throwIfAborted();
    return { close };
  } catch(error) {
    await close();
    throw error;
  }
}

if (import.meta.main) {
  const controller=new AbortController();
  const stop=()=>controller.abort();
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
  let runtime;
  try {
    runtime=await openPhaseOneServices(process.env.CREDENTIALS_DIRECTORY,controller.signal);
    await new Promise(resolve=>{
      if(controller.signal.aborted)resolve();
      else controller.signal.addEventListener('abort',resolve,{once:true});
    });
  } catch {
    if(!controller.signal.aborted){console.error('Example CV Phase 1 closed or unavailable');process.exitCode=1;}
  } finally {
    await runtime?.close();
  }
}
