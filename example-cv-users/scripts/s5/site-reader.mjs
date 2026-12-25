// Private Worker. No route, workers.dev, preview URL or account session.
// Only a short-lived read proof is accepted by the dedicated projection RPC.
const api='https://makwjnbubmrmopjhzror.supabase.co/rest/v1/rpc/ecv_s5_visit_v1';
const headers={'cache-control':'no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow, noarchive'};
const closed=(status=404)=>new Response(null,{status,headers});
const encoder=new TextEncoder();
const allowed=new Set(['SITE_READ_KEY','SITE_PUBLIC_KEY']);
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
async function bounded(response,limit){
 const size=response.headers.get('content-length');
 if(!response.body||size!==null&&(!/^\d+$/.test(size)||Number(size)>limit))throw Error('body rejected');
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let raw='',length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   length+=value.byteLength;
   if(length>limit)throw Error('body rejected');
   raw+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(raw+decoder.decode());
 }finally{await reader.cancel();}
}
export default {
 async fetch(req,env){
  if(req.url!=='https://reader.internal/current'||req.method!=='POST'||req.headers.has('cookie')||
     req.headers.has('authorization')||req.headers.get('content-type')!=='application/json'||
     Object.keys(env).some(name=>!allowed.has(name))||
     typeof env.SITE_READ_KEY!=='string'||!/^[a-f0-9]{64}$/.test(env.SITE_READ_KEY)||
     typeof env.SITE_PUBLIC_KEY!=='string'||!env.SITE_PUBLIC_KEY.startsWith('sb_publishable_'))return closed();
  try{
   const q=await bounded(req,384);
   if(!q||Object.keys(q).length!==2||typeof q.label!=='string'||typeof q.origin!=='string'||
      !/^[a-z][a-z0-9-]{1,46}[a-z0-9]$/.test(q.label)||q.label.startsWith('xn--')||
      !['https://sites.example-cv.com/'+q.label,'https://'+q.label+'.sites.example-cv.com'].includes(q.origin))return closed();
   const payload=JSON.stringify({aud:'site-reader-v1',label:q.label,origin:q.origin,nonce:crypto.randomUUID(),at:Math.floor(Date.now()/1000)});
   const key=await crypto.subtle.importKey('raw',encoder.encode(env.SITE_READ_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
   const proof=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(payload))),x=>x.toString(16).padStart(2,'0')).join('');
   const result=await fetch(api,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4500),
     headers:{apikey:env.SITE_PUBLIC_KEY,'content-type':'application/json','accept-profile':'public','content-profile':'public'},
     body:JSON.stringify({payload,proof})});
   if(result.redirected||result.headers.get('content-type')?.split(';')[0]!=='application/json')return closed(503);
   const value=await bounded(result,result.ok?2_000_000:4096);
   if(result.status===404&&value?.code==='PT404')return closed();
   if(result.status!==200||!value||Object.keys(value).sort().join(',')!=='origin,publicationRevision,references,siteId,snapshot,snapshotId'||
      value.origin!==q.origin||!uuid.test(value.snapshotId)||!uuid.test(value.siteId)||
      !Number.isSafeInteger(value.publicationRevision)||value.publicationRevision<1||
      !value.snapshot||!Array.isArray(value.references)||value.references.length)return closed(503);
   return Response.json(value,{headers});
  }catch{return closed(503);}
 }
};
