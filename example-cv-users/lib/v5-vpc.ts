// This is a separately compiled business target, never selected by a request or an env flag.
import {ownerQualificationPaths} from './business/owner-qualification-contract.mjs';
import type {composeClosedStaging} from './hosted-staging-offline.ts';

type Draft = ReturnType<typeof composeClosedStaging>;
type Service = Draft['channels'][number]['service'];
type Route = {serviceId:string;clientId:string;caId:string;caSha256:string;serverSha256:string};
export type BusinessVpc = {
  tunnelId:string; accessIssuer:string; aud:string; ownerHash:string;
  routes:Record<Service,Route>;
};
const hash=/^[0-9a-f]{64}$/;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export function bindVpc(draft:Draft, pins:BusinessVpc) {
  const seen=new Set<string>();
  function pin(value:string,pattern:RegExp) {
    if(typeof value!=='string'||!pattern.test(value)||seen.has(value)) throw Error('V5_VPC_PIN');
    seen.add(value);
  }
  pin(pins.tunnelId,uuid);
  if(typeof pins.accessIssuer!=='string'||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(pins.accessIssuer))
    throw Error('V5_VPC_ISSUER');
  pin(pins.aud,hash);
  pin(pins.ownerHash,hash);
  if(draft.appOrigin!=='https://app.v5.staging.example-cv.com'||Object.keys(pins.routes).length!==3)
    throw Error('V5_VPC_SCOPE');
  const routes={...pins.routes};
  for(const {service,origin,certificateSha256} of draft.channels){
    if(origin!=='https://'+service+'.v5.staging.example-cv.com')throw Error('V5_VPC_ORIGIN');
    const r=routes[service];
    for(const id of [r.serviceId,r.caId,r.clientId])pin(id,uuid);
    for(const fp of [r.caSha256,r.serverSha256,certificateSha256])pin(fp,hash);
    routes[service]=Object.freeze({...r});
  }
  return Object.freeze({...pins,routes:Object.freeze(routes)});
}

// Only server-constructed POSTs from the three existing application adapters.
export function businessService(target:Draft & {expiresAt:number},service:Service,binding:Fetcher) {
  const origin=target.channels.find(c=>c.service===service)!.origin;
  const paths=service==='qualification'?[ownerQualificationPaths.login]:
    (service==='setup'?[target.setup]:target.text).map(p=>'/rpc/'+p.routine);
  return Object.freeze({async fetch(url:string,init:RequestInit){
    if(Date.now()>=target.expiresAt||init.method!=='POST'||init.redirect!=='manual'||
        !paths.some(path=>origin+path===url))throw Error('V5_VPC_REQUEST');
    const res=await binding.fetch(url,init);
    if(res.redirected||(res.status>=300&&res.status<400)||Date.now()>=target.expiresAt){
      await res.body?.cancel();
      throw Error('V5_VPC_RESPONSE');
    }
    return res;
  }});
}
