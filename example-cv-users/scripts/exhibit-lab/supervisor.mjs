import {fork} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {need,reserve,inspect} from './journal.mjs'

// No Wrangler runtime in this process. A blocked IPC peer cannot block this clock.
export async function runOnce({root,role,id,remote=false,setupMs=45000,callMs=15000,cleanupMs=4000,
 runner=new URL('./runner.mjs',import.meta.url)}){
 need(process.platform==='darwin'||process.platform==='linux','POSIX_REQUIRED')
 if(remote)need(process.env.ECV_BINDING_LAB==='approved-isolated-only'&&process.env.ECV_LAB_UNTRIED===role,'UNAPPROVED')
 const ticket=reserve(root,role,id)
 const dir=mkdtempSync(join(tmpdir(),'ecv-probe-'))
 try{
  return await new Promise((resolve,reject)=>{
   const child=fork(fileURLToPath(runner),[],{detached:true,cwd:dir,execArgv:[],
    stdio:['ignore','ignore','ignore','ipc'],env:{...(remote?process.env:{PATH:process.env.PATH,HOME:dir}),
      WRANGLER_SEND_METRICS:'false',WRANGLER_LOG:'error'}})
   let timer,ready=false,recorded=false,closed=false,diagnosis='STARTUP_EXIT',cleanup='UNCONFIRMED'
   function stop(reason){
    if(closed)return
    closed=true
    diagnosis=reason
    clearTimeout(timer)
    if(child.pid){
     try{process.kill(-child.pid,'SIGKILL')}
     catch(error){if(error.code!=='ESRCH')reject(error)}
    }
   }
   const arm=(ms,reason)=>{clearTimeout(timer);timer=setTimeout(()=>stop(reason),ms)}
   arm(setupMs,'SETUP_TIMEOUT')
   const send=value=>child.send(value,error=>{if(error)stop('IPC_ERROR')})
   child.once('error',()=>stop('CHILD_ERROR'))
   child.once('close',code=>{
    clearTimeout(timer)
    try{
     if(!recorded)ticket.finish(null,diagnosis)
     resolve({...inspect(root,role),stage:diagnosis,cleanup,exit:code})
    }catch(error){reject(error)}
   })
   child.on('message',message=>{
    if(closed)return
    try{
     if(message.stage==='READY'&&!ready){
      ticket.intent()
      ready=true
      diagnosis='CALL_OUTCOME_UNKNOWN'
      arm(callMs,'CALL_TIMEOUT')
      send('call')
     }else if(message.stage==='REPLY'&&ready&&!recorded){
      const rec=ticket.finish(message.receipt,'RECEIPT_MISMATCH')
      recorded=true
      diagnosis=rec.reason
      arm(cleanupMs,'CLEANUP_TIMEOUT')
     }else if(['CLOSED','CALL_ERROR','SETUP_ERROR'].includes(message.stage)){
      cleanup=message.cleanup??'CLOSED'
      if(!recorded)diagnosis=message.stage
     }else stop('UNEXPECTED_MESSAGE')
    }catch(error){stop('JOURNAL_ERROR');reject(error)}
   })
   send({role,id,remote,dir,challenge:ticket.challenge})
  })
 }finally{rmSync(dir,{recursive:true})}
}
