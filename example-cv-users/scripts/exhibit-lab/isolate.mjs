// Lab only. Read the two exact dev-worker modules shipped with the pinned
// Wrangler. No CLI invocation, login, remote session, secret or network config.
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {Miniflare,convertV4MiniflareOptions,Log,LogLevel} from 'miniflare'
import {randomUUID} from 'node:crypto'
import {need} from './journal.mjs'
import {link} from './link.mjs'
const load=createRequire(import.meta.url)
export function installed(){
 need(load('wrangler/package.json').version==='4.154.0','VERSION')
 const ts=load('typescript')
 const code=readFileSync(load.resolve('wrangler'),'utf8')
 function worker(name){
  const lines=code.split('\n').filter(line=>line.trimStart().startsWith(name+' = '))
  need(lines.length===1,'MODULE')
  const token=ts.createScanner(ts.ScriptTarget.Latest,true,ts.LanguageVariant.Standard,lines[0].split(' = ').slice(1).join(' = '))
  need(token.scan()===ts.SyntaxKind.StringLiteral&&!token.isUnterminated(),'PACKAGING')
  const value=token.getTokenValue()
  need(token.scan()===ts.SyntaxKind.SemicolonToken&&token.scan()===ts.SyntaxKind.EndOfFileToken,'UNEXPECTED_SCRIPT')
  return value
 }
 return {server:worker('ProxyServerWorker_default'),proxy:worker('ProxyWorker_default')}
}
const local={cf:false,host:'127.0.0.1',port:0,log:new Log(LogLevel.NONE)}
const flags={modules:true,compatibilityDate:'2026-08-15'}
const deny=()=>{throw Error('DISCONNECTED')}
const sink=mark=>async req=>{
 const event=new URL(req.url).pathname.slice(1)
 mark(event)
 return new Response(null,{status:204})
}
const sample=`
 import {WorkerEntrypoint} from 'cloudflare:workers'
 export class Echo extends WorkerEntrypoint {
  async roundTrip(nonce){
   await this.env.TRACE.fetch('http://local.invalid/TARGET_RECEIVED')
   if(this.env.DELAY)await new Promise(done=>setTimeout(done,this.env.DELAY))
   await this.env.TRACE.fetch('http://local.invalid/TARGET_RETURN')
   return nonce
  }
 }
 export default {fetch(){return new Response(null,{status:404})}}
`
const client=`
 let used=false
 export default {async fetch(request,env){
  if(request.method!=='POST'||request.url!=='http://127.0.0.1/once'||request.headers.get('X-Run')!==env.RUN||used)return new Response(null,{status:404})
  used=true
  await env.TRACE.fetch('http://local.invalid/LOOPBACK_RECEIVED')
  const nonce=crypto.randomUUID()
  const result=await env.LAB.roundTrip(nonce)
  if(result!==nonce)throw Error('MISMATCH')
  await env.TRACE.fetch('http://local.invalid/REPLY_MATCHED')
  return new Response(null,{status:204})
 }}
`
export async function lab(mark,{delay=0,fault}={}){
 const scripts=installed(), runtimes=[], trace=sink(mark)
 mark('MODULES_READY')
 async function open(name,workers){
  const mf=new Miniflare(convertV4MiniflareOptions({...local,workers}))
  runtimes.unshift({name,dispose:()=>mf.dispose()})
  const address=await mf.ready
  need(address.hostname==='127.0.0.1','ADDRESS')
  return mf
 }
 async function dispose(){
  const results=await Promise.allSettled(runtimes.map(async m=>{
   await m.dispose()
   mark(m.name+'_DISPOSED')
  }))
  need(results.every(r=>r.status==='fulfilled'),'DISPOSE')
 }
 try{
  const upstream=await open('SERVER',[
   {...flags,name:'synthetic-server',script:scripts.server,outboundService:deny,
    serviceBindings:{LAB:{name:'synthetic-echo',entrypoint:'Echo'}}},
   {...flags,name:'synthetic-echo',script:sample,outboundService:deny,serviceBindings:{TRACE:trace},bindings:{DELAY:delay}}
  ])
  mark('SERVER_READY')
  const token=randomUUID()
  const proxy=await open('PROXY',[{...flags,name:'ProxyWorker',compatibilityDate:'2023-12-18',compatibilityFlags:['nodejs_compat'],
   script:scripts.proxy,cacheAPI:false,unsafeEphemeralDurableObjects:true,
   durableObjects:{DURABLE_OBJECT:{className:'ProxyWorker',unsafePreventEviction:true}},
   bindings:{PROXY_CONTROLLER_AUTH_SECRET:token},
   serviceBindings:{PROXY_CONTROLLER:async()=>{mark('PROXY_ERROR');return new Response(null,{status:204})}}
  }])
  mark('PROXY_READY')
  const upstreamHop=await link(await upstream.ready,'UPSTREAM',mark,['disconnect-before','stall-request'].includes(fault)?fault:null)
  runtimes.unshift({name:'UPLINK',dispose:upstreamHop.close})
  const url=upstreamHop.url
  const proxyData={userWorkerUrl:{protocol:'http:',hostname:'127.0.0.1',port:url.port}}
  const start=await proxy.dispatchFetch('http://127.0.0.1/',{method:'POST',headers:{Authorization:token},cf:{hostMetadata:{type:fault==='paused'?'pause':'play',proxyData}}})
  need(start.status===204,'SETUP')
  mark(fault==='paused'?'PROXY_PAUSED':'PROXY_PLAY')
  const returnHop=await link(await proxy.ready,'PROXY',mark,['stall-return','disconnect-return'].includes(fault)?fault:null)
  runtimes.unshift({name:'DOWNLINK',dispose:returnHop.close})
  const run=randomUUID()
  const caller=await open('CALLER',[{...flags,name:'synthetic-caller',script:client,bindings:{RUN:run},outboundService:deny,
   serviceBindings:{TRACE:trace,LAB:{name:'synthetic-echo',entrypoint:'Echo',remoteProxyConnectionString:returnHop.url}}}])
  return {dispose,async call(){
   const result=await caller.dispatchFetch('http://127.0.0.1/once',{method:'POST',redirect:'error',headers:{'X-Run':run}})
   need(result.status===204,'NO_MATCH')
  }}
 }catch(error){await dispose();throw error}
}
