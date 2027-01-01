import {createClient} from './session.mjs'
if(!process.send)throw Error('SUPERVISOR_REQUIRED')
let client
async function finish(message){
 try{await client?.dispose()}catch{message.cleanup='UNCONFIRMED'}
 process.send(message,err=>{if(err)process.exitCode=1;process.disconnect()})
}
process.once('message',async setup=>{
 try{client=await createClient(setup)}catch{return finish({stage:'SETUP_ERROR'})}
 process.once('message',async command=>{
  if(command!=='call')return finish({stage:'STOPPED'})
  try{
   const receipt=await client.call()
   process.send({stage:'REPLY',receipt})
   return finish({stage:'CLOSED'})
  }catch{return finish({stage:'CALL_ERROR'})}
 })
 process.send({stage:'READY'})
})
