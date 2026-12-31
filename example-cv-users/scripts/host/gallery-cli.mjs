import {readFileSync}from'node:fs'
import {gallery,provision,enable,stop}from'./gallery.mjs'
import {listen}from'./listener.mjs'
import {assetId}from'../../lib/assets/contract.ts'
process.umask(0o077)
const [file,action='plan',target]=process.argv.slice(2)
const config=JSON.parse(readFileSync(file,'utf8'))
if(!assetId(config.site)||!Number.isSafeInteger(config.generation)||config.generation<1||
   !config.origin||!config.tls?.clients?.owner||!config.tls.clients.visitor||
   config.tls.clients.owner===config.tls.clients.visitor||!config.port)throw Error('INVALID_CONFIG')
if(action!=='plan'&&target!==config.site+'@'+config.generation)throw Error('EXPLICIT_SITE_AND_EPOCH_REQUIRED')
switch(action){
 case 'plan':
  console.log(JSON.stringify({origin:config.origin,generation:config.generation,expiresAt:config.expiresAt,
   actions:['init','enable','serve','stop'],writes:false}));break
 case 'init':provision(config,config.generation-1);break
 case 'enable':enable(config,JSON.parse(readFileSync(process.argv[5],'utf8')));break
 case 'stop':stop(config);break
 case 'serve':{
  const g=gallery(config)
  const server=await listen(config,{owner:r=>g.handle('owner',r),visitor:r=>g.handle('visitor',r)})
  console.log('Private gallery listening')
  const close=()=>server.close(()=>g.close())
  process.once('SIGTERM',close);process.once('SIGINT',close);break
 }
 default:throw Error('UNKNOWN_ACTION')
}
