// Offline host tool. Monetary values are integer nano-USD. Never contacts a provider.
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,realpathSync}from'node:fs'
import {fileURLToPath}from'node:url'
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const int=n=>Number.isSafeInteger(n)&&n>=0
const id=x=>typeof x==='string'&&/^[a-z0-9_.:-]{1,180}$/i.test(x)
const check=(v,code='INVALID_LEDGER')=>{if(!v)throw Error(code)}
const cap=3000000000

// Old two-book trial. A matching amount, task or business request alone is
// not evidence that two lines are one provider attempt.
export function compare(input){
 const {batch,api,workspace,calls,apiHeld,workspaceHeld}=input
 check(id(batch)&&[apiHeld,workspaceHeld,calls].every(int)&&int(apiHeld+workspaceHeld))
 const before=apiHeld+workspaceHeld
 const result={batch,calls,before,approvedRelease:0,occupied:before,available:cap-before,
  requestsLeft:100-calls,duplicateCandidates:[],possibleOverlap:0,estimated:null,billed:null}
 if(!Array.isArray(api)||!Array.isArray(workspace))return {...result,status:'DETAIL_REQUIRED'}
 const byAttempt=new Map(),refs=new Map()
 for(const [name,rows,total]of [['api',api,apiHeld],['workspace',workspace,workspaceHeld]]){
  const seen=new Set()
  let subtotal=0
  for(const x of rows){
   check(x.batch===batch&&id(x.attempt)&&id(x.request)&&id(x.org)&&id(x.task)&&id(x.model)&&id(x.fingerprint)&&
    int(x.hold)&&x.hold>0&&!seen.has(x.attempt))
   seen.add(x.attempt);subtotal+=x.hold
   if(x.providerRef){
    check(id(x.providerRef)&&(!refs.has(x.providerRef)||refs.get(x.providerRef)===x.attempt),'REF_CONFLICT')
    refs.set(x.providerRef,x.attempt)
   }
   if(name==='api')byAttempt.set(x.attempt,x)
   else if(byAttempt.has(x.attempt)){
    const a=byAttempt.get(x.attempt)
    check(['batch','request','org','task','model','fingerprint'].every(k=>a[k]===x[k])&&
     (!a.providerRef||!x.providerRef||a.providerRef===x.providerRef),'ATTEMPT_CONFLICT')
    if(a.providerRef&&a.providerRef===x.providerRef&&a.state==='observed'&&x.state==='observed'){
     const overlap=Math.min(x.hold,a.hold)
     result.duplicateCandidates.push({attempt:x.attempt,overlap})
     result.possibleOverlap+=overlap
    }
   }
  }
  check(subtotal===total,'INCOMPLETE_TOTAL')
 }
 check(api.length===calls,'INCOMPLETE_CALLS')
 // No adjustments to either historical ledger. Only a trial balance for independent approval.
 return {...result,status:'REVIEW',afterReview:before-result.possibleOverlap}
}
const rows=db=>db.prepare(`SELECT u.org,u.batch,u.request,u.fingerprint,u.task,u.created,u.state,u.hold,u.billed,u.receipt,
 p.attempt,p.model,p.prompt,p.provider_ref,p.state AS observation,p.inputs,p.outputs,p.price_id,p.estimate,p.elapsed
 FROM enterprise_usage u LEFT JOIN provider_observation p ON p.org=u.org AND p.batch=u.batch
 AND p.request=u.request AND p.actor=u.actor AND p.fingerprint=u.fingerprint ORDER BY u.org,u.batch,u.request`).all()
