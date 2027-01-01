// Transparent one-connection loopback link for the synthetic fixture only.
// Count protocol boundaries in flight, never accumulate or export buffers.
import {createServer,connect} from 'node:net'
import {once} from 'node:events'
import {need} from './journal.mjs'

// -1: still in the head; 0: data only; positive: exact end of the head
// in this chunk. The scanner reports no delivery events.
function boundary(response){
 const expected=response?'HTTP/1.1 101 ':'GET '
 let seen=0,matched=0,done=false
 return chunk=>{
  if(done)return 0
  for(const [i,byte] of chunk.entries()){
   if(seen<expected.length&&byte!==expected.charCodeAt(seen))throw Error('UNEXPECTED_PROTOCOL')
   seen++
   need(seen<=16384,'UPGRADE_TOO_LARGE')
   matched=byte===[13,10,13,10][matched]?matched+1:Number(byte===13)
   if(matched===4){
    done=true
    return i+1
   }
  }
  return -1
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
   forwardDirection(src,dst,response,fault,record,cut,()=>shutdown)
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

export function forwardDirection(src,dst,response,fault,record,cut,stopped){
 const read=boundary(response)
 let first=true,writing=false,ended=false
 function forward(chunk,complete){
  // Wait for the writable callback, even without backpressure. A coalesced
  // frame can cut both sockets, so queuing the head alone is not enough.
  src.pause()
  writing=true
  dst.write(chunk,error=>{
   writing=false
   if(stopped())return
   if(error||dst.destroyed){record('SOCKET_ERROR');cut();return}
   complete()
   if(writing||dst.destroyed)return
   if(ended)dst.end()
   else src.resume()
  })
 }
 function data(bytes){
  if(!response&&fault==='stall-request'){record('HELD');return}
  if(response&&fault==='disconnect-return'){record('CUT');cut();return}
  if(response&&fault==='stall-return'){record('HELD');return}
  forward(bytes,()=>{
   if(first){first=false;record(response?'REPLY_BYTES':'REQUEST_BYTES')}
  })
 }
 src.on('data',chunk=>{
  if(stopped())return
  let end
  try{end=read(chunk)}catch{record('PROTOCOL_ERROR');cut();return}
  if(!response&&fault==='disconnect-before'){record('CUT');cut();return}
  if(end===0)return data(chunk)
  forward(end<0?chunk:chunk.subarray(0,end),()=>{
   if(end<0)return
   record(response?'UPGRADED':'REQUEST')
   if(end<chunk.length)data(chunk.subarray(end))
  })
 })
 src.on('end',()=>{ended=true;if(!writing)dst.end()})
}
