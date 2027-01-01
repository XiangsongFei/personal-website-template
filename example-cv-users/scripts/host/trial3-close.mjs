// Local closing register only. Original exports and the runtime are never mutated.
// A reconciliation is not an entitlement, even when a projected balance is positive.
import {readFileSync,realpathSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {compare}from'./settle.mjs'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const id=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,180}$/.test(x)
const amount=x=>Number.isSafeInteger(x)&&x>=0
const guard=(ok,error)=>{if(!ok)throw Error(error)}
const frozen={calls:32,held:3544528000,originalCap:3000000000}
const summary={...frozen,excess:frozen.held-frozen.originalCap,actualBill:null,mayDispatch:false,release:0}
export function plan(input,register=[]){
 const {batch,calls,apiHeld,workspaceHeld,api,workspace,receipts=[],sealed}=input
 guard(batch==='third'&&calls===frozen.calls&&input.held===frozen.held,'WRONG_BASE')
 if(api===undefined&&workspace===undefined&&!receipts.length)return {...summary,state:'DETAIL_REQUIRED'}
 guard(Array.isArray(api)&&Array.isArray(workspace),'BOTH_BOOKS_REQUIRED')
 guard(sealed===true&&apiHeld+workspaceHeld===frozen.held,'UNSEALED')
 const report=compare(input)
 guard(report.status==='REVIEW'&&Array.isArray(receipts),'INCOMPLETE')
 const source=hash({batch,calls,apiHeld,workspaceHeld,api,workspace})
 const entries=new Map(),bills=new Set(),resolved=new Set(),active=[]
 const key=x=>[x.batch,x.org,x.request,x.task,x.model,x.attempt,x.fingerprint,x.providerRef]
 const groups={}
 for(const a of api){
  guard(id(a.state),'INVALID_STATE')
  entries.set(a.attempt,a)
  groups[a.state]=(Object.hasOwn(groups,a.state)?groups[a.state]:0)+1
 }
 const shadows=new Map(workspace.map(x=>[x.attempt,x]))
 function record(item){
  guard(!resolved.has(item.attempt)&&!bills.has(item.receipt),'DUPLICATE')
  resolved.add(item.attempt);bills.add(item.receipt)
 }
 for(const row of register){
  guard(row.source===source,'BOOK_CHANGED')
  if(row.action==='apply')active.push(row)
  else {
   guard(row.action==='reverse'&&active.at(-1)?.ticket===row.undo,'BAD_HISTORY')
   active.pop()
  }
 }
 const history=active.flatMap(r=>r.changes)
 history.forEach(record)
 const proposals=[]
 for(const c of receipts){
  const a=entries.get(c.attempt)
  guard(a&&id(c.receipt)&&id(c.evidence)&&amount(c.billed)&&c.final===true&&c.currency==='USD'&&
    c.granularity==='request'&&id(c.providerRef)&&key(c).every(id),'UNVERIFIED')
  const late=!a.providerRef&&a.state==='unknown'
  if(late)guard(c.late===true&&id(c.dispatchEvidence)&&c.dispatchEvidence!==c.evidence,'LATE_MAPPING_REQUIRED')
  else guard(['observed','unusable','failed','rejected'].includes(a.state)&&a.providerRef===c.providerRef,'UNCONFIRMED')
  guard(hash(key({...a,providerRef:c.providerRef}))===hash(key(c)),'UNRELATED')
  guard(c.billed<=a.hold,'OVERAGE_REVIEW')
  // Never grant a second release for the same provider response.
  guard(![...api,...workspace,...receipts,...history].some(r=>r.providerRef===c.providerRef&&r.attempt!==c.attempt),'REUSED_RESPONSE')
  const shadow=shadows.get(c.attempt)
  const overlap=shadow?.state==='observed'&&shadow.providerRef===c.providerRef&&a.state==='observed'?shadow.hold:0
  const entry={attempt:c.attempt,receipt:c.receipt,providerRef:c.providerRef,proof:hash(c),
   billed:c.billed,reserved:a.hold,overlap,release:a.hold+overlap-c.billed}
  const prior=history.find(x=>x.attempt===c.attempt)
  if(prior){guard(hash(prior)===hash(entry),'CHANGED_RECEIPT');continue}
  record(entry);proposals.push(entry)
 }
 const total=(rs,k)=>rs.reduce((s,row)=>s+row[k],0)
 const before=frozen.held-total(history,'release')
 const projected=before-total(proposals,'release')
 const billed=total(history,'billed')
 const estimates=api.filter(r=>amount(r.estimate))
 const estimateKnown=total(estimates,'estimate')
 guard([before,projected,billed,estimateKnown].every(amount),'INVALID_TOTAL')
 return {...summary,source,planId:hash([source,register,proposals]),before,projected,
  state:proposals.length?'REVIEW':'HOLD',groups,estimateKnown,estimatedRows:estimates.length,
  distinctRequests:new Set(api.map(r=>JSON.stringify([r.org,r.request]))).size,duplicateCandidates:report.duplicateCandidates,
  unsettledBefore:api.length-history.length,unsettledProjected:api.length-resolved.size,
  unknownBefore:api.filter(a=>a.state==='unknown'&&!history.some(v=>v.attempt===a.attempt)).length,
  unmatchedWorkspace:workspace.filter(x=>!entries.has(x.attempt)).length,
  billedConfirmed:billed,projectedExcess:Math.max(0,projected-frozen.originalCap),proposals,
  lastTicket:active.at(-1)?.ticket??null}
}
export function closing(input,file,action='plan',approval){
 if(!file){guard(action==='plan','REGISTER_REQUIRED');return plan(input)}
 guard(['plan','apply','reverse'].includes(action),'ACTION')
 const commit=action!=='plan'
 if(commit)guard(approval?.approved===true&&approval.offline===true&&approval.dispatchPaused===true&&
  approval.action===action&&id(approval.ticket)&&approval.file===realpathSync(file),'REQUIRE_APPROVAL')
 const db=new DatabaseSync(file,{readOnly:!commit})
 try{
  db.exec('PRAGMA busy_timeout=3000')
  if(commit)db.exec('BEGIN IMMEDIATE')
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  guard(tables.every(t=>t.name==='closure_v1'),'SEPARATE_REGISTER_ONLY')
  const read=()=>db.prepare('SELECT doc FROM closure_v1 ORDER BY seq').all().map(r=>JSON.parse(r.doc))
  const records=tables.length?read():[]
  const draft=plan(input,records)
  if(!commit)return draft
  guard(draft.planId&&draft.planId===approval.planId,'STALE')
  if(action==='apply')guard(draft.proposals.length,'NO_CHANGES')
  else guard(id(approval.undo)&&approval.undo===draft.lastTicket,'BAD_REVERSAL')
  if(!tables.length)db.exec('CREATE TABLE closure_v1(seq INTEGER PRIMARY KEY,ticket TEXT UNIQUE,doc TEXT)')
  const receipt={ticket:approval.ticket,source:draft.source,planId:draft.planId,at:Date.now(),action,
   ...(action==='apply'?{changes:draft.proposals}:{undo:approval.undo})}
  db.prepare('INSERT INTO closure_v1(ticket,doc) VALUES (?,?)').run(receipt.ticket,JSON.stringify(receipt))
  const result=plan({...input,receipts:[]},read())
  db.exec('COMMIT')
  return result
 }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error}
 finally{db.close()}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [src,file,mode='plan',auth]=process.argv.slice(2)
 const read=f=>JSON.parse(readFileSync(f,'utf8'))
 const data=src?read(src):{batch:'third',calls:frozen.calls,held:frozen.held}
 console.log(JSON.stringify(closing(data,file,mode,auth?read(auth):undefined),null,2))
}
