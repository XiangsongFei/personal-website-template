import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {uuid}from'../../lib/business/protocol.mjs'
export const name='晴港工作室 · 虚构测试企业'
export const positions=[
 {title:'交互原型助理 / Prototype assistant',spec:{skills:['react','sql'],cities:['shanghai'],roles:['frontend'],years:0,type:['full']}},
 {title:'数据记录员 / Data recorder',spec:{skills:['sql','python'],cities:[],roles:['analyst'],years:1,type:['full']}}
]
function need(ok){if(!ok)throw Error('SYNTHETIC_TARGET_CHECK')}
export async function company(api,cfg,action='inspect',confirm){
 const teams=await api({op:'organizations',page:0})
 need(Array.isArray(teams))
 if(action==='inspect')return {organizations:teams.length}
 need(cfg.approved&&uuid(cfg.site)&&cfg.syntheticOnly===true&&confirm===cfg.site+'@'+action)
 if(action==='create'){
  need(teams.length===0&&uuid(cfg.creationRequest))
  const org=await api({op:'createOrg',request:cfg.creationRequest,name})
  need(uuid(org.org))
  return {org:org.org,requiresHumanReview:true}
 }
 const team=teams.find(v=>v.org===cfg.org)
 need(uuid(cfg.org)&&team?.role==='owner'&&team.name===name)
 if(action==='submit'){
  need(team.state==='draft'&&team.revision===1&&uuid(cfg.submitRequest))
  return api({op:'submitOrg',org:team.org,revision:team.revision,request:cfg.submitRequest})
 }
 need(team.state==='approved'&&action==='jobs'&&cfg.jobs?.length===positions.length&&
  cfg.jobs.every(uuid)&&new Set(cfg.jobs).size===positions.length)
 const jobs=await api({op:'jobs',org:team.org})
 need(Array.isArray(jobs)&&jobs.every(j=>positions.some(p=>p.title===j.title)))
 for(const [i,p]of positions.entries()){
  if(jobs.some(j=>j.title===p.title))continue
  await api({op:'saveJob',org:team.org,request:cfg.jobs[i],revision:0,...p})
 }
 const result=await api({op:'jobs',org:team.org})
 need(result.length===positions.length&&positions.every(p=>result.some(j=>j.title===p.title)))
 return {jobs:result.length,assistantEnabled:result.every(j=>j.assistant===true)}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [action='plan',file,confirm]=process.argv.slice(2)
 if(action==='plan'){
  console.log(JSON.stringify({syntheticOnly:true,approved:false,site:null,org:null,creationRequest:randomUUID(),submitRequest:randomUUID(),jobs:positions.map(()=>randomUUID())},null,2))
 }else{
  const cfg=JSON.parse(readFileSync(file,'utf8'))
  need(uuid(cfg.site)&&cfg.approved&&cfg.syntheticOnly===true)
  const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')
  const browser=await chromium.launch({headless:false})
  try{
   const page=await browser.newPage()
   const origin='https://admin.example-cv.com'
   await page.goto(origin+'/login')
   console.error('Sign in locally with the approved synthetic workspace owner.')
   await page.waitForURL(u=>u.origin===origin&&u.pathname.startsWith('/dashboard'),{timeout:180000})
   await page.goto(origin+'/dashboard/enterprise')
   const api=cmd=>page.evaluate(async({cmd,site,origin})=>{
    if(location.origin!==origin)throw Error('ORIGIN')
    const head=await fetch('/dashboard/editor',{method:'HEAD',redirect:'error',cache:'no-store'})
    const scope=head.headers.get('X-Workspace-Draft-Scope')
    if(!scope||!head.ok)throw Error('SCOPE')
    const headers={'X-Workspace-Draft-Scope':scope}
    const p=await fetch('/api/sites/resume-text/preview',{headers,redirect:'error',cache:'no-store'})
    if(!p.ok||(await p.json()).snapshot?.siteId!==site)throw Error('WRONG_WORKSPACE')
    const r=await fetch('/api/recruitment',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
     credentials:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify(cmd)})
    if(!r.ok)throw Error('RECRUITMENT_'+r.status)
    return r.json()
   },{cmd,site:cfg.site,origin})
   const out=await company(api,cfg,action,confirm)
   console.log(JSON.stringify(action==='submit'?{submitted:true}:out))
  }finally{await browser.close()}
 }
}
