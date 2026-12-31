// One host per explicitly selected trial. Grant state and derivatives live in
// the data file. Keep the witness on a separate persistent recovery volume.
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {existsSync,realpathSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {portfolioService} from '../../lib/assets/portfolio-service.node.mjs'
import {encodePinnedPhoto} from '../../lib/assets/portfolio-variants.node.mjs'
import {initialize,rotate,cleanStore,activate} from '../../lib/assets/recovery-generation.mjs'
import {assetId} from '../../lib/assets/contract.ts'

const sha=b=>createHash('sha256').update(b).digest('hex')
const closed=()=>new Response(null,{status:404,headers:{'cache-control':'private, no-store','cdn-cache-control':'no-store'}})
function check(value){if(!value)throw Error('GALLERY_OFFLINE')}
function paths({site,generation,authority,policyPath}){
 check(assetId(site)&&Number.isSafeInteger(generation)&&generation>0)
 check(resolve(authority)!==resolve(policyPath)&&realpathSync(dirname(authority))!==realpathSync(dirname(policyPath)))
}
export function provision(config,expected){
 paths(config)
 const {site,generation,authority,policyPath}=config
 check(expected===generation-1&&!existsSync(policyPath))
 if(expected===0)initialize(authority,site)
 check(existsSync(authority))
 const epoch=rotate(authority,site,expected)
 cleanStore(policyPath,epoch)
 const db=new DatabaseSync(authority)
 try{
  db.exec('CREATE TABLE IF NOT EXISTS frontier(generation INTEGER PRIMARY KEY, stamp TEXT NOT NULL)')
  db.prepare('INSERT INTO frontier VALUES (?,?)').run(generation,sha(''))
 }finally{db.close()}
 // Activation is deliberately separate: a new generation begins stopped.
}
export function enable(config,proof){
 paths(config)
 const {authority,policyPath,site,generation}=config
 const db=new DatabaseSync(authority,{readOnly:true})
 try{
  const epoch=db.prepare('SELECT * FROM watermark WHERE site=? AND generation=? AND ready=0').get(site,generation)
  check(epoch&&proof.generation===generation&&proof.site===site)
  activate(authority,policyPath,epoch,{...proof,marker:epoch.marker})
 }finally{db.close()}
}
export function stop(config){
 paths(config)
 const db=new DatabaseSync(config.authority,{open:false})
 check(existsSync(config.authority));db.open()
 try{check(db.prepare('UPDATE watermark SET ready=0 WHERE site=? AND generation=?').run(config.site,config.generation).changes===1)}
 finally{db.close()}
}
export function gallery(config){
 paths(config)
 const {site,generation,authority,policyPath,origin,expiresAt}=config
 check(existsSync(authority)&&existsSync(policyPath))
 const images=new DatabaseSync(policyPath)
 images.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS derivatives(asset TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL, thumb BLOB NOT NULL, detail BLOB, smallhash TEXT NOT NULL, largehash TEXT)')
 const find=images.prepare('SELECT * FROM derivatives WHERE asset=?')
 const stamp=()=>images.prepare('SELECT state FROM sites WHERE site=?').get(site)?.state
 function guard(db){
  db.prepare('ATTACH DATABASE ? AS witness').run(authority)
  // SQLite's multi-database commit requires real files and rollback journals.
  for(const name of ['main','witness']){
   check(db.prepare('PRAGMA '+name+'.journal_mode').get().journal_mode==='delete')
  }
  const row=db.prepare('SELECT stamp FROM witness.frontier f JOIN witness.watermark w USING(generation) WHERE site=? AND f.generation=?')
  const current=(id,state)=>id===site&&row.get(site,generation)?.stamp===sha(state??'')
  return {current,verify:(id,state)=>check(current(id,state)),advance(id,state){
   check(id===site&&db.prepare('UPDATE witness.frontier SET stamp=? WHERE generation=?').run(sha(state),generation).changes===1)
  }}
 }
 let inProgress=0
 async function stage({current:asset,slot,projection:p}){
  check(assetId(asset)&&p?.size>0&&p.size<=819200&&typeof p.encoded==='string'&&p.encoded.length<=1092268)
  const bytes=Buffer.from(p.encoded,'base64')
  check(bytes.length===p.size&&p.sha256===sha(bytes))
  const kind=slot==='avatar'?'avatar':'image'
  const prior=find.get(asset)
  if(prior){check(prior.source===p.sha256&&prior.kind===kind);return}
  check(inProgress<4);inProgress++
  try{
   const before=stamp()
   const variant=tier=>encodePinnedPhoto({sha256:p.sha256,size:p.size,stream:new Blob([bytes]).stream()},kind,tier)
   const thumb=await variant('thumb')
   const detail=kind==='image'?await variant('detail'):null
   check(before===stamp())
   images.prepare('INSERT INTO derivatives VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
    .run(asset,kind,p.sha256,thumb,detail,sha(thumb),detail?sha(detail):null)
   check(find.get(asset)?.source===p.sha256)
  }finally{inProgress--}
 }
 async function render({asset,tier,slot,stillCurrent}){
  check(await stillCurrent())
  const item=find.get(asset),small=tier==='thumb'
  check(item&&item.kind===(slot==='avatar'?'avatar':'image'))
  const bytes=small?item.thumb:item.detail
  check(bytes&&sha(bytes)===(small?item.smallhash:item.largehash))
  return bytes
 }
 const control=async()=>({site,origin,generation,approved:true,ready:true,cacheCleared:true,reconciled:true})
 const service=portfolioService({site,generation,authority,policyPath,origin,expiresAt,control,prepared:{guard,stage,render}})
 return {
  async handle(role,req){
   if(role==='owner')return service.owner(req)
   if(role!=='visitor')return closed()
   // The visitor binding is authenticated independently; its scope comes
   // from SITE_READER and is re-read after the bytes are prepared.
   return service.visitor(req)
  },
  close(){service.close();images.close()}
 }
}
