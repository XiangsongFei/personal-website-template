import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import sharp from 'sharp'
import {digest,enroll,journal,terminalStop,transition} from '../exhibit/ledger.mjs'
import {mediaLog,ownerScope,switchMedia} from '../exhibit/media.mjs'
import {artwork,catalog} from '../exhibit/art.mjs'
import {visit} from '../exhibit/service.mjs'
import {sampleCompany} from './company/sample.mjs'
import {virtualPath} from '../lib/company/virtual.mjs'

async function setup(t){
 const wrap=x=>({getByName:()=>x})
 function store(make){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  return make({sql:{exec:(q,...params)=>({toArray:()=>db.prepare(q).all(...params)})},transactionSync(fn){
   db.exec('BEGIN')
   try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
  }})
 }
 const owner=id(),doc=sampleCompany(),site={owner,approval:id(),receipt:id(),publicationId:id(),epoch:1,version:9,
   origin:'https://sites.example-cv.com',expiresAt:Date.now()+3600000}
 const source={exhibitText:()=>doc},control={exhibitCurrent:()=>true}
 const book=store(mediaLog)
 const env={DISPLAY_MINIMUM:1,DISPLAY_LOG:wrap(store(journal)),DISPLAY_WITNESS:wrap(store(journal)),
  ECV_COMPANY_STORE:wrap(source),ECV_COMPANY_ADDRESSES:wrap(control),ECV_REVIEW_STATE:wrap(control),
  MEDIA_LOG:wrap(book),MEDIA_WITNESS:wrap(store(mediaLog))}
 const held=await enroll(env,site,digest(doc))
 await transition(env,held.tip,'resume')
 const read=(path=virtualPath,method='GET')=>visit(new Request(site.origin+path,{method}),env)
 const ownerCall=cmd=>ownerScope(env,owner,cmd)
 const list=()=>ownerCall({action:'list'})
 const toggle=async on=>switchMedia(env,{expected:(await switchMedia(env,{action:'status'})).tip,
  action:on?'enable':'disable',confirmed:true,until:Date.now()+1200000})
 const propose=async slot=>{
  const {slots,tip}=await list()
  const row=slots.find(x=>x.slot===slot)
  const cmd={slot,asset:row.asset,until:Date.now()+600000,expected:tip}
  const proof=await ownerCall({...cmd,action:'preview'})
  return {...cmd,action:'publish',approval:proof.approval,confirmed:true,synthetic:true}
 }
 const grant=async slot=>ownerCall(await propose(slot))
 const revoke=async slot=>{
  const state=await list(),row=state.slots.find(s=>s.slot===slot)
  return ownerCall({action:'revoke',expected:state.tip,slot,handle:row.handle,confirmed:true})
 }
 return {owner,doc,env,book,list,toggle,grant,propose,revoke,read,ownerCall,source}
}
const paths=handle=>['thumb','detail'].map(t=>virtualPath+'/pictures/'+handle+'/'+t+'.png')
test('no display by default, distinct approvals, no arbitrary file, no office or employee slot',async t=>{
 const {env,ownerCall,propose,read,list,toggle}=await setup(t)
 await assert.rejects(list(),/STOPPED/)
 assert.doesNotMatch(await (await read()).text(),/<img /)
 await toggle(true)
 await assert.rejects(ownerScope(env,id(),{action:'list'}),/DENIED/)
 const pending=await propose('logo')
 assert.doesNotMatch(await (await read()).text(),/<img /)
 for(const patch of [{synthetic:false},{confirmed:false},{slot:'office'},{slot:'team'},{asset:'raw'},{upload:'private'},{approval:id()}])
  await assert.rejects(ownerCall({...pending,...patch}))
 assert.doesNotMatch(await (await read()).text(),/<img /)
 const active=await ownerCall(pending)
 assert.match(await (await read()).text(),new RegExp(active.handle))
 await assert.rejects(ownerCall(pending),/CONFLICT/)
})
test('four kinds, both languages, each explicit stop retires exactly two URLs',async t=>{
 const {read,toggle,list,grant,revoke}=await setup(t)
 await toggle(true)
 const issued=[]
 for(const row of (await list()).slots){
  if(issued.some(x=>x.kind===row.kind))continue
  const active=await grant(row.slot)
  issued.push({...row,handle:active.handle})
 }
 assert.equal(issued.length,4)
 for(const lang of ['zh','en']){
  const html=await (await read(virtualPath+'?lang='+lang)).text()
  assert.match(html,lang==='zh'?/虚构站点/:/Fictional demonstration/)
  assert.doesNotMatch(html,/<section id="(?:contact|join|team)"/)
  for(const row of issued)for(const path of paths(row.handle))assert.ok(html.includes(path))
 }
 for(const row of issued)for(const [i,path] of paths(row.handle).entries()){
  const r=await read(path)
  assert.equal(r.status,200)
  assert.equal(r.headers.get('Cache-Control'),'private, no-store')
  const bytes=Buffer.from(await r.arrayBuffer())
  assert.notDeepEqual(bytes,artwork(row.kind))
  const {width}=await sharp(bytes).metadata()
  assert.equal(width,i?row.kind==='logo'?800:1280:640)
 }
 const lost=issued[1]
 await revoke(lost.slot)
 for(const row of issued)for(const path of paths(row.handle)){
  assert.equal((await read(path)).status,row===lost?404:200)
  assert.equal((await read(path,'HEAD')).status,row===lost?404:200)
 }
 const again=await grant(lost.slot)
 assert.notEqual(again.handle,lost.handle)
 assert.equal((await read(paths(lost.handle)[0])).status,404)
 await toggle(false)
 assert.equal((await read(paths(again.handle)[0])).status,404)
 assert.equal((await read()).status,200)
 await toggle(true)
 assert.doesNotMatch(await (await read()).text(),/<img /)
})
test('one in-flight revoke rejects the pending request and keeps the rest',async t=>{
 const {book,toggle,grant,revoke,read,env,owner}=await setup(t)
 await toggle(true)
 const a=await grant('logo'),b=await grant('cover')
 const raw=book.bytes
 book.bytes=async (...args)=>{
  const data=raw(...args)
  await revoke('logo')
  return data
 }
 assert.equal((await read(paths(a.handle)[1])).status,404)
 book.bytes=raw
 assert.equal((await read(paths(b.handle)[0])).status,200)
 const old=env.MEDIA_WITNESS
 env.MEDIA_WITNESS=null
 assert.equal((await read(paths(b.handle)[1])).status,404)
 assert.doesNotMatch(await (await read()).text(),/<img /)
 env.MEDIA_WITNESS=old
 await terminalStop(env,owner)
 assert.equal((await read(paths(b.handle)[0])).status,404)
 assert.equal((await read()).status,404)
})
test('image decisions reject conflicting versions, changed publication, expired approvals and wrong type',async t=>{
 const {doc,propose,ownerCall,read,toggle,grant}=await setup(t)
 await toggle(true)
 const request=await propose('logo')
 for(const change of [{until:Date.now()-1},{slot:'cover',asset:catalog.cover},{until:Date.now()+90000000}])
  await assert.rejects(ownerCall({...request,...change}))
 const second=await propose('cover')
 const results=await Promise.allSettled([ownerCall(request),ownerCall(second)])
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
 const third=await grant('logo')
 doc.zh.name='different business version'
 assert.equal((await read(paths(third.handle)[1])).status,404)
})
test('holding and restoring text cannot renew an earlier image window',async t=>{
 const {env,toggle,grant,read}=await setup(t)
 await toggle(true)
 const pic=await grant('cover')
 const {receipt,current}=await import('../exhibit/ledger.mjs')
 const lock=await transition(env,receipt(await current(env)).tip,'hold')
 await transition(env,lock.tip,'resume')
 assert.doesNotMatch(await (await read()).text(),/<img /)
 await toggle(true)
 for(const path of paths(pic.handle))assert.equal((await read(path)).status,404)
})
