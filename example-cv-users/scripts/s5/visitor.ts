// Separate Worker entry. No account, mutation, asset or signing bindings.
// A private service must supply the approved current snapshot only.
import {j6PublicRelease} from '../../lib/publication/j6-public-release';
import {normalizeSlug} from '../../lib/publication/workspace-site';
import type {UsersEnv} from '../../lib/config';

type Visitor={SITE_READER?:Fetcher; SITE_VISIBILITY?:string};
const closed=()=>new Response(null,{status:404,headers:{'cache-control':'no-store','cdn-cache-control':'no-store',
 'cloudflare-cdn-cache-control':'no-store','x-robots-tag':'noindex, nofollow, noarchive','referrer-policy':'no-referrer',
 'content-security-policy':"default-src 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff'}});
export default {
 async fetch(req:Request,env:Visitor){
  const url=new URL(req.url),label=url.hostname.split('.')[0];
  if(Object.keys(env).some(name=>!['SITE_READER','SITE_VISIBILITY'].includes(name))||
    env.SITE_VISIBILITY!=='confirmed-snapshots-v1'||!env.SITE_READER||!normalizeSlug(label)||
    url.origin!=='https://'+label+'.sites.example-cv.com'||url.search||!['GET','HEAD'].includes(req.method)||
    !['/','/zh','/en'].includes(url.pathname))return closed();
  if(url.pathname==='/zh')url.pathname='/';
  const reader=env.SITE_READER;
  const projection={async fetch(input:RequestInfo|URL,init?:RequestInit){
    if(String(input)!=='https://site-projection.internal.example-cv.com/current'||init?.method!=='POST'||
       init.body!==JSON.stringify({hostname:url.hostname}))return closed();
    const result=await reader.fetch('https://reader.internal/current',{method:'POST',redirect:'manual',
      signal:init.signal,headers:{'content-type':'application/json'},body:JSON.stringify({label})});
    if(!result.ok||result.redirected||result.status!==200)return closed();
    // Preserve the database's origin. The renderer compares it to this
    // exact request before decoding any public fields, with a bounded reader.
    return result;
  }};
  const renderer={USERS_MODE:'production',USERS_PUBLICATION_PUBLIC_MODE:'owner-v1',USERS_OWNER_RELEASE_PUBLIC:projection} as UsersEnv;
  return await j6PublicRelease(req,url,renderer)??closed();
 }
};
