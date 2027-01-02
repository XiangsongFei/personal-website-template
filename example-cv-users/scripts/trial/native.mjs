// Offline plan by default. Only a local authorized operator may open the visible
// login window. No credential input, organization RPC or model operation here.
import {createHash}from'node:crypto'
import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
import {carry,trialOrg,trialName,validateTrial,planStamp}from'../../lib/recruitment-review/trial.mjs'

const assert=(v,msg)=>{if(!v)throw Error(msg)}
const digest=p=>createHash('sha256').update(JSON.stringify(planStamp(p))).digest('hex')
const slots=[
 ['RecoveryState','USERS_RECOVERY_STATE'],
 ['PortfolioGrants','ECV_GALLERY_STATE'],
 ['EnterpriseMaterialTrial','ECV_REVIEW_STATE'],
 ['CompanySite','ECV_COMPANY_STORE'],
 ['CompanyAddress','ECV_COMPANY_ADDRESSES'],
]
const tagOK=x=>typeof x==='string'&&/^[a-z0-9-]{1,60}$/.test(x)
const exact=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&
 Object.keys(row).length===keys.length&&keys.every(k=>Object.hasOwn(row,k))

// A pin is a separate, previously approved record. Supplying one selects
// preservation only, even if both lists of observed objects are truncated.
export function migration({name,migrations,durable_objects,tag,exports:declarations},pin){
 assert(typeof name==='string'&&/^[a-z0-9-]{3,62}$/.test(name)&&tagOK(tag),'TARGET')
 assert(declarations===undefined||exact(declarations,[]),'MIXED_LIFECYCLE')
 const bindings=durable_objects?.bindings
 assert(exact(durable_objects,['bindings'])&&Array.isArray(bindings)&&Array.isArray(migrations),'PROJECT_HISTORY')
 const full=pin!==undefined||bindings.length>3||migrations.length>3
 let layout
 if(full){
  assert(exact(pin,['name','galleryTag','trialTag','companyTags'])&&pin.name===name&&
   pin.trialTag===tag&&tagOK(pin.galleryTag)&&Array.isArray(pin.companyTags)&&
   [1,2].includes(pin.companyTags.length)&&pin.companyTags.every(tagOK),'HISTORY_REQUIRED')
  layout=[[0],[1],[2],...(pin.companyTags.length===1?[[3,4]]:[[3],[4]])]
  const tags=['users-v1',pin.galleryTag,pin.trialTag,...pin.companyTags]
  assert(tags.length===migrations.length&&tags.every((v,i)=>migrations[i]?.tag===v),'TAG_CONFLICT')
 }else{
  const hasGallery=migrations[1]?.new_sqlite_classes?.[0]==='PortfolioGrants'
  layout=(hasGallery?[[0],[1],[2]]:[[0],[2]]).slice(0,migrations.length)
 }
 const order=layout.flat(),tags=new Set()
 assert(order.length>0&&bindings.length===order.length&&migrations.length===layout.length,'PROJECT_HISTORY')
 for(const [i,list]of layout.entries()){
  const m=migrations[i]
  assert(exact(m,['tag','new_sqlite_classes'])&&tagOK(m.tag)&&!tags.has(m.tag)&&
   (i!==0?m.tag!=='users-v1':m.tag==='users-v1')&&Array.isArray(m.new_sqlite_classes)&&
   m.new_sqlite_classes.length===list.length&&
   list.every((slot,j)=>m.new_sqlite_classes[j]===slots[slot][0]),'PROJECT_HISTORY')
  assert(list.includes(2)===(m.tag===tag),'TAG_CONFLICT')
  tags.add(m.tag)
 }
 for(const [i,slot]of order.entries()){
  const b=bindings[i]
  assert(exact(b,['name','class_name'])&&b.class_name===slots[slot][0]&&b.name===slots[slot][1],'PROJECT_HISTORY')
 }
 const installed=order.includes(2)
 return {name,fragmentOnly:true,remote:false,
  addBindings:installed?[]:[{name:'ECV_REVIEW_STATE',class_name:'EnterpriseMaterialTrial'}],
  appendMigrations:installed?[]:[{tag,new_sqlite_classes:['EnterpriseMaterialTrial']}],
  preserve:order.map(i=>slots[i][0]),activation:false}
}
export async function decide(api,p,action,confirmation){
 const current=await api({op:'trialReview',org:trialOrg,action:'status'})
 assert(current.org===trialOrg&&current.stamp===digest(p)&&current.synthetic===true&&current.certified===false,'WRONG_PLAN')
 if(action==='status')return current
 assert(confirmation===action+'@'+current.version+'@'+current.stamp,'CHECK_LATEST_VERSION')
 const ownerAction=action==='submit'||action==='revokeReviewer'
 const role=ownerAction?'owner':p.simulatedReviewer?'simulation_review':'review'
 assert(validateTrial(p)&&current.role===role&&current.mode===p.mode&&
  (['submit','grant','decline','stop'].includes(action)||action==='revokeReviewer'&&p.simulatedReviewer),'ROLE')
 const next=await api({op:'trialReview',org:trialOrg,action,confirmed:true,expected:current.version,stamp:current.stamp})
 const intended={submit:'submitted',grant:'test_only',decline:'declined',stop:'stopped',revokeReviewer:'revoked'}
 assert(next.state===intended[action]&&next.version===current.version+1&&next.stamp===current.stamp&&next.org===trialOrg&&
  next.certified===false&&next.synthetic===true,'CHECK_RECEIPT')
 if(p.simulatedReviewer){
  const receipt=next.receipt
  assert(receipt?.id&&receipt.mode==='simulated'&&receipt.action===action&&
   receipt.state===intended[action]&&receipt.org===trialOrg&&receipt.certified===false&&
   receipt.stamp===current.stamp&&receipt.version===next.version&&receipt.id!==current.receipt?.id,'CHECK_SIMULATED_RECEIPT')
 }
 // Never resend a decision after an ambiguous result. Both provider and
 // simulated plans need an independent read of the persisted decision.
 const latest=await api({op:'trialReview',org:trialOrg,action:'status'})
 assert(latest.stamp===next.stamp&&latest.version===next.version&&latest.state===next.state&&
   latest.org===trialOrg&&latest.role===role&&latest.mode===p.mode&&latest.synthetic===true&&latest.certified===false&&
   (!p.simulatedReviewer||latest.receipt?.id===next.receipt?.id),'CHECK_DECISION_READBACK')
 return next
}
async function main(){
 const [action='plan',file,confirmation]=process.argv.slice(2)
 if(action==='plan'&&!file){
  console.log(JSON.stringify({org:trialOrg,name:trialName,carry,active:false,remote:false}))
  return
 }
 const cfg=JSON.parse(readFileSync(file,'utf8'))
 const reference=process.env.ECV_TRIAL_HISTORY_PIN
 const pin=reference===undefined?undefined:JSON.parse(readFileSync(reference,'utf8'))
 if(action==='inspect-history'){
  assert(pin!==undefined&&exact(cfg,['name','tag','durable_objects','migrations']),'PROJECTION_REQUIRED')
  const change=migration(cfg,pin)
  console.log(JSON.stringify({preserve:change.preserve,append:change.appendMigrations.length,
   bind:change.addBindings.length,activation:false,remote:false},null,2))
  return
 }
 const p=cfg.plan
 assert(validateTrial(p)&&p.until>Date.now(),'PLAN')
 const change=migration(cfg,pin)
 if(action==='plan'){
  console.log(JSON.stringify({change,stamp:digest(p),carry,mode:p.mode,hold:p.hold,cap:p.cap,requests:p.requests,
   ...(p.simulatedReviewer?{review:'simulation_review',reviewUntil:p.simulatedReviewer.expiresAt,scopeCheckRequired:true}:{})},null,2))
  return
 }
 const origin='https://admin.example-cv.com'
 assert(!change.appendMigrations.length&&cfg.operatorConfirmed===true&&cfg.origin===origin&&
  ['status','submit','grant','decline','stop','revokeReviewer'].includes(action),'OPERATOR_ONLY')
 const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')
 const browser=await chromium.launch({headless:false})
 try{
  const page=await browser.newPage()
  await page.goto(origin+'/login')
  console.error('Sign in locally. The owner submits or revokes the appointment. A separate reviewer decides.')
  await page.waitForURL(u=>u.origin===origin&&u.pathname.startsWith('/dashboard'),{timeout:180000})
  const api=cmd=>page.evaluate(async({origin,cmd})=>{
   if(location.origin!==origin)throw Error('ORIGIN')
   const head=await fetch('/dashboard/editor',{method:'HEAD',redirect:'error',cache:'no-store'})
   const scope=head.headers.get('X-Workspace-Draft-Scope')
   if(!scope||!head.ok)throw Error('SCOPE')
   const result=await fetch('/api/recruitment',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
    headers:{'X-Workspace-Draft-Scope':scope,'Content-Type':'application/json'},body:JSON.stringify(cmd)})
   if(!result.ok)throw Error('REVIEW_'+result.status)
   return result.json()
  },{origin,cmd})
  const {role,state,stamp,version,until,usage,mode,reviewUntil,receipt}=await decide(api,p,action,confirmation)
  console.log(JSON.stringify({role,state,stamp,version,until,usage,mode,reviewUntil,receipt,certified:false}))
 }finally{await browser.close()}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main()
