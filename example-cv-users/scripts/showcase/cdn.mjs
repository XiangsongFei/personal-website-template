import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
import {createHash}from'node:crypto'
const hash=d=>createHash('sha256').update(d).digest('hex')
export async function checkEdge(plan,confirmation,transport=fetch){
 const {origin,approvedSynthetic,paths,expected,site,region}=plan
 if(!approvedSynthetic||typeof site!=='string'||!site||typeof region!=='string'||
   !/^https:\/\/(?:sites\.example-cv\.com\/[a-z][a-z0-9-]{2,47}|[a-z][a-z0-9-]{2,47}\.sites\.example-cv\.com)$/.test(origin)||
   ![404,200].includes(expected)||!Array.isArray(paths)||!paths.length||paths.length>24||
   !paths.every(p=>/^\/images\/[a-f0-9-]{36}\.(thumb|detail)\.webp$/.test(p)))throw Error('APPROVED_PUBLIC_ROUTES_ONLY')
 if(!confirmation)return {plan:true,expected,checks:paths.length}
 if(confirmation!==origin+'@'+site)throw Error('CONFIRM_TARGET')
 const result=[]
 for(const path of paths){
  const r=await transport(origin+path,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(12000)})
  const b=Buffer.from(await r.arrayBuffer())
  const status=r.status,cache=r.headers.get('cf-cache-status')
  const ok=status===expected&&/no-store/i.test(r.headers.get('cache-control')??'')&&
   !['HIT','STALE','UPDATING','REVALIDATED'].includes(cache)&&
   (expected===404?!b.length:r.headers.get('content-type')==='image/webp'&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')
  result.push({at:new Date().toISOString(),pathHash:hash(path),status,bytes:b.length,cache,ok})
 }
 return {region,result,ok:result.every(r=>r.ok)}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const out=await checkEdge(JSON.parse(readFileSync(process.argv[2],'utf8')),process.argv[3])
 console.log(JSON.stringify(out,null,2))
 if(out.ok===false)process.exitCode=1
}
