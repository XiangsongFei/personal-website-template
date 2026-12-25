import {managedPublishing} from '../site/managed-publishing';
import {configuration,type UsersEnv} from '../config';
import {j6PublicRelease} from './j6-public-release';
import {ownerReleaseHost,ownerReleaseProjectionEnabled} from './owner-site-release-contract';
import {readPublicationPublicText} from './public-text';

const host=/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/;
const rpc='https://users.public-projection.example.invalid/rpc/s411_public_snapshot';
const headers={
  'Cache-Control':'no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
};

export async function publicPublication(request:Request,url:URL,env:UsersEnv):Promise<Response|undefined>{
  if(env.USERS_MODE==='s5-private'||env.USERS_MODE==='isolated'&&env.USERS_S5_MANAGED_MODE!==undefined){
    if(!host.test(url.hostname))return;
    if(!managedPublishing(env))return new Response(null,{status:503,headers});
    try{return await j6PublicRelease(request,url,env);}
    catch{return new Response(null,{status:503,headers});}
  }
  if(ownerReleaseProjectionEnabled(env)&&ownerReleaseHost.test(url.hostname)){
    try{configuration(env);return await j6PublicRelease(request,url,env);}
    catch{return new Response(null,{status:503,headers});}
  }
  if(env.USERS_MODE!=='isolated'||!host.test(url.hostname))return;
  if(env.USERS_PUBLICATION_PUBLIC_MODE==='j6-candidate'){
    try{configuration(env);return await j6PublicRelease(request,url,env);}
    catch{return new Response(null,{status:503,headers});}
  }
  if(env.USERS_PUBLICATION_PUBLIC_MODE!=='candidate'||typeof env.USERS_PUBLICATION_PUBLIC_RPC?.fetch!=='function')return;
  if(url.origin!=='https://'+url.hostname||url.pathname!=='/'||url.search||request.method!=='GET')
    return new Response(null,{status:404,headers});
  try{
    configuration(env);
    // The private binding has a single read RPC. The request host is used as
    // data, and incoming cookies, credentials and conditional headers stay local.
    const result=await env.USERS_PUBLICATION_PUBLIC_RPC.fetch(rpc,{
      method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({hostname:url.hostname}),signal:AbortSignal.timeout(10_000),
    });
    if(result.status!==200){
      await result.body?.cancel();
      return new Response(null,{status:[401,403,404].includes(result.status)?404:503,headers});
    }
    const reader=result.body?.getReader();
    if(!reader)throw Error('missing publication body');
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0,raw='';
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.length;
        if(size>192_000)throw Error('publication body too large');
        raw+=decoder.decode(value,{stream:true});
      }
    }finally{await reader.cancel().catch(()=>{});}
    const projection=readPublicationPublicText(JSON.parse(raw+decoder.decode()));
    if(!projection)throw Error('invalid publication body');
    return Response.json(projection,{headers});
  }catch{return new Response(null,{status:503,headers});}
}