function summary(db){
 const opening=db.prepare('SELECT batch,calls,occupied FROM enterprise_carry WHERE singleton=1').get()
 check(opening,'UNVERIFIED_OPENING')
 const entries=rows(db)
 const count=opening.calls+entries.length
 const occupied=entries.reduce((sum,r)=>sum+(r.billed??r.hold),opening.occupied)
 check(entries.every(x=>x.batch===opening.batch&&int(x.hold)&&x.hold>0)&&int(occupied),'MIXED_LEDGER')
 return {opening,entries,count,occupied,available:cap-occupied,requestsLeft:100-count,
  estimatedKnown:entries.reduce((sum,r)=>sum+(r.estimate??0),0),
  settledKnown:entries.reduce((sum,r)=>sum+(r.billed??0),0),
  unknown:entries.filter(x=>x.billed===null&&!x.provider_ref).length}
}
function assess(db,file,plan){
 const before=summary(db),seen=new Set(),claims=new Set(),changes=[]
 check(plan.batch===before.opening.batch&&Array.isArray(plan.receipts),'BATCH')
 for(const c of plan.receipts){
  check(id(c.org)&&id(c.request)&&id(c.receipt)&&id(c.attempt)&&id(c.providerRef)&&int(c.billed)&&
    c.currency==='USD'&&c.final===true&&c.granularity==='request'&&id(c.evidence),'UNVERIFIED_BILL')
  const r=before.entries.find(v=>v.org===c.org&&v.request===c.request)
  check(r&&r.provider_ref===c.providerRef&&r.attempt===c.attempt&&r.model===c.model&&
   r.fingerprint===c.fingerprint&&['observed','unusable'].includes(r.observation),'UNRECONCILED')
  check(!seen.has(r.attempt)&&!claims.has(c.receipt),'DUPLICATE_PLAN')
  seen.add(r.attempt);claims.add(c.receipt)
  check(c.billed<=r.hold,'INSUFFICIENT_HOLD')
  if(r.billed!==null){
   check(c.billed===r.billed&&c.receipt===r.receipt,'RECEIPT_CONFLICT')
   continue
  }
  check(!before.entries.some(v=>v.receipt===c.receipt),'RECEIPT_IN_USE')
  changes.push({org:r.org,request:r.request,hold:r.hold,previous:r.state,receipt:c.receipt,amount:c.billed,
   evidence:c.evidence,providerRef:r.provider_ref,attempt:r.attempt,release:r.hold-c.billed})
 }
 const after=before.occupied-changes.reduce((sum,x)=>sum+x.release,0)
 return {unknown:before.unknown,planId:sha([realpathSync(file),before,changes]),before,changes,after,delta:after-before.occupied}
}
export function reconcileFile(file,plan,mode='plan',approval){
 const write=mode==='apply'||mode==='rollback'
 check(write||mode==='plan','MODE')
 realpathSync(file)
 const db=new DatabaseSync(file,{readOnly:!write})
 try{
  db.exec('PRAGMA busy_timeout=4000')
  if(!write)return assess(db,file,plan)
  check(approval?.operatorApproved===true&&id(approval.ticket)&&approval.offline===true,'NO_APPROVAL')
  db.exec('BEGIN IMMEDIATE')
  try{
   db.exec('CREATE TABLE IF NOT EXISTS settlement_audit(seq INTEGER PRIMARY KEY, ticket TEXT UNIQUE, action TEXT, target TEXT, detail TEXT, at INTEGER)')
   if(mode==='apply'){
    const p=assess(db,file,plan)
    check(p.planId===approval.planId&&p.changes.length,'STALE_PLAN')
    for(const row of p.changes){
     check(!db.prepare("SELECT 1 FROM settlement_audit WHERE action='apply' AND EXISTS(SELECT 1 FROM json_each(detail) WHERE json_extract(value,'$.receipt')=? AND json_extract(value,'$.attempt')<>?)").get(row.receipt,row.attempt),'RECEIPT_REUSED')
     const set=db.prepare("UPDATE enterprise_usage SET state='completed',billed=?,receipt=? WHERE org=? AND batch=? AND request=? AND billed IS NULL")
     check(set.run(row.amount,row.receipt,row.org,plan.batch,row.request).changes===1)
    }
    db.prepare("INSERT INTO settlement_audit(ticket,action,target,detail,at) VALUES(?,'apply',?,?,?)")
      .run(approval.ticket,p.planId,JSON.stringify(p.changes),Date.now())
   }else{
    const prev=db.prepare('SELECT * FROM settlement_audit ORDER BY seq DESC LIMIT 1').get()
    check(prev?.action==='apply'&&prev.ticket===approval.restoreTicket&&prev.target===approval.planId,'ROLLBACK_ORDER')
    for(const row of JSON.parse(prev.detail)){
     const r=db.prepare('UPDATE enterprise_usage SET state=?,billed=NULL,receipt=NULL WHERE org=? AND batch=? AND request=? AND billed=? AND receipt=?')
     check(r.run(row.previous,row.org,plan.batch,row.request,row.amount,row.receipt).changes===1,'ENTRY_CHANGED')
    }
    db.prepare("INSERT INTO settlement_audit(ticket,action,target,detail,at) VALUES(?,'rollback',?,?,?)")
      .run(approval.ticket,prev.ticket,prev.detail,Date.now())
   }
   // The batch ceiling alone is insufficient after a tenant reuses a settled hold.
   // Check in the same transaction, before either the audit or the balance commits.
   const exceeded=db.prepare(`SELECT 1 FROM enterprise_usage u LEFT JOIN enterprise_budget b
    ON b.org=u.org AND b.batch=u.batch
    GROUP BY u.org,u.batch HAVING b.cap IS NULL OR b.requests IS NULL
     OR SUM(COALESCE(u.billed,u.hold))>b.cap OR COUNT(*)>b.requests LIMIT 1`).get()
   check(!exceeded,'ORG_BUDGET')
   const result=summary(db)
   check(result.available>=0&&result.requestsLeft>=0,'WOULD_EXCEED_CAP')
   db.exec('COMMIT')
   return result
  }catch(error){db.exec('ROLLBACK');throw error}
 }finally{db.close()}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [source,file,mode='plan',approval,confirm]=process.argv.slice(2)
 const data=path=>JSON.parse(readFileSync(path,'utf8'))
 const p=data(source)
 if(!file)console.log(JSON.stringify(compare(p)))
 else{
  if(mode!=='plan')check(confirm===realpathSync(file)+'@'+p.batch,'WRONG_TARGET')
  const out=reconcileFile(file,p,mode,approval?data(approval):null)
  console.log(JSON.stringify(out,null,2))
 }
}
