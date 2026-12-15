// Nonsecret inputs only. No probe Worker IDs, test markers, credentials or fallback routes.
import {isDeepStrictEqual} from 'node:util';
import {ingressCutoff} from '../../lib/v5-vpc.ts';
import {v5Target} from '../../lib/v5-target.ts';

function match(actual,expected,label){
  if(!isDeepStrictEqual(actual,expected))throw Error('V5_VPC_'+label);
}
export function businessServices(){
  const t=v5Target();
  if(!t.vpc)throw Error('V5_VPC_NOT_APPROVED');
  return t.channels.map(({service},index)=>{
    const route=t.vpc.routes[service];
    return {type:'http',name:'ecv-v5-business-'+service,https_port:9541+index,
      host:{ipv4:'127.0.0.1',network:{tunnel_id:t.vpc.tunnelId}},
      tls_settings:{cert_verification_mode:'verify_full',client_certificate:route.clientId,
        certificate_authority:route.caId}};
  });
}
export function businessBindings(o){
  const t=v5Target(),v=t.vpc, expected=businessServices();
  match(Object.keys(o).sort(),['access','account','certificates','host','project','receivers','recovery','recoveryNamespace','services','tunnel','worker'],'FIELDS');
  match([o.account,o.worker,o.project,o.recoveryNamespace],[t.accountId,t.worker,t.project,t.recoveryNamespace],'TARGET');
  match(o.recovery,{namespace:t.recoveryNamespace,worker:t.worker,className:'RecoveryState',
    storage:'sqlite',migrationTag:'users-v1'},'RECOVERY');
  match(o.access,{worker:t.worker,origin:t.appOrigin,issuer:v.accessIssuer,aud:v.aud,ownerHash:v.ownerHash,
    defaultDeny:true,bypass:false,workersDev:false,preview:false},'ACCESS');
  match(o.tunnel,{id:v.tunnelId,name:'ecv-v5-business',account:t.accountId,status:'healthy',protocol:'quic',
    publicHostnames:[],networkRoutes:[],inboundServices:['http_status:404']},'TUNNEL');
  ingressCutoff(t,o.host.businessWindow);
  // The unit's short timer must agree with the sealed start/end receipt.
  const shortDeadline=Number(o.host.businessWindow.split(':')[1]);
  match(o.host,{businessWindow:o.host.businessWindow,shortDeadline,connector:'ecv-v5-business.service',receiver:'ecv-staging.service',receiverActive:true,
    deadline:t.expiresAt,cutoffArmed:true,probeActive:false,publicSocket:false,publicEdge:false,
    ingressApproved:false,port443Listening:false},'HOST');
  for(const group of [o.services,o.certificates,o.receivers])
    match(Object.keys(group).sort(),['qualification','setup','text'],'CHANNELS');
  return t.channels.map(({service,origin,certificateSha256},i)=>{
    const r=v.routes[service],{created_at,updated_at,http_port,...item}=o.services[service];
    if(http_port!==null&&http_port!==undefined)throw Error('V5_VPC_HTTP');
    item.host={...item.host};
    for(const name of ['hostname','ipv6','resolver_network'])if(item.host[name]===null)delete item.host[name];
    match(item,{...expected[i],service_id:r.serviceId},'SERVICE');
    const certs=o.certificates[service];
    match(Object.keys(certs).sort(),['ca','client','server'],'CERTS');
    for(const [kind,pin] of Object.entries({ca:{id:r.caId,sha256:r.caSha256},
      client:{id:r.clientId,sha256:certificateSha256},server:{sha256:r.serverSha256}})){
      const {validFrom,validUntil,...cert}=certs[kind];
      match(cert,pin,'CERT');
      if(!Number.isSafeInteger(validFrom)||!Number.isSafeInteger(validUntil)||
        validFrom>Date.now()||validUntil<=t.expiresAt)throw Error('V5_VPC_EXPIRY');
    }
    match(o.receivers[service],{host:new URL(origin).hostname,address:'127.0.0.1',port:9541+i,
      serverSha256:r.serverSha256,clientSha256:certificateSha256,requestCert:true,rejectUnauthorized:true},'RECEIVER');
    return {binding:'USERS_V5_'+service.toUpperCase()+'_VPC',service_id:r.serviceId};
  });
}
