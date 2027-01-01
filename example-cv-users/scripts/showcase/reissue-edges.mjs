// Offline comparison. Input order is nine unchanged thumb/detail pairs,
// followed by the one reissued pair only in the final visible result.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const check=v=>{if(!v)throw Error('INCOMPLETE_REISSUE_EVIDENCE')}
export function compareReissue(groups){
 check(Array.isArray(groups)&&groups.length>=2)
 const regions=new Set(),pops=new Set()
 let baseline
 for(const {before,after} of groups){
  const regionsKey=before.visible.region,pop=before.visible.result[0].pop
  check(typeof regionsKey==='string'&&regionsKey.trim()&&!regions.has(regionsKey))
  check(typeof pop==='string'&&/^[A-Z]{3}$/.test(pop)&&!pops.has(pop))
  regions.add(regionsKey);pops.add(pop)
  check(hash(before.textHash)&&before.textHash===after.textHash)
  const stages=[]
  for(const stage of [before,after]){
   const paths=new Set(),rows=[]
   for(const [report,size,status] of [[stage.visible,stage===before?18:20,200],[stage.retired,2,404]]){
    check(report.ok===true&&report.region===regionsKey&&hash(report.target)&&report.target===groups[0].before.visible.target)
    check(report.result.length===size)
    for(const r of report.result){
     check(r.ok===true&&r.pop===pop&&r.status===status&&hash(r.pathHash)&&!paths.has(r.pathHash)&&hash(r.contentHash))
     check(['BYPASS','DYNAMIC'].includes(r.cache)&&Number.isSafeInteger(r.bytes)&&(status===200?r.bytes>0:r.bytes===0))
     check(Number.isFinite(Date.parse(r.at)))
     paths.add(r.pathHash)
     rows.push([r.pathHash,r.contentHash,r.bytes])
    }
   }
   stages.push(rows)
  }
  check(JSON.stringify(stages[0])===JSON.stringify([...stages[1].slice(0,18),...stages[1].slice(-2)]))
  const stamp=JSON.stringify([before.textHash,stages])
  baseline??=stamp
  check(stamp===baseline)
  const times=s=>[...s.visible.result,...s.retired.result].map(r=>Date.parse(r.at))
  check(Math.max(...times(before))<Math.min(...times(after)))
 }
 return {regions:regions.size,unchangedProjects:9,newPaths:2,retiredPaths:2,remote:false}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 console.log(JSON.stringify(compareReissue(JSON.parse(readFileSync(process.argv[2],'utf8')))))
}
