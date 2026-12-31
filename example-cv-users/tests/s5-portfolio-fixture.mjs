// Build scripts/s5/visitor-build.mjs first. Disposable services, synthetic published records.
import assert from 'node:assert/strict'
import {randomUUID as id,createHash} from 'node:crypto'
import {readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir}from'node:os'
import {resolve,join}from'node:path'
import {request as http} from 'node:http'
import {Miniflare,convertV4MiniflareOptions}from'miniflare'
import {textSections}from'../lib/editor/resume-text.ts'
import {sampleText}from'../scripts/s47/full-text.mjs'
import {portfolioService}from'../lib/assets/portfolio-service.node.mjs'
import {initialize,rotate,cleanStore,activate}from'../lib/assets/recovery-generation.mjs'
import {fixturePng}from'./fixtures/private-assets.mjs'

export async function trial(t,origin){
 const root=mkdtempSync(join(tmpdir(),'portfolio-'))
 const site=id(),authority=root+'/control',policyPath=root+'/grants'
 initialize(authority,site)
 const epoch=rotate(authority,site,0)
 cleanStore(policyPath,epoch)
 const proof={...epoch,site,origin,approved:true,ready:true,cacheCleared:true,reconciled:true,allInstancesChecked:true}
 activate(authority,policyPath,epoch,proof)
 let version=0,revision=0,snapshotId=id(),now=1,assets={},failure=false
 const bindings={site,authority,policyPath,origin,generation:1,expiresAt:1000,clock:()=>now,control:async()=>proof,
  read:async({asset,version})=>{
   if(failure)throw Error('SYNTHETIC_FAILURE')
   const b=fixturePng
   return {asset,version,site,kind:assets[asset],nativeVersion:id(),objectVersion:id(),size:b.length,
    sha256:createHash('sha256').update(b).digest('hex'),stream:new Blob([b]).stream()}
  }}
 let a=portfolioService(bindings),b=portfolioService(bindings)
 const refs={}
 const send=async(op,body)=>{
  const r=await a.owner(new Request('https://media.internal/'+op,{method:'POST',body:JSON.stringify({site,...body})}))
  assert.equal(r.status,200)
 }
 const grant=async(slot,decision=true)=>{
  refs[slot]??=id()
  assets[refs[slot]]=slot==='avatar'?'avatar':'image'
  await send('owner-choice',{slot,current:refs[slot],decision,revision:++revision})
 }
 const commit=async()=>{
  const requestId=id()
  await send('prepare',{requestId,version,refs})
  snapshotId=id()
  await send('commit',{action:'publish',refs,receipt:{site_id:site,requestId,pointer:{revision:++version},changed:true}})
 }
 const sections=Object.fromEntries(textSections.map(k=>[k,null]))
 sections.profile=sampleText('profile')
 sections.projects=sampleText('projects')
 function current(){
  return {origin,siteId:site,snapshotId,publicationRevision:version,references:[],snapshot:{
   basis:{siteId:site,introduction:0,sections:Object.fromEntries(textSections.map(k=>[k,sections[k]?1:0])),appearance:0,methodPairs:0,files:0},
   material:{introduction:{schema_version:1,entries:[]},sections,appearance:null,methodPairs:[],files:[]}}}
 }
 const script=readFileSync(resolve(process.env.S5_VISITOR_BUILD_DIR??'.runtime/s5-visitor','index.js'),'utf8')
 const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,modules:true,script,cf:false,
  compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],
  bindings:{SITE_VISIBILITY:'self-publish-v1',SITE_MEDIA_ORIGIN:origin},
  serviceBindings:{SITE_READER:async()=>Response.json(current()),SITE_MEDIA:req=>b.visitor(req)},
  outboundService(){throw Error('unexpected outbound request')}}))
 t.after(async()=>{await mf.dispose();a.close();b.close()})
 const base=await mf.ready
 const get=async(path='')=>new Promise((ok,fail)=>{
  const url=new URL(origin+path)
  const r=http(base,{headers:{host:url.host,'MF-Original-URL':url.href,accept:'text/html'}},res=>{
   const parts=[];res.on('data',chunk=>parts.push(chunk));res.on('error',fail)
   res.on('end',()=>ok({status:res.statusCode,headers:res.headers,data:Buffer.concat(parts)}))
  })
  r.on('error',fail);r.end()
 })
 return {base,get,refs,sections,commit,grant,proof,send,expire:()=>{now=1000},fail:x=>{failure=x},rotate:()=>rotate(authority,site,1),
  restart:()=>{a.close();b.close();a=portfolioService(bindings);b=portfolioService(bindings)}}
}
