import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {eligible,methods,target,need} from './journal.mjs'
const script=name=>fileURLToPath(new URL(name,import.meta.url))
export function config(role){
 eligible(role)
 return {name:'ecv-loopback-caller',compatibility_date:'2026-08-15',workers_dev:false,preview_urls:false,
  services:[{binding:'LAB',entrypoint:role,service:target,remote:true}]}
}
export async function createClient({role,id,challenge,remote}){
 eligible(role)
 need(!remote,'REMOTE_DISABLED')
 let mf
 const dispose=async()=>mf?.dispose()
 try{
  const binding={name:target,entrypoint:role}
  const workers=[],run=randomUUID()
  workers.push({name:target,modules:true,script:readFileSync(script('target.mjs'),'utf8'),compatibilityDate:'2026-08-15',
    outboundService(){throw Error('LOCAL_ONLY')},bindings:{LAB_VERSION:{id}}})
  workers.unshift({name:'ecv-loopback-caller',modules:true,script:readFileSync(script('caller.mjs'),'utf8'),
   compatibilityDate:'2026-08-15',bindings:{RUN:run,METHOD:methods[role],CHALLENGE:challenge},serviceBindings:{LAB:binding},
   outboundService(){throw Error('NO_EXTERNAL_FETCH')}})
  mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,cf:false,workers}))
  const local=await mf.ready
  need(local.hostname==='127.0.0.1','NOT_LOCAL')
  return {dispose,async call(){
   const result=await mf.dispatchFetch('http://127.0.0.1/once',{method:'POST',redirect:'error',headers:{'X-Run':run},body:challenge})
   need(result.status===200,'NO_RECEIPT')
   return await result.json()
  }}
 }catch(error){await dispose();throw error}
}
