import type {UsersEnv} from '../config';
import {ordinaryPair,pilotSelected} from '../site/private-owner';
export function imageService(env:UsersEnv){
  const service=(env as UsersEnv&{ECV_IMAGE_POLICY?:Fetcher}).ECV_IMAGE_POLICY;
  return !pilotSelected(env)&&ordinaryPair(env)&&typeof service?.fetch==='function'?service:undefined;
}
export async function mediaEvent(env:UsersEnv,op:'reference'|'restore'|'prepare'|'commit',body:Record<string,unknown>){
  const service=imageService(env);
  if(!service)return;
  const reply=await service.fetch('https://media.internal/'+op,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(reply.status!==200)throw Error('IMAGE_POLICY_UNAVAILABLE');
  await reply.arrayBuffer();
}
