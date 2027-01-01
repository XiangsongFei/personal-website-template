import {lab} from './isolate.mjs'
import {scenarios,stages} from './segments.mjs'
if(!process.send)throw Error('SUPERVISOR_REQUIRED')
function mark(step){
 if(!stages.includes(step))throw Error('INVALID_STAGE')
 if(process.connected)process.send(step)
}
process.once('message',async name=>{
 if(!Object.hasOwn(scenarios,name))throw Error('INVALID_CASE')
 const options=scenarios[name]
 let client,closing=false
 async function finish(){
  if(closing)return
  closing=true
  mark('CLEANING')
  if(options.fault==='cleanup')Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0)
  try{await client?.dispose();mark('DISPOSED')}
  catch{mark('CLEANUP_ERROR');process.exitCode=1}
  process.disconnect()
 }
 try{client=await lab(mark,options)}
 catch{mark('SETUP_ERROR');return finish()}
 process.once('message',async action=>{
  if(action!=='once')return finish()
  process.once('message',finish)
  try{await client.call();if(!closing)mark('VERIFIED')}
  catch{if(!closing)mark('CALL_ERROR')}
  await finish()
 })
 mark('CLIENT_READY')
})
