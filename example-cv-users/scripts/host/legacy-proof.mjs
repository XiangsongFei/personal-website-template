// P2476 / P1111 local export adapter. Read-only, no ledger writes and no transport.
import {readFileSync} from 'node:fs'
import {fileURLToPath}from'node:url'
import {createHash}from'node:crypto'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const valid=v=>typeof v==='string'&&v.length>0
const money=n=>Number.isSafeInteger(n)&&n>=0
const zero={approvedRelease:0,callsAdded:0,apply:false}
export function compensation({batch,held,api,events,reconciliation,approval}){
 const issues=new Set()
 const require=(ok,k)=>{if(!ok)issues.add(k)}
 require(valid(batch)&&held?.batch===batch&&held?.revision===3&&valid(held?.request)&&valid(held?.fingerprint)&&
   held?.amount>0&&money(held?.amount)&&held?.state==='unknown','HOLD')
 require(api?.batch===batch&&api?.sealed===true&&Array.isArray(api?.attempts)&&api.attempts.length===api?.count&&
  api?.attempts.every((a,i)=>a.ordinal===i+1&&a.batch===batch&&valid(a.attempt)&&valid(a.request))&&
  new Set(api.attempts.map(a=>a.attempt)).size===api.count,'API_NOT_COMPLETE')
 require(api?.attempts?.every(a=>a.request!==held?.request&&a.fingerprint!==held?.fingerprint),'POSSIBLE_DISPATCH')
 const expected=['reserved','pre_dispatch_rejected','terminal_no_retry']
 require(events?.sealed===true&&events?.exclusiveSender===true&&events?.batch===batch&&
  Array.isArray(events?.rows)&&events.rows.length===3&&events.rows.every((row,i)=>row.state===expected[i]&&
   row.request===held?.request&&row.fingerprint===held?.fingerprint&&row.revision===held?.revision&&
   row.dispatchOrdinal===null&&money(row.sequence)&&row.sequence>0&&
   (i===0||row.sequence===events.rows[i-1].sequence+1)),'NEED_TERMINAL_REJECTION')
 require(reconciliation?.batch===batch&&reconciliation?.noPendingSender===true&&reconciliation?.operatorVerified===true&&
  reconciliation?.apiDigest===hash(api??null)&&reconciliation?.eventDigest===hash(events??null)&&
  reconciliation?.holdDigest===hash(held??null)&&valid(reconciliation?.evidence),'SOURCE_PROOF')
 if(issues.size)return {...zero,state:'HOLD',issues:[...issues]}
 const key=hash(['P2476-no-dispatch-v1',batch,held.request,held.fingerprint,held.revision,held.amount])
 const digest=hash({key,held,api,events,reconciliation})
 const prior=reconciliation.adjustments
 if(!Array.isArray(prior))return {...zero,state:'HOLD',issues:['MISSING_ADJUSTMENT_HISTORY']}
 if(prior.some(v=>v.request===held.request||v.key===key))return {...zero,state:'PRIOR_ADJUSTMENT',key}
 return {...zero,state:approval?.digest===digest&&approval?.independent===true&&valid(approval?.ticket)?
   'REVIEWED_PROPOSAL_ONLY':'NEEDS_INDEPENDENT_APPROVAL',key,digest,
   candidate:{delta:-held.amount,operation:'append_compensation'},
   reversal:{delta:held.amount,operation:'append_reversal',requiresUnchangedPlan:true}}
}
export function projectDay({local,provider}){
 if(!local||!provider||!Array.isArray(local.entries)||!Array.isArray(provider.models))throw Error('MISSING_EXPORT')
 const issues=[]
 if(!valid(local.project)||local.project!==provider.project||!/^\d{4}-\d{2}-\d{2}$/.test(local.day)||
  local.day!==provider.day||!Number.isFinite(Date.parse(local.day))||new Date(local.day).toISOString().slice(0,10)!==local.day||
  local.zone!=='UTC'||provider.zone!=='UTC')issues.push('SCOPE')
 if(!local.sealed||!provider.final||!provider.verifiedExport||!local.exclusiveProject||provider.currency!=='USD'||
    !money(provider.billed)||!valid(provider.evidence))issues.push('INCOMPLETE')
 const attempts=new Set(),actual=new Map(),models=new Set()
 let estimates=0
 for(const x of local.entries){
  if(!valid(x.attempt)||attempts.has(x.attempt)||!valid(x.model)||x.project!==local.project||
    !Number.isFinite(Date.parse(x.at))||new Date(x.at).toISOString().slice(0,10)!==local.day||
    !money(x.input)||!money(x.output)||!money(x.estimate)||!['completed','rejected_after_response'].includes(x.state)){
   issues.push('LOCAL_NOT_FINAL');continue
  }
  attempts.add(x.attempt);estimates+=x.estimate
  const row=actual.get(x.model)??{calls:0,input:0,output:0}
  row.calls++;row.input+=x.input;row.output+=x.output
  actual.set(x.model,row)
 }
 for(const m of provider.models){
  const a=actual.get(m.model)
  if(!a||models.has(m.model)||!['calls','input','output'].every(k=>money(a[k])&&a[k]===m[k]))issues.push('TOTAL_MISMATCH')
  models.add(m.model)
 }
 if(actual.size!==models.size||!attempts.size||!money(estimates))issues.push('GAP')
 return {...zero,scope:'project-day only',state:issues.length?'HOLD':'AGGREGATE_MATCH',
  issues:[...new Set(issues)],bill:money(provider.billed)?provider.billed:null,estimate:estimates,
  allocatedPerRequest:false,releasableFromAggregate:0}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [op,file]=process.argv.slice(2)
 const q=JSON.parse(readFileSync(file,'utf8'))
 if(!['day','hold','digests'].includes(op))throw Error('COMMAND')
 const result=op==='day'?projectDay(q):op==='hold'?compensation(q):{
  apiDigest:hash(q.api??null),eventDigest:hash(q.events??null),holdDigest:hash(q.held??null)}
 console.log(JSON.stringify(result,null,2))
 if(result.state==='HOLD')process.exitCode=2
}
