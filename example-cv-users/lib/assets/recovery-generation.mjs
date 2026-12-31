// Local recovery exercise only. The authority must be kept outside the backup set.
// Do not expose any of these functions as network operations.
import {DatabaseSync} from 'node:sqlite'
import {openSync,closeSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
function exclusive(file){closeSync(openSync(file,'wx',0o600))}
function requireState(ok){if(!ok)throw Error('RECOVERY_NOT_READY')}
export function initialize(file,site){
 exclusive(file)
 const db=new DatabaseSync(file)
 try{
  db.exec('CREATE TABLE watermark(site TEXT PRIMARY KEY, generation INTEGER, marker TEXT, ready INTEGER);')
  db.prepare('INSERT INTO watermark VALUES(?,0,NULL,0)').run(site)
 }finally{db.close()}
}
export function rotate(file,site,expected){
 requireState(Number.isSafeInteger(expected)&&expected>=0&&expected<Number.MAX_SAFE_INTEGER)
 const db=new DatabaseSync(file,{open:false})
 db.open()
 try{
  const marker=randomUUID()
  const row=db.prepare('UPDATE watermark SET generation=generation+1,marker=?,ready=0 WHERE site=? AND generation=? RETURNING generation').get(marker,site,expected)
  requireState(row)
  return {generation:row.generation,marker,site}
 }finally{db.close()}
}
export function cleanStore(path,epoch){
 exclusive(path)
 const db=new DatabaseSync(path)
 try{
  db.exec('CREATE TABLE recovery_epoch(site TEXT PRIMARY KEY, generation INTEGER, marker TEXT)')
  db.prepare('INSERT INTO recovery_epoch VALUES(?,?,?)').run(epoch.site,epoch.generation,epoch.marker)
 }finally{db.close()}
}
function stored(path){
 const db=new DatabaseSync(path,{readOnly:true})
 try{return db.prepare('SELECT * FROM recovery_epoch').get()}finally{db.close()}
}
function equal(a,b){return a&&b&&a.site===b.site&&a.generation===b.generation&&a.marker===b.marker}
export function activate(file,path,epoch,evidence){
 requireState(equal(stored(path),epoch)&&evidence.generation===epoch.generation&&evidence.marker===epoch.marker)
 requireState(evidence.reconciled===true&&evidence.cacheCleared===true&&evidence.allInstancesChecked===true)
 const db=new DatabaseSync(file)
 try{requireState(db.prepare('UPDATE watermark SET ready=1 WHERE site=? AND generation=? AND marker=? AND ready=0').run(epoch.site,epoch.generation,epoch.marker).changes===1)}
 finally{db.close()}
}
export function boundControl(file,path,site,origin,existingControl){
 requireState(typeof existingControl==="function")
 const initial=stored(path)
 const db=new DatabaseSync(file,{readOnly:true})
 return {close:()=>db.close(),control:async()=>{
  const upstream=await existingControl(site)
  const now=db.prepare('SELECT * FROM watermark WHERE site=?').get(site)
  if(!now?.ready||!equal(initial,now)||!equal(stored(path),now))return null
  if(!upstream||upstream.site!==site||upstream.origin!==origin||upstream.generation!==now.generation||
     upstream.ready!==true||upstream.approved!==true||upstream.cacheCleared!==true||upstream.reconciled!==true)return null
  return upstream
 }}
}
