import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {readFileSync,readdirSync,cpSync,mkdtempSync} from 'node:fs'
const base=process.env.EXHIBIT_LAB
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
const {plan,pin,lease}=JSON.parse(readFileSync(resolve(base,'sealed/expiry/ids.json')))
const host='example-cv-users',slug='/company/virtual/fictional-studio'
const site={owner:plan.owner,approval:lease.approval,receipt:lease.receipt,origin:pin.origin,version:9,epoch:pin.epoch,
 expiresAt:pin.expiresAt,publicationId:pin.publicationId}
const classes={USERS_RECOVERY_STATE:'RecoveryState',ECV_REVIEW_STATE:'EnterpriseMaterialTrial',ECV_GALLERY_STATE:'PortfolioGrants',ECV_COMPANY_STORE:'CompanySite',ECV_COMPANY_ADDRESSES:'CompanyAddress'}
const authority=Object.fromEntries(Object.entries(classes).map(([binding,className])=>[binding,{className,useSQLite:true}]))
const cross=Object.fromEntries(Object.entries(authority).map(([k,v])=>[k,{...v,scriptName:host}]))
const common={USERS_MODE:'production',ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),ECV_COMPANY_ORIGIN:pin.origin,
 ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_TRIAL:JSON.stringify(plan),ECV_REVIEW_ORGS:plan.org,
 ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner:plan.owner,until:plan.until})}
const live={ECV_VIRTUAL_EXHIBIT:JSON.stringify(pin)},stage={ECV_VIRTUAL_STORAGE_STAGE:JSON.stringify(pin)}
const flags={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],outboundService(){throw Error('EXTERNAL')}}
function app(build,mode){
 const root=resolve(process.env[build.toUpperCase()+'_USERS_BUILD']||'dist','server')
 const files=readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')&&n!=='index.js')
 return {...flags,name:host,modulesRoot:root,modules:['index.js',...files].map(f=>({path:join(root,f),type:'ESModule'})),
 durableObjects:authority,bindings:{...common,...mode}}
}
const controller={...flags,name:'local-controller',modules:true,serviceBindings:{
   INITIAL:{name:'display',entrypoint:'Commissioning'},CONTROL:{name:'display',entrypoint:'Recovery'},
   OFF:{name:'display',entrypoint:'Withdrawal'}},
 script:`export default{async fetch(request,env){
 const {op,args}=await request.json()
 try{
   const out=op==='inspect'?await env.INITIAL.inspect(...args):op==='init'?await env.INITIAL.initialize(...args):
    op==='stop'?await env.OFF.stop(...args):await env.CONTROL.run(...args)
   return Response.json(out)
 }catch(e){return Response.json({message:e.message},{status:409})}
 }}`}
test('old business objects and restored permits never own the decision',{timeout:180000},async t=>{
 const root=mkdtempSync(base+'/sealed/recovery-')
 const code=readFileSync(process.env.GATE_JS,'utf8')
 let service,dir
 const launch=async(build,step,restore,floor='1')=>{
  if(service)await service.dispose()
  const next=mkdtempSync(join(root,'attempt-'))
  for(const k of readdirSync(base+'/sealed/expiry/live/do')){
   const from=step==='withdrawn'||(step==='directory'&&k.endsWith('CompanyAddress'))||(step==='site'&&k.endsWith('CompanySite'))?'withdrawn':'live'
   cpSync(base+'/sealed/expiry/'+from+'/do/'+k,next+'/do/'+k,{recursive:true})
  }
  if(dir)for(const name of ['DisplayLog','DisplayWitness']){
   const k='display-'+name
   if(restore==='missing'&&name==='DisplayLog')continue
   const from=restore==='stale'&&name==='DisplayWitness'?activeBackup:dir
   cpSync(from+'/do/'+k,next+'/do/'+k,{recursive:true})
  }
  dir=next
  service=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,resourcePersistencePath:dir,workers:[
   {...flags,name:'display',modules:true,script:code,bindings:{DISPLAY_MINIMUM:floor},durableObjects:{
    ...cross,DISPLAY_LOG:{className:'DisplayLog',useSQLite:true},DISPLAY_WITNESS:{className:'DisplayWitness',useSQLite:true}
   }},app(build,build==='old'?live:stage),controller
  ]}))
  await service.ready
 }
 t.after(async()=>{if(service)await service.dispose()})
 async function call(op,args,status=200){
  const c=await service.getWorker('local-controller')
  const r=await c.fetch('https://operator.invalid/',{method:'POST',body:JSON.stringify({op,args})})
  const info=await r.json()
  assert.equal(r.status,status,info?.message)
  return info
 }
 async function verify(label,status){
  for(const lang of ['zh','en']){
   const r=await service.dispatchFetch(pin.origin+slug+'?lang='+lang)
   const text=await r.text()
   assert.equal(r.status,status,label)
   assert.equal(r.headers.get('cache-control'),'private, no-store')
   if(status===200)assert.match(text,lang==='zh'?/虚构站点/:/Fictional demonstration/)
   else assert.equal(text,'')
  }
  console.log(label,status)
 }
 if(process.env.REQUIRE_EXPIRED==='yes')assert.ok(Date.now()>plan.until)
 await launch('mac','live')
 await verify('no authority',404)
 const approval={...await call('inspect',[site]),confirmed:true}
 const held=await call('init',[site,approval])
 const change=(action,r,status)=>call('action',[{...approval,expected:r.tip,action}],status)
 await verify('initially held',404)
 const liveReceipt=await change('resume',held)
 await verify('expired trial with v9 approval',200)
 const activeBackup=dir
 await launch('old','live')
 await verify('old application through new gate',200)
 const lock=await change('hold',liveReceipt)
 await launch('mac','withdrawn')
 await change('resume',lock,409)
 await verify('withdrawn; held across restart',404)
 await launch('old','live')
 await verify('interrupted restore',404)
 await change('resume',lock)
 await verify('matched restore',200)
 const stopped=await call('stop',[plan.org,plan.owner])
 assert.equal(stopped.state,'stopped')
 for(const [build,step] of [['old','site'],['mac','directory'],['old','live'],['mac','live'],['guard','live']]){
   await launch(build,step)
   await verify(build+' / '+step+' / terminal stop',404)
   await change('resume',stopped,409)
 }
 await launch('mac','live','stale')
 await verify('witness behind',404)
 await launch('old','live','missing')
 await verify('missing control store',404)
})
