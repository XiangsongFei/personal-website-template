import {DurableObject,WorkerEntrypoint}from'cloudflare:workers'
import {nativeService}from'../lib/assets/native-binding.mjs'
import {transition}from'../lib/assets/consent-state.mjs'
import {assetId}from'../lib/assets/contract.ts'
import {sha256}from'../lib/business/protocol.mjs'
const close=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store','CDN-Cache-Control':'no-store'}})
const prefix='https://media.internal/'
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)
const header={'Content-Type':'image/webp','Cache-Control':'private, no-store','CDN-Cache-Control':'no-store'}
export class PortfolioRead extends WorkerEntrypoint{
 async fetch(req){
  const svc=nativeService(this.env)
  if(!svc||req.method!=='POST'||req.url!==prefix+'visitor'||req.headers.has('cookie')||req.headers.has('authorization'))return close()
  return svc.fetch(req)
 }
}
// Dedicated SQLite namespace on the existing Users script, independent of PG and R2.
// Do not restore this namespace. Rotate the epoch before recovery. Keep the same object identity.
export class PortfolioGrants extends DurableObject{
 constructor(ctx,env){
  super(ctx,env)
  this.sql=ctx.storage.sql
  this.sql.exec('CREATE TABLE IF NOT EXISTS consent(k INTEGER PRIMARY KEY,value TEXT NOT NULL)')
 }
 load(){
  const row=this.sql.exec('SELECT value FROM consent WHERE k=1').toArray()[0]
  return row?JSON.parse(row.value):{revision:0,version:0,live:{},grants:{},pending:{},assets:{}}
 }
 // Never select an old state by switching configuration back to a past key.
 // A new generation requires the current predecessor and starts empty.
 generation(){
  const {ECV_GALLERY_EPOCH:epoch,ECV_GALLERY_MANIFEST:manifest,ECV_GALLERY_PREVIOUS:previous}=this.env
  const state=this.load()
  if(state.epoch===epoch)return state.manifest===manifest
  if(state.epoch&&previous!==state.epoch||state.retired?.includes(epoch))return false
  if(!state.epoch&&previous)return false
  const retired=state.epoch?[...(state.retired??[]),state.epoch]:[]
  const reset={epoch,manifest,retired,version:0,revision:0,live:{},grants:{},pending:{},assets:{}}
  this.sql.exec('INSERT OR REPLACE INTO consent VALUES(1,?)',JSON.stringify(reset))
  return true
 }
 active(){
  const end=Number(this.env.ECV_GALLERY_END)
  return this.env.ECV_GALLERY_ACTIVE==='yes'&&Number.isSafeInteger(end)&&Date.now()<end
 }
 async fetch(req){
  const e=this.env
  if(!nativeService(e)||req.method!=='POST'||!req.url.startsWith(prefix))return close()
  try{
   const op=req.url.slice(prefix.length),q=await req.json()
   if(!q||q.site!==e.ECV_MEDIA_PILOT_SITE)return close()
   if(!this.ctx.storage.transactionSync(()=>this.generation()))return close()
   if(op==='visitor')return await this.visit(q)
   if(!['owner-choice','reference','restore','prepare','commit'].includes(op))return close()
   const granting=op==='owner-choice'&&q.decision===true
   if(!this.active()&&(granting||op==='prepare'||op==='commit'&&q.action==='publish'))return close()
   const result=this.ctx.storage.transactionSync(()=>{
    const s=this.load()
    if(granting){
     if(!hash(q.projection?.sha256))throw Error('IMAGE_RECEIPT')
     const kind=q.slot==='avatar'?'avatar':'image'
     const catalog=JSON.parse(e.ECV_GALLERY_PINS)
     const pin=catalog.find(v=>v.kind===kind&&v.sha256===q.projection.sha256&&v.size===q.projection.size)
     if(!pin||!hash(pin.thumb)||kind==='image'&&!hash(pin.detail))throw Error('UNAPPROVED_ART')
     if(!assetId(q.current)||s.assets[q.current]&&s.assets[q.current].sha256!==pin.sha256)throw Error('REPLACED')
     s.assets[q.current]=pin
    }
    const out=transition(s,op,q,()=>crypto.randomUUID())
    const keep=new Set([...Object.values(s.grants),...Object.values(s.live)].map(v=>v.asset))
    for(const k of Object.keys(s.assets))if(!keep.has(k))delete s.assets[k]
    this.sql.exec('INSERT OR REPLACE INTO consent VALUES(1,?)',JSON.stringify(s))
    return out
   })
   await this.ctx.storage.sync()
   return Response.json(result,{headers:{'cache-control':'no-store'}})
  }catch(error){
   console.warn('Gallery unavailable',error.name)
   return close()
  }
 }
 async visit(q){
  if(!this.active()||q.origin!==this.env.ECV_GALLERY_ORIGIN||!assetId(q.snapshot)||
     !Array.isArray(q.projects)||!q.projects.every(assetId)||q.projects.length>127||
     new Set(q.projects).size!==q.projects.length)return close()
  const slots=['avatar',...q.projects.map(id=>'project:'+id)]
  const state=this.load()
  if(state.snapshot!==q.snapshot||state.version!==q.revision)return close()
  const images=slots.filter(k=>state.live[k]).map(slot=>({slot,handle:state.live[slot].handle}))
  if(q.path===null)return Response.json({revision:q.revision,snapshot:q.snapshot,images},{headers:{'cache-control':'no-store'}})
  const match=/^([0-9a-f-]{36})\.(thumb|detail)\.webp$/.exec(q.path)
  if(!match)return close()
  const slot=images.find(v=>v.handle===match[1])?.slot
  if(!slot||slot==='avatar'&&match[2]==='detail')return close()
  const key=state.assets[state.live[slot].asset]?.[match[2]]
  if(!hash(key))return close()
  const path='ecv-synthetic-v1/'+this.env.ECV_GALLERY_MANIFEST+'/'+key+'.webp'
  const obj=await this.env.USERS_PRIVATE_FILE_R2.get(path)
  if(!obj||obj.size>(match[2]==='thumb'?204800:1572864))return close()
  const data=new Uint8Array(await obj.arrayBuffer())
  if(data.length<16||await sha256(data)!==key||String.fromCharCode(...data.slice(0,4))!=='RIFF'||
    String.fromCharCode(...data.slice(8,12))!=='WEBP')return close()
  const latest=this.load()
  if(!this.active()||latest.snapshot!==q.snapshot||latest.version!==q.revision||latest.live[slot]?.handle!==match[1])return close()
  return new Response(data,{headers:header})
 }
}
