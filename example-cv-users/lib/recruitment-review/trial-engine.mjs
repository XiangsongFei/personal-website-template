// Synchronous SQLite transactions only. All awaits sit outside transactions.
// The caller supplies authenticated identity, never a client-provided basis.
import {createHash,randomUUID} from 'node:crypto'
import {changedClaim,context,draftTransition,requireValue as need,reviewedOutput,status} from './workspace-core.mjs'
import {carry,jobs,planStamp,roleOf,sample,trialName,trialOrg,validateTrial} from './trial.mjs'
import {compact,decode,edition} from './interview-wire.mjs'
import {validateMaterial} from './workspace-gateway.mjs'
import {ledger,allocation,allowsDraft,allowedSynthetic,providerSlot} from './provider-batch.mjs'
import {serialize,receive} from './responses-wire.mjs'

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const subjects=jobs.map(({id,revision,title})=>({id,revision,title}))
const card={id:sample.id,revision:sample.revision,contact:sample.contact}
const rejected=reason=>({status:422,body:{unavailable:true,code:reason==='OUTPUT_TRUNCATED'?'OUTPUT_TRUNCATED':'NO_USABLE_OUTPUT',retry:false}})
const stop=code=>({status:code,body:{unavailable:true}})

export function createTrialStore(storage){
 const sql=(query,...args)=>storage.sql.exec(query,...args).toArray()
 const one=(...args)=>sql(...args)[0]
 const atomic=fn=>storage.transactionSync(fn)
 atomic(()=>{
  sql('CREATE TABLE IF NOT EXISTS decisions(version INTEGER PRIMARY KEY, stamp TEXT, state TEXT, actor TEXT, at INTEGER)')
  sql(`CREATE TABLE IF NOT EXISTS simulation_decisions(
   version INTEGER PRIMARY KEY, stamp TEXT NOT NULL, state TEXT NOT NULL, actor TEXT NOT NULL,
   at INTEGER NOT NULL, appointment TEXT NOT NULL, action TEXT NOT NULL, receipt TEXT NOT NULL UNIQUE)`)
  sql('CREATE TABLE IF NOT EXISTS provider_decisions(version INTEGER PRIMARY KEY, stamp TEXT NOT NULL,state TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL)')
  sql('CREATE TABLE IF NOT EXISTS provider_allocation(slot INTEGER PRIMARY KEY CHECK(slot=1), batch TEXT NOT NULL, terms TEXT NOT NULL)')
  sql(`CREATE TABLE IF NOT EXISTS provider_attempts(
    attempt TEXT PRIMARY KEY,batch TEXT NOT NULL,model TEXT NOT NULL,price_id TEXT NOT NULL,
    input_rate INTEGER NOT NULL,output_rate INTEGER NOT NULL,hold INTEGER NOT NULL,stamp TEXT NOT NULL)`)
  sql('CREATE TABLE IF NOT EXISTS budgets(mode TEXT PRIMARY KEY, terms TEXT)')
  sql('CREATE TABLE IF NOT EXISTS calls(request TEXT PRIMARY KEY, mode TEXT, actor TEXT, task TEXT, signature TEXT, attempt TEXT UNIQUE, hold INTEGER, state TEXT, at INTEGER, observation TEXT, proposal TEXT)')
  sql('CREATE TABLE IF NOT EXISTS drafts(pin TEXT, version INTEGER, request TEXT UNIQUE, signature TEXT, doc TEXT, PRIMARY KEY(pin,version))')
  sql('CREATE TABLE IF NOT EXISTS prior(batch TEXT PRIMARY KEY,calls INTEGER,held INTEGER)')
  sql('INSERT OR IGNORE INTO prior VALUES(?,?,?)',carry.batch,carry.calls,carry.heldNanoUSD)
 })
 const latest=pin=>JSON.parse(one('SELECT doc FROM drafts WHERE pin=? ORDER BY version DESC LIMIT 1',pin)?.doc??'{"version":0,"text":"","adopted":false}')
 // Separate sequences prevent a simulation vote from authorizing a formal plan.
 const decision=p=>(p.providerBatch?one('SELECT * FROM provider_decisions ORDER BY version DESC LIMIT 1'):p.simulatedReviewer
  ?one('SELECT * FROM simulation_decisions ORDER BY version DESC LIMIT 1')
  :one('SELECT * FROM decisions ORDER BY version DESC LIMIT 1'))??{version:0}
 const revoked=r=>one("SELECT 1 FROM simulation_decisions WHERE appointment=? AND action='revokeReviewer'",r.appointment)
 const live=p=>Date.now()<p.until&&(!p.simulatedReviewer||
   (Date.now()<p.simulatedReviewer.expiresAt&&!revoked(p.simulatedReviewer)))
 const usage=(mode,actor)=>one('SELECT count(*) calls,coalesce(sum(hold),0) outstanding FROM calls WHERE mode=? AND (? IS NULL OR actor=?)',mode,actor,actor)
 const observations=()=>one(`SELECT
  coalesce(sum(CASE WHEN state='unknown' THEN 1 ELSE 0 END),0) AS unknown,
  coalesce(sum(CASE WHEN state='reserved' THEN 1 ELSE 0 END),0) AS pending,
  coalesce(sum(CASE WHEN state='stale' THEN 1 ELSE 0 END),0) AS stale,
  coalesce(sum(CASE WHEN state='invalid' THEN 1 ELSE 0 END),0) AS invalid,
  coalesce(sum(CASE WHEN state='ready' THEN 1 ELSE 0 END),0) AS ready,
  coalesce(sum(json_extract(observation,'$.estimate')),0) AS estimated,
  coalesce(sum(json_extract(observation,'$.input')),0) AS inputTokens,
  coalesce(sum(json_extract(observation,'$.output')),0) AS outputTokens,
  coalesce(max(json_extract(observation,'$.estimate')>hold),0) AS overrun
  FROM calls WHERE mode=?`,providerSlot)
 const pending=()=>({status:503,body:{unavailable:true}})
 function control(p,actor,cmd){
  const who=roleOf(p,actor),stamp=digest(planStamp(p)),r=p.simulatedReviewer
  const revoke=cmd.action==='revokeReviewer'
  const ownerControl=r&&who==='owner'&&(revoke||cmd.action==='status')
  need(who&&Date.now()<p.until&&(ownerControl||live(p)),'DENIED')
  const allowedAction=revoke?ownerControl:['status','submit','grant','decline','stop'].includes(cmd.action)
  if(!allowedAction||
   Object.keys(cmd).some(k=>!['op','org','action','expected','confirmed','stamp'].includes(k)))return stop(400)
  return atomic(()=>{
   const batch=p.providerBatch
   if(batch){
    const anchor=one('SELECT * FROM provider_allocation WHERE slot=1')
    if(anchor)need(anchor.batch===batch.batchId&&anchor.terms===digest(allocation(p)),'DENIED')
    else need(cmd.action==='status'||cmd.action==='submit','DENIED')
   }
   let last=decision(p)
   let state=last.stamp===stamp?last.state:'unreviewed',version=last.version
   if(cmd.action!=='status'){
    need(cmd.confirmed===true&&cmd.stamp===stamp,'CONFIRM')
    need(cmd.expected===version,'STALE')
    if(revoke){
     need(ownerControl&&!revoked(r),'DENIED')
     state='revoked'
    }else if(cmd.action==='submit'){
     need(who==='owner'&&['unreviewed','declined','stopped'].includes(state),'DENIED')
     state='submitted'
    }else{
     need(who===(r?'simulation_review':'review'),'DENIED')
     if(cmd.action==='stop'){
      need(state==='test_only','STALE')
      state='stopped'
     }else{
      need(state==='submitted'&&last.actor===p.owner,r?'STALE':'DENIED')
      state=cmd.action==='grant'?'test_only':'declined'
     }
    }
    if(r){
     sql('INSERT INTO simulation_decisions VALUES(?,?,?,?,?,?,?,?)',
       ++version,stamp,state,actor,Date.now(),r.appointment,cmd.action,randomUUID())
     last=decision(p)
    }else if(batch){
     sql('INSERT OR IGNORE INTO provider_allocation VALUES(1,?,?)',batch.batchId,digest(allocation(p)))
     sql('INSERT INTO provider_decisions VALUES(?,?,?,?,?)',++version,stamp,state,actor,Date.now())
    }else sql('INSERT INTO decisions VALUES(?,?,?,?,?)',++version,stamp,state,actor,Date.now())
   }
   const receipt=r&&last.stamp===stamp?{
    id:last.receipt,org:trialOrg,version,stamp,action:last.action,at:last.at,
    mode:'simulated',state:last.state,certified:false
   }:undefined
   if(r&&!live(p))state=revoked(r)?'revoked':'expired'
   const info={org:trialOrg,name:trialName,certified:false,synthetic:true,state,version,stamp,
    role:who,mode:p.mode,until:p.until,...(r?{reviewUntil:r.expiresAt,receipt}:{})}
   if(who==='simulation_review')return {status:200,body:info}
   return {status:200,body:{...info,requests:p.requests,cap:p.cap,hold:p.hold,
    ...(who==='review'?{usage:{...usage(ledger(p),null),...(batch?observations():{})},prior:carry}:{}),
    ...(state==='test_only'&&who!=='review'?{jobs:subjects,card}:{})}}
  })
 }
 function authority(p,actor,version){
  const state=decision(p),role=roleOf(p,actor)
  need(state.state==='test_only'&&state.stamp===digest(planStamp(p))&&state.version===version&&
   live(p)&&['owner','hr'].includes(role),'DENIED')
  return {org:trialOrg,actor,role,member:actor,organizationRevision:version,
   ...(p.providerBatch?{providerBatch:p.providerBatch.batchId}:{}),
   ...(p.simulatedReviewer?{testAppointment:p.simulatedReviewer.appointment}:{})}
 }
 function materialBasis(p,actor,cmd,stages){
  const basis=authority(p,actor,decision(p).version)
  if(cmd.draftJob)basis.draftJob=cmd.draftJob
  if(cmd.job!==undefined){
   const j=jobs.find(x=>x.id===cmd.job)
   need(j&&j.revision===cmd.version,'STALE')
   basis.job={id:j.id,version:j.revision,title:j.title,spec:j.spec}
  }
  if(cmd.card!==undefined){
   need(cmd.card===card.id&&cmd.consent===card.revision,'DENIED')
   if(cmd.task==='INVITATION_DRAFT'){
    need(stages.includes(10)&&sample.contact,'DENIED')
    basis.company=trialName
   }
   basis.profile={id:card.id,revision:card.revision,projects:sample.projects,experience:sample.experience,
    ...(cmd.task==='AUTHORIZED_PROFILE_SUMMARY'?{education:sample.education,skills:sample.skills}:{})}
  }
  return basis
 }
 function answer(pin,proposal){
  const row=one('SELECT proposal FROM calls WHERE request=? AND state=?',proposal,'ready')
  need(row?.proposal,'SOURCE')
  const r=JSON.parse(row.proposal)
  need(r.pin===pin,'DENIED')
  return r.value
 }
 function persist(cmd,pin,ctx){
  const {action,request,expected,proposal,text,confirmed}=cmd
  const signature=digest([pin,action,expected,proposal,text,confirmed])
  const current=latest(pin)
  need(!one('SELECT 1 FROM calls WHERE request=?',request),'REQUEST_CONFLICT')
  const prior=one('SELECT * FROM drafts WHERE request=?',request)
  if(prior){
   need(prior.signature===signature&&prior.version===current.version,'STALE')
   return current
  }
  need(expected===current.version,'STALE')
  const original=answer(pin,action==='undo'?current.proposal:proposal)
  const doc=draftTransition(cmd,current,original,ctx)
  sql('INSERT INTO drafts VALUES(?,?,?,?,?)',pin,doc.version,request,signature,JSON.stringify(doc))
  return doc
 }
 function reserve(p,cmd,pin,ctx){
  const {request,expected,basis:{actor},task}=cmd
  const signature=digest([pin,expected,ctx])
  need(latest(pin).version===expected,'STALE')
  need(!one('SELECT 1 FROM drafts WHERE request=?',request),'REQUEST_CONFLICT')
  const prior=one('SELECT signature,state,observation FROM calls WHERE request=?',request)
  if(prior){
   need(prior.signature===signature,'REQUEST_CONFLICT')
   if(prior.state==='invalid'){
    const reason=JSON.parse(prior.observation)?.reason
    if(reason)return {reason}
   }
   return prior.state==='ready'?{replay:answer(pin,request)}:{blocked:true}
  }
  const frozen=one('SELECT * FROM prior WHERE batch=?',carry.batch)
  need(frozen?.calls===carry.calls&&frozen.held===carry.heldNanoUSD,'LIMIT')
  const mode=ledger(p)
  const terms=digest(p.providerBatch?allocation(p):[p.requests,p.cap,p.hold,p.funding,p.rate])
  if(p.providerBatch){
   need(one('SELECT terms FROM provider_allocation WHERE slot=1')?.terms===terms,'DENIED')
   need(!observations().overrun,'LIMIT')
  }
  sql('INSERT OR IGNORE INTO budgets VALUES(?,?)',mode,terms)
  need(one('SELECT terms FROM budgets WHERE mode=?',mode).terms===terms,'LIMIT')
  const used=usage(mode,null)
  need(used.calls<p.requests&&used.outstanding<=p.cap-p.hold,'LIMIT')
  const attempt=crypto.randomUUID()
  sql('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)',request,mode,actor,task,signature,attempt,p.hold,'reserved',Date.now())
  if(p.providerBatch)sql('INSERT INTO provider_attempts VALUES(?,?,?,?,?,?,?,?)',
    attempt,p.providerBatch.batchId,p.rate.model,p.rate.priceId,p.rate.inputRate,p.rate.outputRate,p.hold,digest(planStamp(p)))
  return {attempt}
 }
 function present(p,cmd,pin,ctx,row){
  const proposal=row.proposal?answer(pin,row.proposal):{}
  const history=sql('SELECT doc FROM drafts WHERE pin=? AND version<? ORDER BY version DESC LIMIT 5',pin,row.version)
   .map(({doc})=>{
    const {text,version,proposal}=JSON.parse(doc)
    const old=answer(pin,proposal)
    return {text,version,proposal,brief:old.brief,replaceField:old.replaceField,source:old.source}
   })
  const issues=new Set(row.editIssues??[])
  if(proposal.suggestion&&row.text&&changedClaim(proposal,row.text,ctx))issues.add('CLAIM_CHANGED')
  return {status:200,approval:cmd.basis.organizationRevision,body:{...proposal,...row,action:cmd.action,request:cmd.request,history,editIssues:[...issues],
   ...(cmd.basis.draftJob&&allowsDraft(p,cmd.basis.actor)?{interactive:true}:{}),
   source:proposal.source??ctx.source,usage:usage(ledger(p),cmd.basis.actor),mode:p.mode}}
 }
 async function handle(p,actor,input,stages,provider){
  if(Object.hasOwn(p,'simulatedReviewer')||Object.hasOwn(p,'providerBatch')||Object.hasOwn(p,'providerReview'))need(validateTrial(p),'DENIED')
  need(input.org===trialOrg&&stages.includes(9)&&stages.includes(11),'DENIED')
  if(input.op==='trialReview')return control(p,actor,input)
  need(input.op==='reviewMaterial','DENIED')
  const error=validateMaterial(actor,input)
  if(error)return stop(error)
  need(allowedSynthetic(p,input,actor),'DENIED')
  const basis=materialBasis(p,actor,input,stages)
  const cmd={...input,basis}
  const {request,task,action,language,expected}=cmd
  const pin=digest([basis,task,language])
  const ctx=context(cmd,pin,true)
  if(action!=='generate')return atomic(()=>present(p,cmd,pin,ctx,action==='load'?latest(pin):persist(cmd,pin,ctx)))
  const body=p.mode==='provider'?serialize(ctx,p.rate):null
  const ticket=atomic(()=>reserve(p,cmd,pin,ctx))
  if(ticket.reason)return rejected(ticket.reason)
  if(ticket.blocked)return pending()
  if(ticket.replay)return present(p,cmd,pin,ctx,{version:expected,...ticket.replay})
  // Flush reservation before leaving the isolate. A lost response remains
  // occupied; a repeated request will not contact the provider again.
  await storage.sync()
  const current=()=>authority(p,actor,basis.organizationRevision)
  const record=(state,info=null)=>sql('UPDATE calls SET state=?,observation=? WHERE request=?',state,JSON.stringify(info),request)
  try{current()}
  catch(error){record('stale');throw error}
  let output,observation
  try{
   if(p.mode==='provider'){
    const reply=await provider(body,ticket.attempt)
    const {text,...info}=await receive(reply,p.rate)
    observation={...info,...(compact(ctx,p.rate)?{wire:edition}:{}),model:p.rate.model,priceId:p.rate.priceId,elapsed:Date.now()-one('SELECT at FROM calls WHERE request=?',request).at}
    if(!info.usable||info.estimate>p.hold)throw Error('FORMAT')
    output=decode(text,ctx,p.rate)
   }else output=simulation(ctx)
  }catch(error){
   record(observation?'invalid':'unknown',observation)
   if(observation?.reason){
    await storage.sync()
    return rejected(observation.reason)
   }
   throw Error(observation?'FORMAT':'UNKNOWN',{cause:error})
  }
  let value
  try{
   value=reviewedOutput(ctx,output,cmd)
   need(JSON.stringify(value).length<120000,'FORMAT')
  }catch(error){
   record('invalid',observation)
   throw Error('FORMAT',{cause:error})
  }
  return atomic(()=>{
   if(decision(p).version!==basis.organizationRevision||!live(p)||latest(pin).version!==expected){
    record('stale',observation)
    return stop(409)
   }
   current()
   record('ready',observation)
   sql('UPDATE calls SET proposal=? WHERE request=?',JSON.stringify({pin,value}),request)
   return present(p,cmd,pin,ctx,{version:expected,...value})
  })
 }
 return async(...args)=>{
  try{return await handle(...args)}
  catch(error){return stop(status[error.message]??503)}
 }
}

// Non-billable echo to rehearse the app contract. Never label it as model output.
function simulation({source,task,contract,revision}){
 return {task,contract,revision,conflicts:[],review:[],
  facts:source.map(s=>({source:s.id,span:s.text,field:'OTHER',kind:'BACKGROUND'})),
  nodes:source.map((_,i)=>({op:'ATOM',args:[i],n:0})),roots:source.map((_,i)=>i),
  draft:source.map(s=>({sources:[s.id],text:s.text}))}
}
