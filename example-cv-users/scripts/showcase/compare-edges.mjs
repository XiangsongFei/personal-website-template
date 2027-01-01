// Compare previously collected anonymous summaries only, never fetch here.
import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const check=v=>{if(!v)throw Error('EDGE_EVIDENCE_INCOMPLETE')}
export function compareEdges({before,after}){
 check(Array.isArray(before)&&before.length>=2&&Array.isArray(after)&&after.length===before.length)
 const regions=new Set(),pops=new Set()
 let baseline
 for(const a of before){
  check(a.ok===true&&hash(a.target)&&a.target===before[0].target&&typeof a.region==='string'&&a.region.trim()&&!regions.has(a.region))
  const b=after.find(row=>row.region===a.region)
  check(b?.ok===true&&b.target===a.target&&Array.isArray(a.result)&&a.result.length>0&&b.result.length===a.result.length)
  const node=a.result[0].pop
  check(/^[A-Z]{3}$/.test(node)&&!pops.has(node))
  regions.add(a.region);pops.add(node)
  const paths=new Map()
  for(const item of a.result){
   const retired=b.result.find(x=>x.pathHash===item.pathHash)
   check(hash(item.pathHash)&&!paths.has(item.pathHash)&&hash(item.contentHash)&&
    item.bytes>0&&item.status===200&&retired?.status===404&&retired.bytes===0&&
    Date.parse(item.at)<Date.parse(retired.at))
   check([item,retired].every(row=>row.ok===true&&row.pop===node&&['BYPASS','DYNAMIC'].includes(row.cache)))
   paths.set(item.pathHash,item.contentHash)
  }
  if(!baseline)baseline=paths
  check(paths.size===baseline.size&&[...paths].every(([k,v])=>baseline.get(k)===v))
 }
 return {regions:regions.size,paths:baseline.size,verifiedPairs:regions.size*baseline.size,remote:false}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 console.log(JSON.stringify(compareEdges(JSON.parse(readFileSync(process.argv[2],'utf8')))))
}
