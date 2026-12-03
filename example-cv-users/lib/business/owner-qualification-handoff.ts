import {TARGET,type UsersEnv} from '../config';

const origin='https://owner-qualification.internal.example-cv.com';
const paths={login:'/after-password-login',refresh:'/after-session-refresh'} as const;

export async function handoffOwnerQualification(env:UsersEnv,event:keyof typeof paths,accessToken:unknown){
  const binding=env.USERS_OWNER_QUALIFICATION_HANDOFF;
  if(env.USERS_MODE!=='production'||env.USERS_PROJECT_REF!==TARGET||
    env.USERS_SUPABASE_URL!=='https://'+TARGET+'.supabase.co'||
    env.USERS_OWNER_QUALIFICATION_HANDOFF_MODE!=='owner-r3-v1'||typeof binding?.fetch!=='function'||
    typeof accessToken!=='string'||accessToken.length>16384||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken))return;

  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const deadline=new Promise<void>(resolve=>{
    timer=setTimeout(()=>{controller.abort();resolve();},4500);
  });
  try{
    const pending=binding.fetch(origin+paths[event],{method:'POST',redirect:'manual',signal:controller.signal,
      headers:{Authorization:'Bearer '+accessToken,'Cache-Control':'no-store'}})
      .then(async response=>{await response.body?.cancel();}).catch(()=>{});
    await Promise.race([pending,deadline]);
  }catch{/* Account authentication succeeds independently of business qualification. */}
  finally{clearTimeout(timer);}
}
