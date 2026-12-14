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

// Independent short timer readback, never a request parameter. It can only
// shorten a pinned VPC target. Reserve 35s before operator stop at T-55s.
const STOP_LEAD_MS=90_000;
export function ingressCutoff(target:{createdAt:number;expiresAt:number},window:unknown){
  if(typeof window!=='string'||!/^\d{13}:\d{13}$/.test(window))throw Error('V5_VPC_WINDOW');
  const [start,end]=window.split(':').map(Number);
  const now=Date.now(),close=end-STOP_LEAD_MS;
  if(start<target.createdAt||start>now||end>target.expiresAt||end-start>885_000||now>=close)
    throw Error('V5_VPC_WINDOW');
  return close;
}

// Only server-constructed POSTs from the three existing application adapters.
export function businessService(target:Draft & {expiresAt:number},service:Service,binding:Fetcher,close:number) {
  const origin=target.channels.find(c=>c.service===service)!.origin;
  const paths=service==='qualification'?[ownerQualificationPaths.login]:
    (service==='setup'?[target.setup]:target.text).map(p=>'/rpc/'+p.routine);
  return Object.freeze({async fetch(url:string,init:RequestInit){
    if(!Number.isSafeInteger(close)||Date.now()>=Math.min(close,target.expiresAt)||init.method!=='POST'||init.redirect!=='manual'||
        !paths.some(path=>origin+path===url))throw Error('V5_VPC_REQUEST');
    const deadline=Math.min(target.expiresAt,close+STOP_LEAD_MS);
    const res=await binding.fetch(url,init);
    if(res.redirected||(res.status>=300&&res.status<400)||Date.now()>=deadline){
      await res.body?.cancel();
      throw Error('V5_VPC_RESPONSE');
    }
    if(!res.body)return res;
    // fetch resolves at headers. Keep the RPC reader's size/timeout limits
    // and reject even a late EOF, before it can confirm a complete reply.
    const reader=res.body.getReader();
    const body=new ReadableStream<Uint8Array>({
      async pull(controller){
        const part=await reader.read();
        if(Date.now()>=deadline){
          const error=Error('V5_VPC_RESPONSE');
          controller.error(error);
          await reader.cancel(error);
          return;
        }
        if(part.done)controller.close();
        else controller.enqueue(part.value);
      },
      cancel(reason){return reader.cancel(reason);},
    },{highWaterMark:0});
    return new Response(body,{status:res.status,statusText:res.statusText,headers:res.headers});
  }});
}
