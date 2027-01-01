// Transparent one-connection loopback link for the synthetic fixture only.
// Count protocol boundaries in flight, never accumulate or export buffers.
import {createServer,connect} from 'node:net'
import {once} from 'node:events'
import {need} from './journal.mjs'

function boundary(response,ready){
 const expected=response?'HTTP/1.1 101 ':'GET '
 let seen=0,matched=0,done=false
 return chunk=>{
  if(done)return true
  for(const [i,byte] of chunk.entries()){
   if(seen<expected.length&&byte!==expected.charCodeAt(seen))throw Error('UNEXPECTED_PROTOCOL')
   seen++
   need(seen<=16384,'UPGRADE_TOO_LARGE')
   matched=byte===[13,10,13,10][matched]?matched+1:Number(byte===13)
   if(matched===4){
    done=true
    ready()
    return i+1<chunk.length
   }
  }
  return false
 }
}
export async function link(target,side,mark,fault){
 need(target.protocol==='http:'&&target.hostname==='127.0.0.1'&&Number(target.port)>0,'LOCAL_ONLY')
 const peer=new Set()
 let serving=false,shutdown=false
 const record=phase=>{if(!shutdown)mark(side+'_'+phase)}
 function cut(){for(const socket of peer)socket.destroy()}
 const server=createServer(down=>{
  if(serving){record('REPEAT_REFUSED');down.destroy();return}
  serving=true
  const up=connect({host:'127.0.0.1',port:Number(target.port)})
  for(const s of [down,up]){
   peer.add(s)
   s.on('error',()=>{record('SOCKET_ERROR');cut()})
   s.on('close',()=>{peer.delete(s);if(!shutdown&&peer.size){record('CLOSED');cut()}})
  }
  for(const [src,dst,response]of [[down,up,false],[up,down,true]]){
   const read=boundary(response,()=>record(response?'UPGRADED':'REQUEST'))
   let first=true
   src.on('data',chunk=>{
    if(shutdown)return
    let frame
    try{frame=read(chunk)}catch{record('PROTOCOL_ERROR');cut();return}
    if(!response&&fault==='disconnect-before'){
     record('CUT');cut();return
    }
    if(!response&&frame&&fault==='stall-request'){
     record('HELD');return
    }
    if(response&&frame&&first&&fault==='disconnect-return'){
     record('CUT');cut();return
    }
    if(response&&frame&&fault==='stall-return'){
     record('HELD');return
    }
    if(frame&&first){first=false;record(response?'REPLY_BYTES':'REQUEST_BYTES')}
    if(!dst.write(chunk)){
     src.pause()
     dst.once('drain',()=>src.resume())
    }
   })
   src.on('end',()=>dst.end())
  }
 })
 server.listen({port:0,host:'127.0.0.1'})
 await once(server,'listening')
 return {url:new URL('http://127.0.0.1:'+server.address().port),async close(){
  shutdown=true
  cut()
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
 }}
}
