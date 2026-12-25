// Offline compatibility experiment only. Never used in the host or admin Worker.
export async function previewPath(app,request){
 const u=new URL(request.url);
 const fail=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 const found=/^\/p\/([a-z][a-z0-9-]{1,46}[a-z0-9])\/(en)?$/.exec(u.pathname);
 if(!found||u.origin!=='https://preview-path.example.invalid'||u.search||request.method!=='GET')return fail();
 const base=u.origin+'/p/'+found[1],host='https://'+found[1]+'.sites.example-cv.com';
 const response=await app.dispatchFetch(host+'/'+(found[2]??''),{headers:{accept:'text/html'}});
 if(response.status!==200)return fail();
 const html=await response.text();
 const mapped=html.replace(/<(link|meta|a)\b[^>]*>/g,tag=>{
   if(tag.startsWith('<link ')||tag.startsWith('<meta property="og:url"'))return tag.replace(host+'/',base+'/');
   if(tag.startsWith('<a class="public-nav-language"'))return tag.replace('href="/','href="'+base+'/');
   return tag;
 });
 return new Response(mapped,{headers:{'cache-control':'no-store','content-type':'text/html; charset=utf-8',
  'x-robots-tag':'noindex,nofollow','content-security-policy':response.headers.get('content-security-policy')}});
}
