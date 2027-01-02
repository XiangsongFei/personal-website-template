// This journal and its witness live outside ALL Users backups. The object name
// never depends on a version, approval, request or restored application value.
import {createHash} from 'node:crypto'
export const key='exhibit/fictional-studio/v9'
export const end=Date.parse('2037-01-02T10:55:48+08:00')
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const id=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
export function need(ok,reason='UNVERIFIED'){if(!ok)throw Error(reason)}
export function validSite(s){
 return s&&Object.keys(s).sort().join(',')==='approval,epoch,expiresAt,origin,owner,publicationId,receipt,version'&&
  s.version===9&&[s.owner,s.approval,s.publicationId,s.receipt].every(id)&&Number.isSafeInteger(s.epoch)&&s.epoch>0&&
  ['https://example-cv.com','https://sites.example-cv.com','https://website.example.invalid'].includes(s.origin)&&
  Number.isSafeInteger(s.expiresAt)&&s.expiresAt>0&&s.expiresAt<=end
}
export const fingerprint=s=>digest([key,s.origin,s.owner,s.approval,s.receipt,s.publicationId,s.epoch,s.expiresAt])
const valid=v=>!!v&&Number.isSafeInteger(v.seq)&&v.seq>0&&id(v.ticket)&&
 Number.isSafeInteger(v.at)&&v.at>0&&['held','live','stopped'].includes(v.state)&&
 validSite(v.site)&&hash(v.text)&&v.ref===fingerprint(v.site)&&hash(v.previous)
const head=v=>v?digest([v.seq,v.ticket,v.state,v.ref,v.text,v.previous,v.at]):'0'.repeat(64)
export function journal(storage){
 const rows=(q,...p)=>storage.sql.exec(q,...p).toArray()
 rows('CREATE TABLE IF NOT EXISTS exhibition_events(seq INTEGER PRIMARY KEY, ticket TEXT NOT NULL UNIQUE, entry TEXT NOT NULL, tip TEXT NOT NULL)')
 function read(){
  const latest=rows('SELECT seq,ticket,entry,tip FROM exhibition_events ORDER BY seq DESC LIMIT 1')[0]
  if(!latest)return null
  const v=JSON.parse(latest.entry)
  need(valid(v)&&v.seq===latest.seq&&v.ticket===latest.ticket&&head(v)===latest.tip,'BROKEN_HEAD')
  const previous=v.seq===1?'0'.repeat(64):rows('SELECT tip FROM exhibition_events WHERE seq=?',v.seq-1)[0]?.tip
  need(v.previous===previous,'BROKEN_CHAIN')
  return v
 }
 return {read,append(v){
  return storage.transactionSync(()=>{
   const prior=read()
   need(valid(v)&&Math.abs(Date.now()-v.at)<60000,'INVALID_EVENT')
   if(prior&&head(prior)===head(v))return head(v)
   need(v.seq===(prior?.seq??0)+1&&v.previous===head(prior),'STALE')
   if(!prior)need(v.state==='held','INITIAL_HOLD_REQUIRED')
   else{
    need(v.ref===prior.ref&&v.text===prior.text,'SCOPE_CHANGED')
    need(prior.state!=='stopped','REVOKED')
    if(v.state==='live')need(prior.state==='held'&&v.site.expiresAt>Date.now(),'NOT_HELD')
   }
   rows('INSERT INTO exhibition_events VALUES (?,?,?,?)',v.seq,v.ticket,JSON.stringify(v),head(v))
   return head(v)
  })
 }}
}
const replicas=env=>[env.DISPLAY_LOG.getByName(key),env.DISPLAY_WITNESS.getByName(key)]
export async function current(env){
 const [a,b]=await Promise.all(replicas(env).map(r=>r.read()))
 need(head(a)===head(b),'DIVERGED')
 need(valid(a)&&valid(b)&&a.at<=Date.now()&&a.seq>=minimum(env),'UNAVAILABLE')
 return a
}
function minimum(env){
 const n=Number(env.DISPLAY_MINIMUM)
 need(Number.isSafeInteger(n)&&n>=1,'MISSING_FLOOR')
 return n
}
export function receipt(v){
 return {seq:v.seq,tip:head(v),state:v.state,scope:v.ref,version:v.site.version,until:v.site.expiresAt}
}
export function live(v){return v.state==='live'&&v.site.expiresAt>Date.now()}
export async function same(env,v){
 const after=await current(env)
 need(live(after)&&head(v)===head(after),'STOPPED_DURING_READ')
}
async function commit(env,prior,next,state){
 const v={seq:(prior?.seq??0)+1,ticket:crypto.randomUUID(),state,site:next.site,ref:fingerprint(next.site),
  text:next.text,previous:head(prior),at:Date.now()}
 const results=await Promise.allSettled(replicas(env).map(r=>r.append(v)))
 need(results.every(x=>x.status==='fulfilled'&&x.value===head(v)),'INCOMPLETE_WRITE')
 const out=await current(env)
 need(head(out)===head(v),'SUPERSEDED')
 return receipt(out)
}
// Only the private provisioning entrypoint can enroll a new installation.
// An ordinary restore has no enrollment fallback, reset or un-revoke verb.
export async function enroll(env,site,text){
 need(validSite(site)&&site.expiresAt>Date.now()&&hash(text)&&minimum(env)===1)
 need((await Promise.all(replicas(env).map(s=>s.read()))).every(r=>r===null),'ALREADY_ENROLLED')
 return commit(env,null,{site,text},'held')
}
export async function transition(env,tip,action){
 const before=await current(env)
 need(tip===head(before),'STALE')
 need(['hold','stop','resume'].includes(action),'ACTION')
 if(before.state==='stopped'&&action==='stop')return receipt(before)
 return commit(env,before,before,({hold:'held',stop:'stopped',resume:'live'})[action])
}

// A stop must not lose to a simultaneous recovery transition. Retry only a
// verified newer tip for this owner; a torn write keeps all reads closed.
export async function terminalStop(env,owner){
 for(let i=0;i<3;i++){
  const before=await current(env)
  need(before.site.owner===owner,'SCOPE')
  try{return await transition(env,receipt(before).tip,'stop')}
  catch(error){
   const latest=await current(env)
   if(latest.ref!==before.ref||latest.seq<=before.seq)throw error
   if(latest.state==='stopped')return receipt(latest)
  }
 }
 throw Error('STOP_CONFLICT')
}
