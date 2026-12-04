import {TARGET,type UsersEnv} from '../config.ts';
import {ownerQualificationOrigin,ownerQualificationPaths} from './owner-qualification-contract.mjs';

function qualificationBinding(env:UsersEnv){
  const binding=env.USERS_OWNER_QUALIFICATION_HANDOFF;
  if(env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&
    env.USERS_SUPABASE_URL==='https://'+TARGET+'.supabase.co'&&
    env.USERS_OWNER_QUALIFICATION_HANDOFF_MODE==='owner-r3-v1'&&typeof binding?.fetch==='function')return binding;
}

export const ownerQualificationHandoffEnabled=(env:UsersEnv)=>!!qualificationBinding(env);

export const ownerQualificationActivityEnabled=(env:UsersEnv)=>
  env.USERS_OWNER_QUALIFICATION_ACTIVITY_MODE==='owner-r3-v1'&&ownerQualificationHandoffEnabled(env);

export async function handoffOwnerQualification(env:UsersEnv,event:keyof typeof ownerQualificationPaths,
  accessToken:unknown,requestSignal?:AbortSignal){
  const binding=qualificationBinding(env);
  if(!binding||(event==='activity'&&!ownerQualificationActivityEnabled(env))||requestSignal?.aborted||
    typeof accessToken!=='string'||accessToken.length>16384||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken))return false;

  const controller=new AbortController();
  const signal=requestSignal?AbortSignal.any([controller.signal,requestSignal]):controller.signal;
  let onAbort!:()=>void;
  const aborted=new Promise<false>(resolve=>{
    onAbort=()=>resolve(false);
    signal.addEventListener('abort',onAbort,{once:true});
  });
  const timer=setTimeout(()=>controller.abort(),4500);
  try{
    const pending=binding.fetch(ownerQualificationOrigin+ownerQualificationPaths[event],{method:'POST',redirect:'manual',signal,
      headers:{Authorization:'Bearer '+accessToken,'Cache-Control':'no-store'}})
      .then(async response=>{
        await response.body?.cancel();
        return !signal.aborted&&response.status===204;
      }).catch(()=>false);
    return await Promise.race([pending,aborted]);
  }catch{return false;}
  finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',onAbort);
  }
}
