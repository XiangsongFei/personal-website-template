import {image,pictures} from './media.mjs'
import {exhibitionRead} from '../lib/company/exhibit.mjs'
import {virtualPath} from '../lib/company/virtual.mjs'
import {companyHtml} from '../lib/company/template.ts'
import {current,digest,enroll,fingerprint,live,need,receipt,same,transition,validSite} from './ledger.mjs'
const headers={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
 'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, noarchive'}
const closed=()=>new Response(null,{status:404,headers})
async function snapshot(env,s){
 const d=await exhibitionRead(env,s)
 need(d?.zh?.name?.trim()&&d?.en?.name?.trim(),'NO_TEXT')
 return d
}
export async function visit(request,env){
 const url=new URL(request.url)
 if(!['GET','HEAD'].includes(request.method)||(url.pathname===virtualPath?!['','?lang=zh','?lang=en'].includes(url.search):!url.pathname.startsWith(virtualPath+'/pictures/')||!!url.search))return closed()
 try{
  const state=await current(env)
  if(!live(state)||url.origin!==state.site.origin)return closed()
  let doc
  try{
   doc=await snapshot(env,state.site)
   need(digest(doc)===state.text,'TEXT_CHANGED')
  }catch(problem){
   // Latch loss of business evidence. A later restore cannot silently
   // change the same unreadable publication back to visible.
   await transition(env,receipt(state).tip,'hold')
   throw problem
  }
  if(url.pathname!==virtualPath)return await image(env,state,doc,url.pathname,request.method)??closed()
  const {images,links}=await pictures(env,state,doc)
  const lang=url.search==='?lang=en'?'en':'zh'
  let html=companyHtml(doc,{lang,images,path:virtualPath,virtual:true,team:false,contact:false,jobs:[]})
  // Only wrap exact generated image addresses, never untrusted labels or links.
  if(links.size)html=html.replace(/<img src="([^"]+)"[^>]*>/gu,(tag,src)=>
   links.has(src)?'<a href="'+links.get(src)+'" target="_blank" rel="noopener noreferrer" aria-label="'+
     (lang==='zh'?'查看高清图':'Open full image')+'">'+tag+'</a>':tag)
  await same(env,state)
  return new Response(request.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=UTF-8'}})
 }catch(error){
  console.warn('Exhibition unavailable',error.name)
  return closed()
 }
}
export async function inspect(env,site){
 need(validSite(site),'INVALID_SITE')
 return {scope:fingerprint(site),text:digest(await snapshot(env,site))}
}
export async function initialize(env,site,approval){
 need(approval?.confirmed===true&&approval.scope===fingerprint(site),'APPROVAL')
 const observed=await inspect(env,site)
 need(observed.text===approval.text,'MISMATCH')
 return enroll(env,site,observed.text)
}
export async function operate(env,cmd){
 const state=await current(env),before=receipt(state)
 if(cmd?.action==='status')return before
 need(cmd?.confirmed===true&&cmd.expected===before.tip,'STALE')
 if(cmd.action==='resume'){
  need(state.state==='held'&&cmd.scope===state.ref&&cmd.text===state.text,'CHECK_REQUIRED')
  const observed=await inspect(env,state.site)
  need(observed.scope===state.ref&&observed.text===state.text,'MISMATCH')
 }
 return transition(env,before.tip,cmd.action)
}
