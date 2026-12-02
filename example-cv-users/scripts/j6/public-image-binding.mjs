import assert from 'node:assert/strict';
import {exact,uuid} from '../../lib/business/protocol.mjs';

const endpoint='https://users.j6-verified-file.example.invalid/bytes';
const address=/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/;
const imageBucket='users-site-assets-private';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};

export function bindJ6PublicImage({stockOrigin,issueLease,readStock,clock=Date.now,trace=()=>crypto.randomUUID()}){
  const origin=new URL(stockOrigin);
  assert.ok(origin.hostname==='127.0.0.1'&&origin.protocol==='http:'&&origin.origin===stockOrigin&&
    Number(origin.port)>1023,'J6_STOCK_ORIGIN');
  const unavailable=()=>new Response(null,{status:404,headers});
  return async function read(request){
    if(request.url!==endpoint||request.method!=='POST'||request.headers.get('content-type')!=='application/json'||
      request.headers.has('cookie')||request.headers.has('authorization'))return unavailable();
    try{
      const reader=request.body?.getReader();
      if(!reader)return unavailable();
      const decoder=new TextDecoder('utf-8',{fatal:true});
      let n=0,body='';
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          n+=value.length;
          if(n>2048)return unavailable();
          body+=decoder.decode(value,{stream:true});
        }
      }finally{await reader.cancel().catch(()=>{});}
      const {hostname,siteId,assetId,version,snapshotId,publicationRevision,referenceId}=
        exact(JSON.parse(body+decoder.decode()),['hostname','siteId','assetId','version','snapshotId','publicationRevision','referenceId']);
      if(!address.test(hostname)||![siteId,assetId,version,snapshotId,referenceId].every(uuid)||
        !Number.isSafeInteger(publicationRevision)||publicationRevision<1)return unavailable();
      const traceId=trace();
      assert.ok(uuid(traceId),'J6_TRACE');
      const lease=exact(await issueLease({trace_id:traceId,hostname,target:siteId,release_id:snapshotId,
        published_revision:publicationRevision,reference_id:referenceId,asset_id:assetId,native_version:version}),
      ['traceId','objectPath','version','expiresAt']);
      const parts=typeof lease.objectPath==='string'?lease.objectPath.split('/'):[];
      const remaining=lease.expiresAt-clock();
      if(lease.traceId!==traceId||lease.version!==version||!Number.isSafeInteger(remaining)||remaining<=0||remaining>5000||
        parts.length!==3||parts[0]!==siteId||parts[1]!==assetId||!parts[2].endsWith('.png')||!uuid(parts[2].slice(0,-4)))
        return unavailable();
      const url=stockOrigin+'/object/authenticated/'+imageBucket+'/'+lease.objectPath+'?versionId='+version;
      const result=await readStock(new Request(url,{method:'GET',headers:{'sb-request-id':traceId},
        redirect:'manual',signal:AbortSignal.timeout(Math.min(remaining,4000))}));
      if(result.status!==200||result.headers.get('Content-Type')!=='image/png'||clock()>=lease.expiresAt){
        await result.body?.cancel().catch(()=>{});
        return unavailable();
      }
      return new Response(result.body,{headers:{...headers,'Content-Type':'image/png'}});
    }catch{return unavailable();}
  };
}
