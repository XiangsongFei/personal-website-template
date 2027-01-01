import {galleryOrigin} from '../../lib/assets/gallery-pilots.mjs';
import {publicImageScope} from '../../lib/publication/j6-public-release';
import type {J6PublicPageFile} from '../../lib/publication/j6-public-page';
type Scope=ReturnType<typeof publicImageScope>;
type Host={SITE_MEDIA?:Fetcher;SITE_MEDIA_ORIGIN?:string;SITE_MEDIA_ORIGINS?:string};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const asset=/^([a-f0-9-]{36})\.(thumb|detail)\.(?:png|webp)$/;
const headers={'cache-control':'private, no-store','cdn-cache-control':'no-store','cloudflare-cdn-cache-control':'no-store',
 'x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin','x-robots-tag':'noindex'};
const deny=()=>new Response(null,{status:404,headers});
function origins(env:Host):string[]{
 const legacy=env.SITE_MEDIA_ORIGIN?[env.SITE_MEDIA_ORIGIN]:[];
 if(env.SITE_MEDIA_ORIGINS===undefined)return legacy;
 let values:unknown;
 try{values=JSON.parse(env.SITE_MEDIA_ORIGINS)}catch{return []}
 if(!Array.isArray(values)||values.length>3||!values.every(galleryOrigin))return [];
 const list=[...legacy,...values];
 return new Set(list).size===list.length?list:[];
}
export function mediaHost(env:Host,origin:string){
 return origins(env).includes(origin)&&typeof env.SITE_MEDIA?.fetch==='function'?env.SITE_MEDIA:undefined;
}
export function imageRequest(request:Request,env:Host){
 if(request.method!=='GET'&&request.method!=='HEAD')return;
 const origin=origins(env).find(value=>request.url.startsWith(value+'/images/'));
 if(!origin||!request.url.startsWith(origin+'/images/'))return;
 const url=new URL(request.url);
 if(url.protocol!=='https:'||url.search||url.hash||url.port||request.headers.has('host')&&request.headers.get('host')!==url.host)return;
 const path=request.url.slice(origin.length+8),match=asset.exec(path);
 if(match&&id.test(match[1]))return {path,origin};
}
async function ask(binding:Fetcher,scope:Scope,path:string|null,signal:AbortSignal){
 const answer=await binding.fetch('https://media.internal/visitor',{method:'POST',redirect:'manual',signal,
  headers:{'content-type':'application/json'},body:JSON.stringify({...scope,path})});
 if(answer.status!==200||answer.redirected){await answer.body?.cancel();throw Error('MEDIA_CLOSED');}
 return answer;
}
export async function displayFiles(binding:Fetcher,scope:Scope,signal:AbortSignal){
 const response=await ask(binding,scope,null,signal);
 const result=await response.json<{revision:number;snapshot:string;images:{slot:string;handle:string;format?:string}[]}>();
 if(result.revision!==scope.revision||result.snapshot!==scope.snapshot||!Array.isArray(result.images)||result.images.length>128)return [];
 const ids=new Set(),slots=new Set(),files:J6PublicPageFile[]=[];
 for(const {slot,handle,format} of result.images){
  if(typeof handle!=='string'||!id.test(handle)||typeof slot!=='string'||ids.has(handle)||slots.has(slot))return [];
  ids.add(handle);slots.add(slot);
  const base=scope.origin+'/images/'+handle;
  if(format!==undefined&&format!=='png')return [];
  const extension=format??'webp';
  const url=base+'.thumb.'+extension;
  if(slot==='avatar')files.push({slot,url});
  else{
   const projectIndex=scope.projects.findIndex(key=>slot==='project:'+key);
   if(projectIndex<0)return [];
   files.push({slot:'project',projectIndex,url,detail:base+'.detail.'+extension});
  }
 }
 return files;
}
export async function serveImage(request:Request,binding:Fetcher,scope:Scope,path:string,again:()=>Promise<Scope|null>,signal:AbortSignal){
 try{
  const r=await ask(binding,scope,path,signal);
  const png=path.endsWith('.png'),mime=png?'image/png':'image/webp';
  if(r.headers.get('content-type')!==mime){await r.body?.cancel();return deny();}
  const data=new Uint8Array(await r.arrayBuffer());
  const thumb=path.endsWith('.thumb.'+(png?'png':'webp'));
  if(data.length<16||data.length>(png?(thumb?1300000:6100000):(thumb?204800:1572864)))return deny();
  if(png?![137,80,78,71,13,10,26,10].every((x,i)=>data[i]===x):
    String.fromCharCode(...data.slice(0,4))!=='RIFF'||String.fromCharCode(...data.slice(8,12))!=='WEBP')return deny();
  const current=await again();
  if(!current||JSON.stringify(current)!==JSON.stringify(scope))return deny();
  return new Response(request.method==='HEAD'?null:data,{headers:{...headers,'content-type':mime}});
 }catch(error){
  console.warn('Portfolio derivative unavailable',error instanceof Error?error.name:'error');
  return deny();
 }
}
