import {nativeService} from './native-binding.mjs';
import type {UsersEnv} from '../config';
import {ordinaryPair,pilotSelected} from '../site/private-owner';
// A private file pilot never implies permission to publish. The separate
// binding is restricted to one pre-approved site, even with several file users.
type MediaEnv=UsersEnv & {ECV_MEDIA_PILOT_SITE?:string};
export function configuredMedia(env:MediaEnv){
  if(!ordinaryPair(env))return false;
  const attached=typeof (env as MediaEnv&{ECV_IMAGE_POLICY?:Fetcher}).ECV_IMAGE_POLICY?.fetch==='function';
  if(!attached&&!nativeService(env))return false;
  if(!pilotSelected(env))return !Object.hasOwn(env,'ECV_MEDIA_PILOT_SITE');
  return typeof env.ECV_MEDIA_PILOT_SITE==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(env.ECV_MEDIA_PILOT_SITE);
}
export function imageService(env:MediaEnv,site?:string):Fetcher|undefined{
  if(!configuredMedia(env))return;
  const service=(env as UsersEnv&{ECV_IMAGE_POLICY?:Fetcher}).ECV_IMAGE_POLICY;
  if(pilotSelected(env)&&site!==env.ECV_MEDIA_PILOT_SITE)return;
  return service??nativeService(env);
}
export async function mediaEvent(env:UsersEnv,op:'reference'|'restore'|'prepare'|'commit',body:Record<string,unknown>){
  const service=imageService(env,typeof body.site==='string'?body.site:undefined);
  if(!service)return;
  const reply=await service.fetch('https://media.internal/'+op,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(reply.status!==200)throw Error('IMAGE_POLICY_UNAVAILABLE');
  await reply.arrayBuffer();
}
