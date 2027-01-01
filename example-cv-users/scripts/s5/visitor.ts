// This public Worker accepts only a visibility selector and a read-only
// service binding. Never proxy an incoming Request to that service.
import {displayFiles,imageRequest,mediaHost,serveImage} from './media';
import {publicImageScope,textVisitorResponse} from '../../lib/publication/j6-public-release';
import {normalizeSlug} from '../../lib/publication/workspace-site';

type Visitor={SITE_MEDIA?:Fetcher;SITE_MEDIA_ORIGIN?:string;SITE_MEDIA_ORIGINS?:string;SITE_READER?:Fetcher; SITE_VISIBILITY?:string};
type Route={label:string;origin:string;language:'zh'|'en'};
const sharedHost='sites.example-cv.com';
const maxBytes=2_000_000;
const robots='noindex, nofollow, noarchive';
const closed=(status=404)=>new Response(null,{status,headers:{
  'cache-control':'no-store','cdn-cache-control':'no-store','cloudflare-cdn-cache-control':'no-store',
  'x-robots-tag':robots,'referrer-policy':'no-referrer','x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; frame-ancestors 'none'",
  ...(status===429?{'retry-after':'60'}:{}),
}});

function routeFor(request:Request,legacy:boolean):Route|undefined{
  if(request.method!=='GET'&&request.method!=='HEAD')return;
  const url=new URL(request.url);
  const host=request.headers.get('host');
  if(url.protocol!=='https:'||url.port||url.username||url.password||
     url.href!==url.origin+url.pathname||host&&host.toLowerCase()!==url.host)return;
  const shared=url.hostname===sharedHost;
  if(legacy&&shared)return;
  const label=shared?url.pathname.split('/')[1]:url.hostname.split('.')[0];
  if(!label||normalizeSlug(label)!==label)return;
  const origin=shared?'https://'+sharedHost+'/'+label:'https://'+label+'.'+sharedHost;
  if(url.href===origin+'/en')return {label,origin,language:'en'};
  if(url.href===origin+'/zh'||url.href===origin+(shared?'':'/'))return {label,origin,language:'zh'};
}

// Best-effort per-isolate burst protection, not a global quota. Retain only
// a short-lived salted identifier. No cookies, credentials or IPs are logged.
declare const __S5_VISITOR_RPM__:number;
const perMinute=typeof __S5_VISITOR_RPM__==='number'?__S5_VISITOR_RPM__:120;
const buckets=new Map<string,{until:number;count:number}>();
let salt:string|undefined;
async function admit(request:Request){
  const ip=request.headers.get('cf-connecting-ip');
  const now=Date.now();
  for(const [id,entry] of buckets){
    if(entry.until>now)break;
    buckets.delete(id);
  }
  let key='unknown';
  if(ip){
    salt??=crypto.randomUUID();
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(salt+':'+ip));
    key=String.fromCharCode(...new Uint8Array(digest,0,16));
  }
  const previous=buckets.get(key);
  if(previous&&previous.until>now)return ++previous.count<=perMinute;
  if(buckets.size>=4096)buckets.delete(buckets.keys().next().value!);
  buckets.set(key,{until:now+60_000,count:1});
  return true;
}

async function current(reader:Fetcher,route:Route,legacy:boolean,signal:AbortSignal){
  const {label,origin}=route;
  const result=await reader.fetch('https://reader.internal/current',{method:'POST',redirect:'manual',signal,
    headers:{'content-type':'application/json'},body:JSON.stringify(legacy?{label}:{label,origin})});
  if(result.status!==200||result.redirected){
    await result.body?.cancel();
    if(legacy||(!result.redirected&&result.status===404))return null;
    throw Error('Projection unavailable');
  }
  const length=result.headers.get('content-length');
  if(!result.body||result.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||
    length!==null&&(!/^\d+$/.test(length)||Number(length)>maxBytes)){
    await result.body?.cancel();
    throw Error('Invalid projection response');
  }
  const stream=result.body.getReader();
  let size=0,buffer=new Uint8Array(0);
  try{
    for(;;){
      signal.throwIfAborted();
      const {value,done}=await stream.read();
      if(done)break;
      const end=size+value.length;
      if(end>maxBytes)throw Error('Projection too large');
      if(end>buffer.length){
        const grown=new Uint8Array(Math.min(maxBytes,Math.max(end,buffer.length*2)));
        grown.set(buffer);
        buffer=grown;
      }
      buffer.set(value,size);
      size=end;
    }
  }finally{await stream.cancel();}
  return buffer.subarray(0,size);
}

export default {
  async fetch(request:Request,env:Visitor){
    const legacy=env.SITE_VISIBILITY==='confirmed-snapshots-v1';
    if(Object.keys(env).some(name=>name!=='SITE_READER'&&name!=='SITE_VISIBILITY'&&(legacy||!['SITE_MEDIA','SITE_MEDIA_ORIGIN','SITE_MEDIA_ORIGINS'].includes(name)))||
       !legacy&&env.SITE_VISIBILITY!=='self-publish-v1'||typeof env.SITE_READER?.fetch!=='function')return closed();
    const image=legacy?undefined:imageRequest(request,env);
    const route=image?routeFor(new Request(image.origin+(new URL(image.origin).pathname==='/'?'/':''),{
      headers:request.headers.has('host')?{host:request.headers.get('host')!}:{}
    }),false):routeFor(request,legacy);
    if(image&&image.origin!==route?.origin)return closed();
    if(!route)return closed();
    try{
      if(!legacy&&!await admit(request))return closed(429);
      // Also cap the wait if an upstream binding ignores its abort signal.
      const signal=AbortSignal.timeout(6000);
      const body=await Promise.race([current(env.SITE_READER,route,legacy,signal),
        new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))]);
      if(!body&&!legacy)return closed();
      const media=!legacy&&mediaHost(env,route.origin);
      if(image){
        if(!media||!body)return closed();
        const scope=publicImageScope(body,route.origin);
        return await serveImage(request,media,scope,image.path,async()=>{
          const next=await current(env.SITE_READER!,route,false,signal);
          return next?publicImageScope(next,route.origin):null;
        },signal);
      }
      let files:Awaited<ReturnType<typeof displayFiles>>=[];
      if(media&&body&&request.method==='GET'){
        try{
          files=await displayFiles(media,publicImageScope(body,route.origin),AbortSignal.timeout(1500));
        }catch(error){console.warn('Image index unavailable',error instanceof Error?error.name:'error');}
      }
      const response=textVisitorResponse(request,route.origin,route.language,body,legacy,files);
      response.headers.set('x-robots-tag',robots);
      return response;
    }catch{return closed(503);}
  },
};
