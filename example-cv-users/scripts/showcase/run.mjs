import {seed,assets}from'./seed.mjs'
import {collection,intro}from'./collection.mjs'
import {mkdirSync,writeFileSync,readFileSync}from'node:fs'
import {join}from'node:path'
const [mode='plan',target,confirmation]=process.argv.slice(2)
process.umask(0o077)
if(mode==='plan'||mode==='export'){
 const rows=await assets()
 if(mode==='export'){
  mkdirSync(target)
  for(const f of rows)writeFileSync(join(target,f.name),f.bytes,{flag:'wx'})
  writeFileSync(join(target,'demo.json'),JSON.stringify({content:collection(),intro,images:rows.map(f=>({slot:f.slot,name:f.name,digest:f.digest}))},null,2),{flag:'wx'})
 }
 console.log(JSON.stringify({projects:rows.length-1,images:rows.length,total:rows.reduce((a,x)=>a+x.bytes.length,0),published:false}))
}else{
 const cfg=JSON.parse(readFileSync(target,'utf8'))
 if(!cfg.operatorApproval||!cfg.syntheticAccountOnly||cfg.origin!=='https://admin.example-cv.com'||!cfg.site||
   (mode!=='check'&&confirmation!==cfg.site+'@'+mode))throw Error('APPROVED_TRIAL_ONLY')
 const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')
 const browser=await chromium.launch({headless:false})
 try{
  const p=await browser.newPage()
  await p.goto(cfg.origin+'/login')
  console.log('Sign in locally to the approved empty fictional workspace. No password is read by this tool.')
  await p.waitForURL(url=>url.origin===cfg.origin&&url.pathname.startsWith('/dashboard'),{timeout:180000})
  await p.goto(cfg.origin+'/dashboard/files')
  const request=(path,data,headers={})=>p.evaluate(async({origin,path,data,headers})=>{
   if(location.origin!==origin)throw Error('SITE_CHANGED')
   const h=await fetch('/dashboard/editor',{method:'HEAD',cache:'no-store',redirect:'error'})
   const scope=h.headers.get('X-Workspace-Draft-Scope')
   if(!scope||!h.ok)throw Error('NO_WORKSPACE')
   const r=await fetch(path,{method:data?'POST':'GET',cache:'no-store',redirect:'error',
    headers:{'X-Workspace-Draft-Scope':scope,...(data?{'Content-Type':'application/json'}:{}),...headers},
    body:!data?undefined:headers['Content-Type']==='image/png'?new Uint8Array(data):JSON.stringify(data)})
   if(!r.ok)throw Error('APPLICATION_'+r.status)
   return r.json()
  },{origin:cfg.origin,path,data:Buffer.isBuffer(data)?Array.from(data):data,headers})
  const out=await seed(request,{site:cfg.site,mode,confirm:confirmation,slots:cfg.slots})
  console.log(JSON.stringify({mode,items:out.items?.length,sections:out.sections,empty:out.empty,consent:out.consent,published:false}))
 }finally{await browser.close()}
}
