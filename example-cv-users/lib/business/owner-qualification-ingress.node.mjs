import {v5Scope,v5Target} from '../v5-target.ts';
import {request as unixRequest} from 'node:http';
import {createServer} from 'node:https';
import {TLSSocket} from 'node:tls';
import {TARGET} from '../config.ts';
import {businessBinding} from './binding.mjs';
import {boundAccountContext,createIdentityAdapter,withCredential} from './identity.mjs';
import {ownerQualificationOrigin,ownerQualificationPaths} from './owner-qualification-contract.mjs';
import {ownerRpcPreflight} from './owner-ingress.node.mjs';
import {workerOriginHeaders} from './worker-origin-headers.node.mjs';
import {createOwnerInitialIssueDispatcher} from './owner-initial-issue.node.mjs';
import {createOwnerRenewalDispatcher} from './owner-renewal-dispatch.node.mjs';
import {BusinessError,deny,exact,sha256,uuid,validateProof} from './protocol.mjs';
import {STAGING_CANDIDATE,stagingCandidateScope} from '../staging-candidate.ts';

const productionIssuer='https://'+TARGET+'.supabase.co/auth/v1';
const events=new Map(Object.entries(ownerQualificationPaths).map(([kind,path])=>[path,kind]));
const allowedHeaders=new Set(['host','authorization','cache-control','content-length','connection',
  'accept','accept-encoding','user-agent',...workerOriginHeaders]);
const certificate=/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;
const freshnessSeconds=60;
const denied=Object.freeze({status:403});
const unavailable=Object.freeze({status:503});
const accepted=Object.freeze({status:204});
const validScope=scope=>scope?.project===TARGET&&scope.authIssuer===productionIssuer&&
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
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(iat)||iat<1||iat>now||(kind!=='activity'&&now-iat>freshnessSeconds)||
     !Number.isSafeInteger(exp)||exp<=now||exp<=iat||!Array.isArray(amr)||claims.client_id!==undefined)return;
  if(amr.some(entry=>['otp','recovery'].includes(entry?.method)))return;
  const starts=amr.filter(entry=>entry?.method==='password').map(entry=>entry.timestamp);
  if(!starts.length||!starts.every(value=>Number.isSafeInteger(value)&&value>0&&value<=iat))return;
  const login=Math.max(...starts);
  if(kind!=='login')return iat;
  if(now-login<=freshnessSeconds&&!amr.some(entry=>entry?.method==='token_refresh'))return login;
}

async function readQualificationResponse(response,profile){
  if(response.statusCode===403||(profile==='goal_c_r3_api'&&response.statusCode===401))deny();
  if(response.statusCode!==200||response.headers['content-type']?.split(';')[0]!=='application/json'){
    throw Error('QUALIFICATION_RPC_UNKNOWN');
  }
  let size=0;
  const chunks=[];
  for await(const chunk of response){
    size+=chunk.length;
    if(size>512)throw Error('QUALIFICATION_RPC_UNKNOWN');
    chunks.push(chunk);
  }
  if(!response.complete)throw Error('QUALIFICATION_RPC_UNKNOWN');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
  return JSON.parse(text);
}

function readQualificationRpc(scope,path,body,token,signal,openUnixRequest,profile){
  return new Promise((resolve,reject)=>{
    const req=openUnixRequest({socketPath:scope.socketPath,path,
      method:'POST',agent:false,signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',
        'Content-Length':String(Buffer.byteLength(body)),'Content-Profile':profile,'Accept-Profile':profile}},async response=>{
      try{resolve(await readQualificationResponse(response,profile));}
      catch(error){response.destroy();reject(error);}
    });
    req.once('error',reject);
    req.end(body);
  });
}

function verifiedEpoch(row,who){
  if(row.uid!==who.uid||row.sessionId!==who.session_id||typeof row.epoch!=='string'||
     !/^(?:0|[1-9][0-9]{0,15})$/.test(row.epoch)||!Number.isSafeInteger(Number(row.epoch))){
    throw Error('QUALIFICATION_ACTOR_MISMATCH');
  }
  return Number(row.epoch);
}

function qualificationContext(kind,row,who,clock){
  if(kind==='login'){
    exact(row,['state','uid','sessionId','epoch']);
    if(row.state!=='eligible')throw Error('QUALIFICATION_STATE');
    return {epoch:verifiedEpoch(row,who)};
  }
  if(row?.state==='current'){
    exact(row,['state']);
    return null;
  }
  if(row?.state==='password_required'){
    exact(row,['state']);
    deny();
  }
  exact(row,['state','uid','sessionId','grantId','epoch','keyId','expiresAt']);
  if(row.state!=='due'||!uuid(row.grantId)||typeof row.keyId!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(row.keyId)||
     !Number.isSafeInteger(row.expiresAt)||row.expiresAt<=clock()*1000)throw Error('QUALIFICATION_GRANT_MISMATCH');
  return {epoch:verifiedEpoch(row,who),grantId:row.grantId,keyId:row.keyId,expiresAt:row.expiresAt};
}

