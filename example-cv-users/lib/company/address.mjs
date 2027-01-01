// One private authority per platform-owned company label. Never key this by
// an employee identity. The authority stays outside draft and media restores.
import {createHash}from'node:crypto'
import {lifecycle,ordinaryLabel}from'../publication/address-lifecycle.ts'
import {matchId}from'./model.ts'

export const addressRoom=slug=>'company-address/v1/'+slug
export const nativeDirectory=env=>env.ECV_COMPANY_ADDRESS_MODE==='controlled-v1'&&
 typeof env.ECV_COMPANY_ADDRESSES?.getByName==='function'&&env.ECV_COMPANY_REGISTRY===undefined

// A short, separate operator confirmation. No job is pulled from a private list.
// Suspension and expiry are checked on each read and before returning an image.
export function currentGate(env,org,slug,epoch,now){
 if(!nativeDirectory(env)||!ordinaryLabel(slug)||!matchId(org)||!Number.isSafeInteger(epoch)||epoch<=0||
    typeof env.ECV_COMPANY_APPROVALS!=='string'||env.ECV_COMPANY_APPROVALS.length>64000)return
 let rows
 try{rows=JSON.parse(env.ECV_COMPANY_APPROVALS)}
 catch(error){if(error instanceof SyntaxError)return;throw error}
 if(!Array.isArray(rows)||rows.length>64||new Set(rows.map(x=>x?.org)).size!==rows.length||
    new Set(rows.map(x=>x?.slug)).size!==rows.length)return
 const row=rows.find(r=>r?.org===org&&r.slug===slug&&r.epoch===epoch)
 if(!row||row.confirmed!==true||row.active!==true||!Number.isSafeInteger(row.issuedAt)||row.issuedAt>now||
    !Number.isSafeInteger(row.validUntil)||row.validUntil<=now||row.validUntil-row.issuedAt>86400000)return
 return row
}

export function addressStore(storage,clock=Date.now){
 const sql=(q,...args)=>storage.sql.exec(q,...args).toArray()
 sql('CREATE TABLE IF NOT EXISTS website_address(k INTEGER PRIMARY KEY,body TEXT NOT NULL)')
 sql('CREATE TABLE IF NOT EXISTS website_address_log(request TEXT PRIMARY KEY,signature TEXT NOT NULL,revision INTEGER NOT NULL)')
 function run(g,cmd){
  return storage.transactionSync(()=>{
   const now=clock()
   if(!g||!ordinaryLabel(g.slug)||!matchId(g.org)||g.confirmed!==true||g.active!==true||
    !Number.isSafeInteger(g.validUntil)||g.validUntil<=now)throw Error('INACTIVE_ADDRESS')
   const stored=sql('SELECT body FROM website_address WHERE k=1')[0]
   const data=stored?JSON.parse(stored.body):{lease:g.epoch,last:0,record:{slug:g.slug,org:g.org,
     epoch:g.epoch,revision:1,until:null,state:'held',publicationId:null}}
   const r=data.record
   if(r.slug!==g.slug||data.lease!==g.epoch||r.org!==g.org)throw Error('LEASE_MISMATCH')
   function view(){
    const v=data.record
    return {org:g.org,slug:g.slug,epoch:g.epoch,floor:data.last,applied:data.applied,revision:v.revision,state:v.state,until:v.until,
     days:v.until===null?null:Math.max(0,Math.ceil((v.until-now)/86400000)),
     active:v.state==='published',confirmed:true,validUntil:g.validUntil,
     publicationId:v.publicationId,jobs:v.state==='published'?g.jobs:[]}
   }
   if(!cmd)return view()
   const {request,version,action,publicationId}=cmd
   if(!matchId(request)||!Number.isSafeInteger(version)||version<1||
      !['publish','withdraw','release','cancel','restrict'].includes(action))throw Error('ADDRESS_CHANGE')
   const sig=createHash('sha256').update(JSON.stringify([g.org,g.slug,g.epoch,version,action,publicationId])).digest('hex')
   const prior=sql('SELECT * FROM website_address_log WHERE request=?',request)[0]
   if(prior){
    if(prior.signature!==sig||prior.revision!==r.revision)throw Error('STALE_ADDRESS')
    return view()
   }
   if(version<=data.last)throw Error('STALE_ADDRESS')
   if(action==='restrict'){
    if(!publicationId||publicationId!==r.publicationId||r.state!=='published')throw Error('STALE_ADDRESS')
    data.record={...r,revision:r.revision+1}
   }else{
    data.record=lifecycle(r,{expected:r.revision,epoch:r.epoch,slug:g.slug,org:g.org,action,publicationId,accept:true},now)
   }
   data.applied=request
   data.last=version
   sql('INSERT INTO website_address_log VALUES(?,?,?)',request,sig,data.record.revision)
   sql('INSERT OR REPLACE INTO website_address VALUES(1,?)',JSON.stringify(data))
   return view()
  })
 }
 return run
}
