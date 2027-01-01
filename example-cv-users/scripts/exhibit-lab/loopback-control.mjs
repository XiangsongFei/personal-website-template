// Reproduce the first-call bridge on loopback. No Wrangler session or external service.
// The synthetic endpoint rejects every websocket upgrade on purpose.
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {target} from './journal.mjs'
const mode=process.argv[2]
if(!['node','worker','separate'].includes(mode))throw Error('TEST_MODE_REQUIRED')
const server=createServer()
server.on('upgrade',(req,socket)=>{
 console.log('SYNTHETIC_UPGRADE',new URL(req.url,'http://127.0.0.1').searchParams.get('MF-Binding'))
 socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const port=mode==='separate'?Number(process.argv[3]):server.address().port
const challenge=randomUUID(),run=randomUUID()
const mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,workers:[{
 name:'local',modules:true,compatibilityDate:'2026-08-15',script:readFileSync(new URL('./caller.mjs',import.meta.url),'utf8'),
 bindings:{RUN:run,CHALLENGE:challenge,METHOD:'run'},
 serviceBindings:{LAB:{name:target,entrypoint:'Recovery',remoteProxyConnectionString:new URL('http://127.0.0.1:'+port)}},
 outboundService(){throw Error('NO_EXTERNAL_FETCH')}
}]}))
try{
 const env=await mf.getBindings()
 console.log('READY')
 const timer=setTimeout(()=>console.log('IN_PROCESS_TIMER'),300)
 try{
  const result=mode==='worker'?mf.dispatchFetch('http://127.0.0.1/once',{method:'POST',headers:{'X-Run':run},body:challenge}):env.LAB.run(challenge)
  console.log('RETURNED_TO_LOOP')
  const reply=await result
  console.log('HTTP_STATUS',reply.status)
 }catch(error){console.log('CALL_REJECTED',error.name)}
 finally{clearTimeout(timer)}
}finally{server.close();await mf.dispose()}
