// For a trusted Node host behind service bindings only. No public HTTP listener.
// The host supplies the capabilities; environment variables alone cannot start it.
import {portfolioReader} from '../../lib/assets/portfolio-reader.ts'
import {portfolioService} from '../../lib/assets/portfolio-service.node.mjs'
import {privateEditor} from '../../lib/recruitment-review/workspace.node.mjs'

const unavailable=()=>new Response(null,{status:404,headers:{'cache-control':'private, no-store','cdn-cache-control':'no-store'}})
function accepts(req){
 return req.method==='POST'&&!req.signal.aborted&&
   !req.headers.has('cookie')&&!req.headers.has('authorization')&&
   req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json'
}

export function mediaBindings(options){
 const {site,origin,bucket,lookup,pointer,...config}=options
 if(typeof bucket?.get!=='function'||typeof pointer!=='function'||typeof lookup!=='function')throw Error('MEDIA_BINDING')
 const media=portfolioService({...config,site,origin,read:portfolioReader(bucket,async q=>{
  const pin=await lookup(q)
  return pin?.publicationRevision===q.version?pin:null
 })})
 let closed=false
 async function current(q){
  const p=await pointer(site)
  return !closed&&q.site===site&&q.origin===origin&&p?.origin===origin&&p.site===site&&
    p.approved===true&&p.published===true&&p.generation===config.generation&&
    p.revision===q.revision&&p.snapshot===q.snapshot&&Array.isArray(p.projects)&&
    Array.isArray(q.projects)&&p.projects.length===q.projects.length&&p.projects.every((v,i)=>v===q.projects[i])
 }
 return {
  async ECV_IMAGE_POLICY(req){
   if(closed||!accepts(req))return unavailable()
   return media.owner(req)
  },
  async SITE_MEDIA(req){
   if(closed||!accepts(req)||req.url!=='https://media.internal/visitor')return unavailable()
   try{
    const q=await req.clone().json()
    if(!q||!await current(q))return unavailable()
    const out=await media.visitor(req)
    if(!out.ok)return out
    // Do not deliver a buffered derivative if the publication moved during encoding.
    if(!await current(q)||req.signal.aborted){
     await out.body?.cancel()
     return unavailable()
    }
    return out
   }catch(error){
    console.warn('Portfolio data unavailable',error instanceof Error?error.name:'error')
    return unavailable()
   }
  },
  close(){if(!closed){closed=true;media.close()}}
 }
}

// Pass only the first function to Users. Receipt reconciliation is host-only.
export function materialBinding(options){
 const editor=privateEditor(options)
 let closed=false
 return {
  async ECV_REVIEW_SERVICE(req){
   if(closed||!accepts(req)||req.url!=='https://editor.invalid/internal/materials')return unavailable()
   const body=await req.text()
   if(req.signal.aborted||closed)return unavailable()
   return editor.fetch(req.url,{method:'POST',body})
  },
  reconcile:editor.reconcile,
  close(){if(!closed){closed=true;editor.close()}}
 }
}
