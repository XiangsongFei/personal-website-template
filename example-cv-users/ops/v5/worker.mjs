import {businessBindings} from './business-vpc.mjs';
// Only for a reviewed build with its own existing RecoveryState namespace.
// Return a no-route version configuration, never deploy or change traffic.
import {v5Target} from '../../lib/v5-target.ts';
export function workerVersion(observation){
  const t=v5Target();
  if(observation?.account!==t.accountId||observation.worker!==t.worker||
    observation.recoveryNamespace!==t.recoveryNamespace)throw Error('V5_WORKER_READBACK');
  // Only describe the existing users-v1 namespace after its exact readback.
  // No migration or switch to the irreversible exports lifecycle is performed here.
  const transport=t.vpc?{vpc_services:businessBindings(observation),
    migrations:[{tag:'users-v1',new_sqlite_classes:['RecoveryState']}]}:
    {mtls_certificates:directCertificates(t,observation)};
  return {...transport,...workerConfig(t,observation.host)};
}
function directCertificates(t,observation){
  const ids=new Set();
  return t.channels.map(({binding,service,origin,certificateSha256})=>{
    const cert=observation.certificates?.[service];
    // Workers cannot present mTLS client certificates to proxied origins.
    const records=observation.serviceDns?.[service];
    if(!Array.isArray(records)||!records.length||Array.from(records).some(record=>
      record?.name!==new URL(origin).hostname||record.proxied!==false||!['A','AAAA'].includes(record.type)))
      throw Error('V5_DIRECT_DNS_REQUIRED');
    if(cert?.origin!==origin||cert.sha256!==certificateSha256||
       !Number.isSafeInteger(cert.expiresAt)||cert.expiresAt<=t.expiresAt||
       typeof cert.id!=='string'||!/^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(cert.id)||
       ids.has(cert.id.replaceAll('-','')))throw Error('V5_MTLS_READBACK');
    ids.add(cert.id.replaceAll('-',''));
    return {binding,certificate_id:cert.id};
  });
}
function workerConfig(t,host){
  return {name:t.worker,account_id:t.accountId,main:'index.js',no_bundle:true,
    compatibility_date:'2026-08-15',compatibility_flags:['nodejs_compat','enable_request_signal'],
    find_additional_modules:true,rules:[{type:'ESModule',globs:['**/*.js'],fallthrough:true}],
    workers_dev:false,preview_urls:false,routes:[],observability:{enabled:false},
    assets:{directory:'../client',binding:'ASSETS',run_worker_first:true},
    durable_objects:{bindings:[{name:'USERS_RECOVERY_STATE',class_name:'RecoveryState'}]},
    vars:{...(t.vpc?{USERS_V5_BUSINESS_WINDOW:host.businessWindow}:{}),
      USERS_MODE:'hosted-staging-v5',USERS_APP_ORIGIN:t.appOrigin,
      USERS_SUPABASE_URL:t.authOrigin,USERS_PROJECT_REF:t.project,USERS_PUBLISHABLE_KEY:t.publishableKey}};
}
