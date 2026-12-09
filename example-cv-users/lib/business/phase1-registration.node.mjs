import { checkServerIdentity } from 'node:tls';
import { businessBinding } from './binding.mjs';
import { deny, validateProof } from './protocol.mjs';
import { verifySecurityEnvelope } from './r3-verifier.mjs';

const verifierRole = 'goal_c_r3_probe_verifier';
const registrarRole = 'goal_c_r3_probe_registrar';
const operations = {
  [verifierRole]: ['SELECT goal_c_r3_private.authorize_verified_proof($1::jsonb) AS confirmed','goal-c-phase1-verifier'],
  [registrarRole]: ['SELECT goal_c_r3_private.register($1::jsonb) AS confirmed','goal-c-phase1-registrar'],
};

export function phaseOneNativeOperation({project, Client, ca, password}, role) {
  if (!/^[a-z]{20}$/.test(project??'') || typeof Client!=='function' || ![ca,password].every(v=>typeof v==='string'&&v.length) ||
      ![verifierRole,registrarRole].includes(role)) deny('NOT_CONFIGURED',503);
  const host = 'db.'+project+'.supabase.co';
  const [statement,application_name] = operations[role];
  return async function runNative(proof, assertLive, signal) {
    signal.throwIfAborted();
    assertLive();
    let verifiedPeer=false;
    const client=new Client({host,database:'postgres',port:5432,user:role,password,
      ssl:{ca,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2',
        checkServerIdentity(name,certificate){
          const error=checkServerIdentity(host,certificate);
          verifiedPeer=name===host&&!error;
          return verifiedPeer?undefined:error??new Error('PHASE1_DATABASE_PEER');
        }},
      connectionTimeoutMillis:1500,query_timeout:1700,statement_timeout:1500,application_name});
    try {
      await client.connect();
      signal.throwIfAborted();
      if(!verifiedPeer)deny('NOT_CONFIGURED',503);
      assertLive();
      const result=await client.query(statement,[JSON.stringify(proof)]);
      if(result.command!=='SELECT'||result.rowCount!==1||result.rows[0]?.confirmed!==true)deny('REGISTRATION_UNKNOWN',503);
    } finally {
      await client.end();
    }
  };
}

export function createPhaseOneRegistrar({project,Client,ca,password,clock=()=>Math.floor(Date.now()/1000)}) {
  const run=phaseOneNativeOperation({project,Client,ca,password},registrarRole);
  return async function register(input,signal){
    const proof=Object.freeze(validateProof(input,project));
    const live=()=>{if(proof.action!=='issue'||proof.issued_at>clock()||clock()>=proof.expires_at)deny();};
    await run(proof,live,signal);
  };
}

export function createPhaseOneRegistration({binding,Client,ca,verifierPassword,lookupKey,register,clock}={}) {
  const scope=businessBinding(binding);
  if(!scope||scope.testOnly||scope.registrarHost!=='db.'+scope.project+'.supabase.co'||
     typeof lookupKey!=='function'||typeof register!=='function')deny('NOT_CONFIGURED',503);
  const authorize=phaseOneNativeOperation({project:scope.project,Client,ca,password:verifierPassword},verifierRole);
  return async function authorizeAndRegister(envelope,{identity,handle,assertProofLive},signal){
    signal.throwIfAborted();
    assertProofLive();
    const proof=await verifySecurityEnvelope('issue',handle,envelope,{binding,enabled:true,identity,lookupKey,clock});
    await authorize(proof,assertProofLive,signal);
    assertProofLive();
    await register(proof,signal);
  };
}
