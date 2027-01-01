import {exhibition,exhibitionRead} from './exhibit.mjs'
import {virtualPlan,virtualSiteRoom,virtualAddressRoom,virtualLive,virtualPath}from'./virtual.mjs'
import {nativeDirectory,addressRoom}from'./address.mjs'
import {configuration,room,publicOrigin} from './service.mjs';
import {external,matchId} from './model.ts';
import {companyHtml} from './template.ts';
const headers={
 'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
 'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, noarchive'
};
const closed=()=>new Response(null,{status:404,headers});
// The directory is an approved public projection, never the recruitment draft
// table. Resolve versioned events before applying visibility or the render limit.
// A later withdrawal can legitimately contain only the identity and revision.
function currentPostings(rows,org){
 const latest=new Map(),invalid=new Set(),legacy=[];
 for(const row of rows){
  if(row?.org!==org)continue;
  if(!Object.hasOwn(row,'jobId')&&!Object.hasOwn(row,'revision')){
   legacy.push(row);
   continue;
  }
  if(!matchId(row.jobId))continue;
  const id=row.jobId;
  if(!Number.isSafeInteger(row.revision)||row.revision<1){invalid.add(id);continue;}
  const prior=latest.get(id);
  if(!prior||row.revision>prior.row.revision)latest.set(id,{row,conflict:false});
  else if(row.revision===prior.row.revision&&JSON.stringify(row)!==JSON.stringify(prior.row))prior.conflict=true;
 }
 // Do not mix a legacy snapshot with a partial version feed. Legacy directories
 // must continue to supply their whole current public snapshot until cutover.
 if(!latest.size&&!invalid.size)return legacy;
 return [...latest.values()].filter(({row,conflict})=>
  !conflict&&!invalid.has(row.jobId)&&row.state==='published').map(x=>x.row);
}
export function openJobs(rows,org,lang,now){
 if(!Array.isArray(rows)||rows.length>1000||!matchId(org)||!Number.isSafeInteger(now))return [];
 const jobs=[];
 for(const row of currentPostings(rows,org)){
   if(jobs.length===50)break;
   if(row.paused||row.deleted||row.withdrawn||row.state!==undefined&&row.state!=='published')continue;
   if(row?.org!==org||row.public!==true||row.active!==true||row.approved!==true||
      !Number.isSafeInteger(row.validUntil)||row.validUntil<=now||
      typeof row.title?.[lang]!=='string'||!row.title[lang].trim()||row.title[lang].length>100||
      typeof row.url!=='string'||!external(row.url))continue;
   jobs.push({title:row.title[lang],url:row.url});
 }
 return jobs;
}
export async function companyVisitor(request,url,env){
 const virtual=url.pathname.startsWith(virtualPath+'/')||url.pathname===virtualPath;
 if(virtual&&env.ECV_VIRTUAL_EXHIBIT!==undefined){
   try{
     const pin=exhibition(env)
     if(!pin||url.origin!==pin.origin||url.pathname!==virtualPath||!['GET','HEAD'].includes(request.method)||
        !['','?lang=en','?lang=zh'].includes(url.search))return closed()
     const lang=url.search==='?lang=en'?'en':'zh'
     const draft=await exhibitionRead(env,pin)
     if(!draft?.[lang]?.name?.trim())return closed()
     const html=companyHtml(draft,{lang,images:new Map(),path:virtualPath,jobs:[],team:false,contact:false,virtual:true})
     return new Response(request.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=UTF-8'}})
   }catch(error){
     console.warn('Fictional text exhibit unavailable',error.name)
     return closed()
   }
 }
 const origin=publicOrigin(env,virtual);
 if(!origin||origin!==url.origin||!['GET','HEAD'].includes(request.method))return closed();
 const m=/^\/company\/([a-z0-9-]+)(?:\/(careers)|\/media\/([0-9a-f-]+)\/([0-9a-f-]+)(?:\.(thumb|detail))?\.png)?$/.exec(virtual?url.pathname.replace('/company/virtual/','/company/'):url.pathname);
 if(!m||!['','?lang=en','?lang=zh'].includes(url.search)||m[3]&&(url.search||!matchId(m[3])||!matchId(m[4])))return closed();
 const plan=virtual?virtualPlan(env):configuration(env).find(row=>row.slug===m[1]);
 if(!plan||virtual&&m[2])return closed();
 const internal=virtual||nativeDirectory(env);
 const {org,slug,epoch}=plan;
 const lang=url.search==='?lang=en'?'en':'zh';
 const directory=async()=>{
   if(internal){
     if(virtual&&!await virtualLive(env,plan))return null;
     const row=await env.ECV_COMPANY_ADDRESSES.getByName(virtual?virtualAddressRoom(plan):addressRoom(slug)).directory({org,slug,epoch})
     return row?.active===true&&row.org===org&&row.slug===slug&&row.epoch===epoch&&row.confirmed===true&&
      Number.isSafeInteger(row.validUntil)&&row.validUntil>Date.now()&&matchId(row.publicationId)?row:null
   }
   const res=await env.ECV_COMPANY_REGISTRY.fetch('https://company.invalid/status',{
     method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({org,slug,epoch}),signal:AbortSignal.timeout(2500)
   });
   if(!res.ok)return null;
   const row=await res.json();
   if(row?.org!==org||row.slug!==slug||row.epoch!==epoch||row.confirmed!==true||
      row.active!==true||!Number.isSafeInteger(row.validUntil)||row.validUntil<=Date.now()||!matchId(row.publicationId))return null;
   return row;
 };
 try{
   const state=await directory();
   if(!state||m[3]&&m[3]!==state.publicationId)return closed();
   const service=env.ECV_COMPANY_STORE.getByName(virtual?virtualSiteRoom(plan):room(org));
   // A legacy .png URL only ever resolves to the bounded list derivative.
   const tier=m[5]??'thumb';
   const snapshot=await service.visit(org,epoch,state.publicationId,m[4]??null,tier);
   if(!snapshot||internal&&!(snapshot.version>=state.floor))return closed();
   if(m[4]){
     const current=await directory();
     if(!current||current.publicationId!==state.publicationId)return closed();
     // Re-read the exact grant after asynchronous registry checks.
     const verified=await service.visit(org,epoch,state.publicationId,m[4],'check');
     if(!verified?.stamp||verified.stamp!==snapshot.stamp||snapshot.tier!==tier||
        !(snapshot.bytes instanceof Uint8Array)||!snapshot.bytes.length||
        internal&&!(verified.version>=current.floor)||current.validUntil<=Date.now()||plan.validUntil<=Date.now())return closed();
     return new Response(request.method==='HEAD'?null:snapshot.bytes,
       {headers:{...headers,'Content-Type':'image/png'}});
   }
   if(!snapshot.draft[lang]?.name?.trim())return closed();
   const latest=await directory()
   if(!latest||latest.publicationId!==state.publicationId||internal&&!(snapshot.version>=latest.floor))return closed()
   const path=virtual?virtualPath:'/company/'+slug;
   const variants=tier=>new Map(Object.entries(snapshot.links).map(([slot,token])=>
     [slot,path+'/media/'+state.publicationId+'/'+token+'.'+tier+'.png']));
   const images=variants('thumb'),details=variants('detail');
   const html=companyHtml(snapshot.draft,{lang,images,details,path,careers:!!m[2],jobs:openJobs(latest.jobs,org,lang,Date.now()),
     team:!virtual&&snapshot.receipt.team,contact:!virtual&&snapshot.receipt.contact,virtual});
   return new Response(request.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=UTF-8'}});
 }catch(error){
   console.warn('Company publication unavailable',error.name);
   return closed();
 }
}
