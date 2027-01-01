// Local split deployment test: the document and storage classes can see
// different bindings even when loaded from exactly the same application tree.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {resolve,join} from 'node:path'
import {readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {virtualPath} from '../../lib/company/virtual.mjs'

export async function checkHandoff(dir,plan,lease,pin){
 const storage='example-cv-users'
 const common={USERS_MODE:'production',ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),
  ECV_COMPANY_ORIGIN:pin.origin,ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_TRIAL:JSON.stringify(plan),
  ECV_REVIEW_ORGS:plan.org,ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner:plan.owner,until:plan.until})}
 const root=resolve('dist/server')
 const files=readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')&&n!=='index.js')
 const classes={USERS_RECOVERY_STATE:'RecoveryState',ECV_REVIEW_STATE:'EnterpriseMaterialTrial',
  ECV_GALLERY_STATE:'PortfolioGrants',ECV_COMPANY_STORE:'CompanySite',ECV_COMPANY_ADDRESSES:'CompanyAddress'}
 const worker=(name,extra)=>({
  name,modulesRoot:root,modules:['index.js',...files].map(f=>({path:join(root,f),type:'ESModule'})),
  compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],bindings:{...common,...extra},
  durableObjects:Object.fromEntries(Object.entries(classes).map(([k,className])=>[k,{
   className,useSQLite:true,...(name===storage?{}:{scriptName:storage})
  }])),
  outboundService(){throw Error('EXTERNAL')}
 })
 const enabled={ECV_VIRTUAL_EXHIBIT:JSON.stringify(pin)}
 const stage={ECV_VIRTUAL_STORAGE_STAGE:enabled.ECV_VIRTUAL_EXHIBIT}
 const stopped={...stage,ECV_VIRTUAL_EXHIBIT:'off'}
 for(const [edge,objects,status] of [
  [{},{},200],[enabled,{},404],[{},stage,200],[enabled,stage,200],
  [stopped,stage,404],[enabled,stopped,404],[{},stopped,404],[stage,stopped,404]
 ]){
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,
   resourcePersistencePath:dir,workers:[worker('isolated-http',edge),worker(storage,objects)]}))
  try{
   for(const lang of ['zh','en']){
    const r=await mf.dispatchFetch(pin.origin+virtualPath+'?lang='+lang)
    const text=await r.text()
    assert.equal(r.status,status)
    if(status===404)assert.equal(text,'')
    else assert.match(text,lang==='en'?/Fictional demonstration/:/虚构站点/)
   }
  }finally{await mf.dispose()}
 }
}