// The protected dispatcher owns durable deduplication by eventKey and R3 issuance.
// The original JWT is accessible only through the established opaque identity handle.
export function createOwnerQualificationIngress({
  enabled=false,binding,auth,trustedFingerprint,dispatch,initial:initialOptions,renewal:renewalOptions,
  preparePrivateWorkspace=false,phaseOne=false,phaseOneActivity=false,clock=()=>Math.floor(Date.now()/1000),openUnixRequest=unixRequest,
  stagingCandidate=false,
}={}){
  const scope=businessBinding(binding);
  const candidate=stagingCandidate===true;
  const v5=!candidate&&v5Scope(scope,'qualification');
  if(v5&&(!phaseOne||phaseOneActivity||dispatch!==undefined||openUnixRequest!==unixRequest||
    trustedFingerprint!==v5Target().qualificationChannel.trustedFingerprint))deny('NOT_CONFIGURED',503);
  const matchingScope=v5|| (candidate?stagingCandidateScope(scope,'qualification'):validScope(scope));
  if(enabled!==true||typeof phaseOne!=='boolean'||typeof preparePrivateWorkspace!=='boolean'||!matchingScope||!certificate.test(trustedFingerprint)||
    typeof auth?.getClaims!=='function'||typeof auth?.getUser!=='function'||
    (candidate&&(!phaseOne||phaseOneActivity||dispatch!==undefined||openUnixRequest===unixRequest))||
    (phaseOne && (!preparePrivateWorkspace||typeof initialOptions?.phaseOneRegistration!=='function'||renewalOptions!==undefined))||
    (!phaseOne&&typeof dispatch!=='function'&&(initialOptions===undefined||renewalOptions===undefined))||
    typeof clock!=='function'||typeof openUnixRequest!=='function')deny('NOT_CONFIGURED',503);
  const issuer=candidate?STAGING_CANDIDATE.issuer:v5?scope.authIssuer:productionIssuer;
  const getClaims=auth.getClaims.bind(auth);
  const getUser=auth.getUser.bind(auth);
  const loginAttestations=new WeakSet();
  const dispatchInitial=initialOptions===undefined?dispatch:createOwnerInitialIssueDispatcher({
    ...initialOptions,binding,clock,stagingCandidate:candidate,takeLoginAttestation:event=>loginAttestations.delete(event),
  });
  const dispatchRenewal=renewalOptions===undefined?dispatch:
    createOwnerRenewalDispatcher({...renewalOptions,binding,clock});

  const deadline=v5?v5Target().expiresAt:0;
  return async function handle(req,peerFingerprint,signal){
    if(v5&&Date.now()>=deadline)return denied;
    const kind=events.get(req.url);
    if(peerFingerprint!==trustedFingerprint)return denied;
    if(req.method!=='POST'||!kind)return {status:404};
    if(phaseOne&&kind!=='login'&&!(phaseOneActivity&&kind==='activity'))return denied;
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

      const query=(path,body,querySignal=signal)=>withCredential(handle,(bearer)=>
        readQualificationRpc(scope,path,body,bearer,querySignal,openUnixRequest,phaseOne?'goal_c_r3_api':'site_api'));
      if(phaseOne&&kind==='activity'){
        const row=exact(await query('/rpc/record_owner_activity','{}'),['state']);
        signal.throwIfAborted();
        if(row.state!=='active')throw Error('QUALIFICATION_ACTIVITY_UNKNOWN');
        return accepted;
      }
      const path=kind==='login'?'/rpc/prepare_owner_qualification':'/rpc/read_owner_renewal_context';
      const row=await query(path,'{}');
      signal.throwIfAborted();
      const context=qualificationContext(kind,row,who,clock);
      if(!context)return accepted;
      const renewal=kind!=='login';
      const dispatchKind=renewal?'refresh':'login';
      const reference=renewal?[context.grantId,context.expiresAt]:[timestamp];
      const eventKey=await sha256(new TextEncoder().encode(JSON.stringify(
        ['owner-qualification-v1',scope.project,dispatchKind,who.uid,who.session_id,...reference])));
      // Recheck the session after the private RPC and any freshness limit on its event.
      boundAccountContext(handle,identity,issuer);
      if(eventTimestamp(kind,claims,clock)!==timestamp)return denied;
      signal.throwIfAborted();
      let signingPlan;
      let consumed=false;
      async function reserveIntent(){
        signal.throwIfAborted();
        const reservationSignal=AbortSignal.any([signal,AbortSignal.timeout(3000)]);
        const action=renewal?'renew':'issue';
        const result=await query('/rpc/reserve_owner_qualification_intent',JSON.stringify({
          event_action:action,expected_event_key:eventKey,
        }),reservationSignal);
        boundAccountContext(handle,identity,issuer);
        reservationSignal.throwIfAborted();
        if(result?.state==='existing'){
          exact(result,['state','proofId']);
          if(!uuid(result.proofId))throw Error('QUALIFICATION_INTENT_UNKNOWN');
          return Object.freeze({state:'existing',proofId:result.proofId});
        }
        exact(result,['state','proofId','uid','sessionId','epoch','keyId','validFrom','expiresAt']);
        const reservedEpoch=verifiedEpoch(result,who);
        const now=clock();
        if(result.state!=='claimed'||!uuid(result.proofId)||reservedEpoch!==context.epoch||
          typeof result.keyId!=='string'||!/^[a-zA-Z0-9_-]{1,40}$/.test(result.keyId)||
          renewal&&result.keyId!==context.keyId||!Number.isSafeInteger(result.validFrom)||
          !Number.isSafeInteger(result.expiresAt)||result.validFrom<1||
          !Number.isSafeInteger(now)||result.validFrom>now||now>=result.expiresAt||
          result.expiresAt-result.validFrom>60||renewal&&result.expiresAt*1000>context.expiresAt){
          throw Error('QUALIFICATION_INTENT_UNKNOWN');
        }
        signingPlan=Object.freeze({project:scope.project,action,uid:who.uid,session_id:who.session_id,
          epoch:reservedEpoch,proof_id:result.proofId,key_id:result.keyId});
        return Object.freeze({state:'claimed',validFrom:result.validFrom,expiresAt:result.expiresAt,plan:signingPlan});
      }
      async function readReceipt(proofId){
        if(!uuid(proofId))throw Error('QUALIFICATION_PROOF_ID_INVALID');
        signal.throwIfAborted();
        const receiptSignal=AbortSignal.any([signal,AbortSignal.timeout(3000)]);
        const result=exact(await query('/rpc/read_owner_qualification_receipt',
          JSON.stringify({original_proof_id:proofId}),receiptSignal),['state']);
        if(!['unknown','registered','applied'].includes(result.state))throw Error('QUALIFICATION_RECEIPT_UNKNOWN');
        boundAccountContext(handle,identity,issuer);
        receiptSignal.throwIfAborted();
        return result.state;
      }
      function assertFreshLogin(){
        signal.throwIfAborted();
        boundAccountContext(handle,identity,issuer);
        if(renewal||eventTimestamp(kind,claims,clock)!==timestamp)deny();
      }
      async function applyProof(proof){
        signal.throwIfAborted();
        boundAccountContext(handle,identity,issuer);
        const immutable=Object.freeze(validateProof({...proof},scope.project));
        if(!renewal)assertFreshLogin();
        if(!signingPlan||consumed||Object.keys(signingPlan).some(name=>immutable[name]!==signingPlan[name]))deny();
        consumed=true;
        return query('/rpc/apply_business_grant',JSON.stringify({envelope:{proof:immutable}}));
      }
      const operation=renewal?{applyRenewalProof:applyProof}:{applyInitialProof:applyProof,assertFreshLogin};
      const event=Object.freeze({kind:dispatchKind,eventKey,handle,identity,reserveIntent,readReceipt,...context,...operation});
      if(!renewal&&initialOptions!==undefined)loginAttestations.add(event);
      await (renewal?dispatchRenewal:dispatchInitial)(event,signal);
      signal.throwIfAborted();
      if(!renewal&&preparePrivateWorkspace){
        assertFreshLogin();
        const workspace=exact(await query('/rpc/prepare_owner_workspace','{}'),['siteId']);
        if(!uuid(workspace.siteId))throw Error('PRIVATE_WORKSPACE_UNCONFIRMED');
        signal.throwIfAborted();
      }
      return accepted;
    }catch(error){
      return error instanceof BusinessError&&(error.status===401||error.status===403)?denied:unavailable;
    }
  };
}

export function createOwnerQualificationIngressServer(options={}){
  if(options.stagingCandidate===true)deny('NOT_CONFIGURED',503);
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
  if(options.stagingCandidate===true)deny('NOT_CONFIGURED',503);
  const config=await ownerRpcPreflight(options);
  const server=createOwnerQualificationIngressServer({...options,...config});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(config.listenPort,config.listenHost,()=>{server.off('error',reject);resolve();});
  });
  return server;
}
