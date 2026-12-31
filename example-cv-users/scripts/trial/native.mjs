// Offline plan by default. Only a local authorized operator may open the visible
// login window. No credential input, organization RPC or model operation here.
import {createHash}from'node:crypto'
import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
import {carry,trialOrg,trialName,validateTrial,planStamp}from'../../lib/recruitment-review/trial.mjs'

const assert=(v,msg)=>{if(!v)throw Error(msg)}
const digest=p=>createHash('sha256').update(JSON.stringify(planStamp(p))).digest('hex')
export function migration({name,migrations,durable_objects,tag,exports:declarations}){
 assert(typeof name==='string'&&/^[a-z0-9-]{3,62}$/.test(name)&&typeof tag==='string'&&/^[a-z0-9-]{1,60}$/.test(tag),'TARGET')
 assert(!declarations||!Object.keys(declarations).length,'MIXED_LIFECYCLE')
 const bindings=durable_objects?.bindings
 assert(Array.isArray(bindings)&&Array.isArray(migrations)&&bindings.length===migrations.length,'PROJECT_HISTORY')
 const known={RecoveryState:'USERS_RECOVERY_STATE',PortfolioGrants:'ECV_GALLERY_STATE',EnterpriseMaterialTrial:'ECV_REVIEW_STATE'}
 const seen=new Set(),tags=new Set()
 for(const [i,m]of migrations.entries()){
  const cls=m.new_sqlite_classes?.[0]
  assert(Object.keys(m).length===2&&Array.isArray(m.new_sqlite_classes)&&m.new_sqlite_classes.length===1&&
   Object.hasOwn(known,cls)&&!seen.has(cls)&&typeof m.tag==='string'&&m.tag&&!tags.has(m.tag)&&
   bindings.some(x=>Object.keys(x).length===2&&x.name===known[cls]&&x.class_name===cls)&&
   (i>0||cls==='RecoveryState'&&m.tag==='users-v1'),'PROJECT_HISTORY')
  assert((cls==='EnterpriseMaterialTrial')===(m.tag===tag),'TAG_CONFLICT')
  seen.add(cls);tags.add(m.tag)
 }
 assert(seen.has('RecoveryState'),'MISSING_RECOVERY')
 const installed=seen.has('EnterpriseMaterialTrial')
 return {name,fragmentOnly:true,remote:false,
  addBindings:installed?[]:[{name:'ECV_REVIEW_STATE',class_name:'EnterpriseMaterialTrial'}],
  appendMigrations:installed?[]:[{tag,new_sqlite_classes:['EnterpriseMaterialTrial']}],
  preserve:[...seen],activation:false}
}
export async function decide(api,p,action,confirmation){
 const current=await api({op:'trialReview',org:trialOrg,action:'status'})
 assert(current.org===trialOrg&&current.stamp===digest(p)&&current.synthetic===true&&current.certified===false,'WRONG_PLAN')
 if(action==='status')return current
 assert(confirmation===action+'@'+current.version+'@'+current.stamp,'CHECK_LATEST_VERSION')
 assert(current.role===(action==='submit'?'owner':'review')&&['submit','grant','decline','stop'].includes(action),'ROLE')
 const next=await api({op:'trialReview',org:trialOrg,action,confirmed:true,expected:current.version,stamp:current.stamp})
 const intended={submit:'submitted',grant:'test_only',decline:'declined',stop:'stopped'}
 assert(next.state===intended[action]&&next.version===current.version+1&&next.stamp===current.stamp&&next.org===trialOrg&&
  next.certified===false&&next.synthetic===true,'CHECK_RECEIPT')
 return next
}
async function main(){
 const [action='plan',file,confirmation]=process.argv.slice(2)
 if(action==='plan'&&!file){
  console.log(JSON.stringify({org:trialOrg,name:trialName,carry,active:false,remote:false}))
  return
 }
 const cfg=JSON.parse(readFileSync(file,'utf8'))
 const p=cfg.plan
 assert(validateTrial(p)&&p.until>Date.now(),'PLAN')
 const change=migration(cfg)
 if(action==='plan'){
  console.log(JSON.stringify({change,stamp:digest(p),carry,mode:p.mode,hold:p.hold,cap:p.cap,requests:p.requests},null,2))
  return
 }
 const origin='https://admin.example-cv.com'
 assert(!change.appendMigrations.length&&cfg.operatorConfirmed===true&&cfg.origin===origin&&
  ['status','submit','grant','decline','stop'].includes(action),'OPERATOR_ONLY')
 const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')
 const browser=await chromium.launch({headless:false})
 try{
  const page=await browser.newPage()
  await page.goto(origin+'/login')
  console.error('Sign in locally. Use the dedicated owner for submission or the independent reviewer for a decision.')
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
  const {role,state,stamp,version,until,usage,mode}=await decide(api,p,action,confirmation)
  console.log(JSON.stringify({role,state,stamp,version,until,usage,mode,certified:false}))
 }finally{await browser.close()}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main()
