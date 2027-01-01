// Dedicated fictional drawings. No personal/employee keys, draft readers,
// uploads, caller-supplied image URLs, or arbitrary HTML reach this module.
import {catalog} from './art.mjs'
import {byteHash,pair} from './catalog.mjs'
import {current,digest,id,key,live,need,same} from './ledger.mjs'
import {exhibitionRead} from '../lib/company/exhibit.mjs'
import {virtualPath} from '../lib/company/virtual.mjs'

export const bookName=key+'/synthetic-images'
const nil='0'.repeat(64)
const maxAge=86400000
const validTime=(end,site,now)=>Number.isSafeInteger(end)&&end>now&&end<=site.expiresAt&&end-now<=maxAge
const point=state=>state?digest(state):nil
export const cacheHeaders={'Content-Type':'image/png','Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
 'Cloudflare-CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'","X-Robots-Tag":'noindex, noarchive'}
export function mediaLog(storage){
 const rows=(q,...args)=>storage.sql.exec(q,...args).toArray()
 rows('CREATE TABLE IF NOT EXISTS artwork_events(seq INTEGER PRIMARY KEY, entry TEXT NOT NULL, tip TEXT NOT NULL)')
 rows('CREATE TABLE IF NOT EXISTS artwork(handle TEXT PRIMARY KEY, small BLOB NOT NULL, large BLOB NOT NULL)')
 function read(){
  const row=rows('SELECT * FROM artwork_events ORDER BY seq DESC LIMIT 1')[0]
  if(!row)return null
  const state=JSON.parse(row.entry)
  need(row.seq===state.seq&&row.tip===point(state)&&state.previous===(state.seq===1?nil:
   rows('SELECT tip FROM artwork_events WHERE seq=?',state.seq-1)[0]?.tip),'BROKEN_MEDIA_HEAD')
  return state
 }
 return {read,bytes(handle,tier){
  const data=rows('SELECT small,large FROM artwork WHERE handle=?',handle)[0]
  if(data)return new Uint8Array(tier==='thumb'?data.small:data.large)
  return null
 },append(next,drawings){
  return storage.transactionSync(()=>{
   const prior=read()
   need(next.previous===point(prior)&&next.seq===(prior?.seq??0)+1,'MEDIA_CONFLICT')
   if(prior)need(prior.scope===next.scope,'MEDIA_SCOPE')
   if(drawings){
    const item=next.items.find(i=>i.handle===drawings.handle)
    need(item&&byteHash(drawings.thumb)===item.small&&byteHash(drawings.detail)===item.large,'INVALID_ART')
    rows('INSERT INTO artwork VALUES (?,?,?)',item.handle,drawings.thumb,drawings.detail)
   }
   const tip=point(next)
   rows('INSERT INTO artwork_events VALUES(?,?,?)',next.seq,JSON.stringify(next),tip)
   for(const old of prior?.items??[]){
    if(!next.items.some(x=>old.handle===x.handle))rows('DELETE FROM artwork WHERE handle=?',old.handle)
   }
   return tip
  })
 }}
}
const stores=env=>[env.MEDIA_LOG.getByName(bookName),env.MEDIA_WITNESS.getByName(bookName)]
async function latest(env,state){
 const [a,b]=await Promise.all(stores(env).map(x=>x.read()))
 need(point(a)===point(b)&&(!a||a.scope===state.ref),'MEDIA_CONFLICT')
 return a
}
function views(doc){
 return [
  {slot:'logo',kind:'logo'},{slot:'cover',kind:'cover'},
  ...doc.items.filter(i=>i.visible&&id(i.id)&&['product','case'].includes(i.type)&&
   (i.zh.name.trim()||i.en.name.trim())).map(i=>({slot:i.id,kind:i.type,zh:i.zh.name,en:i.en.name}))
 ]
}
const visible=(book,now)=>book?.on&&now<book.until
const offered=(book,slot,now)=>visible(book,now)&&book.items.find(i=>i.slot===slot&&i.until>now)
const summary=b=>({tip:point(b),seq:b?.seq??0,on:!!visible(b,Date.now()),until:b?.until??0})
async function commit(env,state,book,cmd,change,asset){
 need(cmd.confirmed===true&&cmd.expected===point(book),'MEDIA_CONFLICT')
 const next={generation:state.seq,seq:(book?.seq??0)+1,previous:point(book),scope:state.ref,change:crypto.randomUUID(),...change}
 const out=await Promise.allSettled(stores(env).map((x,i)=>x.append(next,i===0?asset:null)))
 need(out.every(r=>r.status==='fulfilled'&&r.value===point(next)),'MEDIA_WRITE_UNCONFIRMED')
 need(point(await latest(env,state))===point(next),'MEDIA_CONFLICT')
 return summary(next)
}
// Operator can turn the feature off or open a *blank* short window. No
// administration method can approve any existing or future individual slot.
export async function switchMedia(env,cmd){
 const state=await current(env),book=await latest(env,state)
 const currentBook=book?.generation===state.seq
 if(cmd.action==='status')return {...summary(book),on:currentBook&&!!visible(book,Date.now())}
 need(cmd.action==='disable'||cmd.action==='enable','ACTION')
 const on=cmd.action==='enable'
 if(on)need(live(state)&&(!currentBook||!visible(book,Date.now()))&&validTime(cmd.until,state.site,Date.now()),'MEDIA_WINDOW')
 return commit(env,state,book,cmd,{on,until:on?cmd.until:0,items:[]})
}
export async function ownerScope(env,actor,cmd){
 const state=await current(env)
 need(live(state)&&actor===state.site.owner,'DENIED')
 const book=await latest(env,state)
 need(book?.generation===state.seq&&visible(book,Date.now()),'MEDIA_STOPPED')
 if(cmd.action==='revoke'){
  const item=book.items.find(i=>i.handle===cmd.handle&&i.slot===cmd.slot)
  need(item,'MEDIA_CONFLICT')
  return commit(env,state,book,cmd,{...withoutItems(book),items:book.items.filter(i=>i!==item)})
 }
 const doc=await exhibitionRead(env,state.site)
 need(doc&&digest(doc)===state.text,'INVALID_EXHIBIT')
 const rows=views(doc)
 need(new Set(rows.map(x=>x.slot)).size===rows.length,'AMBIGUOUS_SLOT')
 if(cmd.action==='list'){
  await same(env,state)
  return {...summary(book),slots:rows.map(row=>{
   const grant=offered(book,row.slot,Date.now())
   return {...row,asset:catalog[row.kind],handle:grant?.handle??null,expiresAt:grant?.until??null}
  })}
 }
 const row=rows.find(r=>r.slot===cmd.slot)
 need(row&&cmd.asset===catalog[row.kind]&&cmd.expected===point(book),'MEDIA_CONFLICT')
 need(cmd.action==='preview'||cmd.action==='publish','ACTION')
 need(validTime(cmd.until,state.site,Date.now())&&cmd.until<=book.until,'MEDIA_WINDOW')
 const pic=await pair(row.kind)
 const approval=digest([state.ref,state.text,state.seq,cmd.expected,row.slot,row.kind,pic.asset,pic.original,pic.small,pic.large,cmd.until])
 await same(env,state)
 if(cmd.action==='preview')return {approval,thumb:pic.thumb,asset:pic.asset,until:cmd.until}
 need(cmd.approval===approval&&cmd.synthetic===true&&cmd.confirmed===true,'APPROVAL_REQUIRED')
 need(Object.keys(cmd).every(k=>['action','approval','confirmed','synthetic','expected','slot','asset','until'].includes(k)),'INVALID_FIELD')
 need(cmd.until>Date.now(),'EXPIRED')
 const item={slot:row.slot,kind:row.kind,asset:pic.asset,source:pic.original,small:pic.small,large:pic.large,
  handle:crypto.randomUUID(),until:cmd.until,approval}
 const result=await commit(env,state,book,cmd,{...withoutItems(book),items:[...book.items.filter(i=>i.slot!==row.slot),item]},
  {handle:item.handle,thumb:pic.thumb,detail:pic.detail})
 await same(env,state)
 return {...result,handle:item.handle}
}
function withoutItems(book){return {on:book.on,until:book.until}}
const url=(h,t)=>virtualPath+'/pictures/'+h+'/'+t+'.png'
export async function pictures(env,state,doc){
 const images=new Map(),links=new Map()
 if(!env.MEDIA_LOG||!env.MEDIA_WITNESS)return {images,links}
 try{
  const book=await latest(env,state)
  if(book?.generation!==state.seq)return {images,links}
  const now=Date.now()
  for(const row of views(doc)){
   const item=offered(book,row.slot,now)
   if(item&&item.kind===row.kind&&item.asset===catalog[row.kind]&&id(item.handle)){
    const small=url(item.handle,'thumb')
    images.set(row.slot,small)
    links.set(small,url(item.handle,'detail'))
   }
  }
 }catch(error){console.warn('Company pictures unavailable',error.name)}
 return {images,links}
}
export async function image(env,state,doc,path,method){
 const m=path.slice(virtualPath.length).match(/^\/pictures\/([0-9a-f-]+)\/(thumb|detail)\.png$/)
 if(!m||!id(m[1]))return null
 const [,handle,tier]=m
 const book=await latest(env,state)
 const item=book?.items.find(i=>i.handle===handle)
 if(book?.generation!==state.seq||!item||!offered(book,item.slot,Date.now())||item.asset!==catalog[item.kind]||
  !views(doc).some(row=>row.slot===item.slot&&row.kind===item.kind))return null
 const bytes=await stores(env)[0].bytes(handle,tier)
 if(!bytes||byteHash(bytes)!==(tier==='thumb'?item.small:item.large))return null
 await same(env,state)
 const currentItem=offered(await latest(env,state),item.slot,Date.now())
 if(currentItem?.handle!==handle||currentItem.approval!==item.approval||!live(state))return null
 return new Response(method==='HEAD'?null:bytes,{headers:cacheHeaders})
}
