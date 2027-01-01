import {fork} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {need} from './journal.mjs'
import {scenarios,stages,resultFor} from './segments.mjs'

function matches({name,events,classification,cleanup,exit}){
 const has=x=>events.some(e=>e.step===x)
 const at=x=>events.find(e=>e.step===x)?.ms
 if(!has('LOOPBACK_RECEIVED')||!has('PROXY_REQUEST')||has('PROXY_REPEAT_REFUSED')||has('UPSTREAM_REPEAT_REFUSED'))return false
 if(name==='slowCleanup')return classification==='VERIFIED'&&cleanup==='UNCONFIRMED'&&has('CLEANUP_TIMEOUT')
 if(cleanup!=='CLOSED'||exit!==0)return false
 if(name==='paused')return classification==='PROXY_NOT_FORWARDING'&&!has('UPSTREAM_REQUEST')
 if(name==='beforeUpgrade')return classification==='DISCONNECT_BEFORE_UPGRADE'&&!has('UPSTREAM_UPGRADED')&&!has('TARGET_RECEIVED')
 if(name==='afterUpgrade')return classification==='NO_TARGET_OBSERVATION'&&has('UPSTREAM_HELD')&&has('PROXY_REQUEST_BYTES')&&!has('TARGET_RECEIVED')
 if(!has('PROXY_UPGRADED')||!has('UPSTREAM_UPGRADED')||!has('TARGET_RECEIVED'))return false
 if(name==='deadline15')return classification==='UPSTREAM_PENDING'&&!has('TARGET_RETURN')
 if(!has('TARGET_RETURN')||!has('UPSTREAM_REPLY_BYTES'))return false
 if(name==='afterReply')return classification==='DISCONNECT_AFTER_REPLY'&&!has('REPLY_MATCHED')
 if(name==='lostReply')return classification==='RETURN_NOT_FORWARDED'&&has('PROXY_HELD')&&!has('REPLY_MATCHED')
 return classification==='VERIFIED'&&has('PROXY_REPLY_BYTES')&&
  (name==='echo'||name==='forward16'&&at('TARGET_RETURN')-at('TARGET_RECEIVED')>=15500)
}
async function trace(name){
 const events=[],begin=performance.now(),dir=mkdtempSync(join(tmpdir(),'ecv-loop-'))
 const mark=step=>events.push({step,ms:Math.round(performance.now()-begin)})
 const {callMs}=scenarios[name]
 const cleanupMs=4000
 try{
  return await new Promise((resolve,reject)=>{
   const child=fork(fileURLToPath(new URL('./trace-child.mjs',import.meta.url)),[],{
    detached:true,cwd:dir,execArgv:[],stdio:['ignore','ignore','ignore','ipc'],
    env:{HOME:dir,PATH:process.env.PATH,WRANGLER_SEND_METRICS:'false'}})
   let timer,closing=false,expired=false,killed=false
   function kill(step){
    if(killed)return
    killed=true
    mark(step)
    clearTimeout(timer)
    if(child.pid)try{process.kill(-child.pid,'SIGKILL')}
    catch(error){if(error.code!=='ESRCH')reject(error)}
   }
   function closingDeadline(){
    if(closing)return
    closing=true
    clearTimeout(timer)
    timer=setTimeout(()=>kill('CLEANUP_TIMEOUT'),cleanupMs)
   }
   function send(value){child.send(value,err=>{if(err)kill('IPC_ERROR')})}
   timer=setTimeout(()=>kill('SETUP_TIMEOUT'),45000)
   child.once('error',()=>kill('SPAWN_ERROR'))
   child.once('close',exit=>{
    clearTimeout(timer)
    mark('EXIT')
    const cleanup=!killed&&exit===0&&events.some(e=>e.step==='DISPOSED')?'CLOSED':'UNCONFIRMED'
    const times=Object.fromEntries(events.map(({step,ms})=>[step,ms]))
    function diff(a,b){
     return times[a]===undefined||times[b]===undefined?null:times[b]-times[a]
    }
    const end=events.find(e=>['VERIFIED','CALL_TIMEOUT','CALL_ERROR'].includes(e.step))?.step
    const durations={
     setup:times.DISPATCH??null,
     call:diff('DISPATCH',end),
     loopback:diff('DISPATCH','LOOPBACK_RECEIVED'),
     upgrade:diff('PROXY_REQUEST','PROXY_UPGRADED'),
     upstreamUpgrade:diff('UPSTREAM_REQUEST','UPSTREAM_UPGRADED'),
     upstreamWork:diff('TARGET_RECEIVED','TARGET_RETURN'),
     returnForward:diff('UPSTREAM_REPLY_BYTES','PROXY_REPLY_BYTES'),
     afterUpgrade:diff('PROXY_UPGRADED',end),
     cleanup:diff('CLEANING','EXIT')
    }
    const result={name,callMs,cleanupMs,classification:resultFor(events),cleanup,exit,events,durations}
    resolve({...result,matched:matches(result)})
   })
   child.on('message',step=>{
    if(killed)return
    if(!stages.includes(step)){kill('INVALID_STAGE');return}
    if(expired&&!['CLEANING','CLEANUP_ERROR','DISPOSED'].includes(step)&&!step.endsWith('_DISPOSED'))return
    if(events.some(e=>e.step===step)){
     if(['CLIENT_READY','LOOPBACK_RECEIVED','TARGET_RECEIVED','TARGET_RETURN','VERIFIED'].includes(step))kill('REPEATED_CALL')
     return
    }
    mark(step)
    if(step==='CLIENT_READY'){
     clearTimeout(timer)
     mark('DISPATCH')
     timer=setTimeout(()=>{
      expired=true
      mark('CALL_TIMEOUT')
      closingDeadline()
      send('dispose')
     },callMs)
     send('once')
    }
    if(['VERIFIED','CALL_ERROR','SETUP_ERROR','CLEANING'].includes(step))closingDeadline()
   })
   send(name)
  })
 }finally{rmSync(dir,{recursive:true})}
}
export async function diagnose(mode){
 need(['darwin','linux'].includes(process.platform),'POSIX_REQUIRED')
 need(['diagnose','timing','verify'].includes(mode),'MODE')
 const names=Object.keys(scenarios).filter(name=>mode==='verify'||(mode==='timing')===!!scenarios[name].delay)
 const cases=[]
 for(const name of names)cases.push(await trace(name))
 const version=createRequire(import.meta.url)('wrangler/package.json').version
 return {scope:'LOOPBACK_ONLY',wrangler:version,node:process.version,remote:'NOT_RUN',production:'NOT_RUN',retry:false,
  commissioning:'UNKNOWN',recovery:'UNKNOWN',cases,matched:cases.every(c=>c.matched)}
}
