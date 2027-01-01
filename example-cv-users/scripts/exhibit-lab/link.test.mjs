// Loopback only. Hold the sender until the receiver has observed the exact
// prefix for split cases, instead of assuming TCP preserves write boundaries.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer,connect} from 'node:net'
import {once} from 'node:events'
import {PassThrough,Writable} from 'node:stream'
import {link,forwardDirection} from './link.mjs'

const request=Buffer.from('GET / HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
const response=Buffer.from('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
const frame=Buffer.from([0x81,0x01,0x41])

async function exercise(fault,split){
 const events=[],held=Promise.withResolvers(),connected=Promise.withResolvers()
 const server=createServer(socket=>connected.resolve(socket))
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const hop=await link(new URL('http://127.0.0.1:'+server.address().port),'PROXY',event=>{
  events.push(event)
  if(event.endsWith('_HELD'))held.resolve()
 },fault)
 const down=connect({host:'127.0.0.1',port:Number(hop.url.port)})
 const up=await connected.promise
 const sending=fault==='stall-request'
 const [sender,receiver,head]=sending?[down,up,request]:[up,down,response]
 const want=fault?head:Buffer.concat([head,frame])
 let count=0,correct=true
 const prefix=Promise.withResolvers()
 receiver.on('data',chunk=>{
  if(!chunk.equals(want.subarray(count,count+chunk.length)))correct=false
  count+=chunk.length
  if(count>=split)prefix.resolve()
 })
 const end=once(receiver,'end')
 try{
  if(!sending){
   const ready=once(up,'data')
   down.write(request)
   await ready
  }
  if(split){
   sender.write(head.subarray(0,split))
   await prefix.promise
   assert.equal(count,split)
   if(split<head.length)assert.equal(events.includes(sending?'PROXY_REQUEST':'PROXY_UPGRADED'),false)
  }
  sender.write(Buffer.concat([head.subarray(split),frame]))
  if(fault?.startsWith('stall-'))await held.promise
  if(fault!=='disconnect-return')sender.end()
  await end
  assert.equal(count,want.length,'downstream byte count')
  assert.ok(correct,'every forwarded byte matches')
  const signal=sending?'PROXY_REQUEST':'PROXY_UPGRADED'
  assert.equal(events.filter(x=>x===signal).length,1)
  if(fault){
   assert.ok(events.indexOf(signal)<events.indexOf(fault==='disconnect-return'?'PROXY_CUT':'PROXY_HELD'))
   assert.ok(!events.includes(sending?'PROXY_REQUEST_BYTES':'PROXY_REPLY_BYTES'))
  }
  return events.filter(x=>!x.endsWith('_CLOSED'))
 }finally{
  down.destroy()
  up.destroy()
  await hop.close()
  await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))
 }
}

for(const fault of ['stall-return','disconnect-return','stall-request',undefined]){
 test('same bytes and events for split and coalesced '+(fault??'normal response'),{timeout:5000},async()=>{
  const size=fault==='stall-request'?request.length:response.length
  const separate=await exercise(fault,size)
  for(const cut of [0,size-1,size-2,size-3,1])
   assert.deepEqual(await exercise(fault,cut),separate)
 })
}

// Deterministic stream writes in addition to real TCP, which can re-batch at will.
for(const failure of [false,true]){
 test('101 must complete its downstream write before any upgrade or frame event, write failure='+failure,async()=>{
  const source=new PassThrough()
  const events=[],started=Promise.withResolvers(),finish=Promise.withResolvers()
  const sink=new Writable({write(bytes,_encoding,cb){
   assert.ok(bytes.equals(response),'only the handshake may be written')
   started.resolve(cb)
  }})
  sink.on('error',err=>assert.equal(err.message,'synthetic write failure'))
  forwardDirection(source,sink,true,'stall-return',step=>{
   events.push(step)
   if(step==='HELD')finish.resolve()
  },()=>finish.resolve(),()=>false)
  source.write(Buffer.concat([response,frame]))
  const done=await started.promise
  assert.deepEqual(events,[])
  done(failure?Error('synthetic write failure'):undefined)
  await finish.promise
  assert.deepEqual(events,failure?['SOCKET_ERROR']:['UPGRADED','HELD'])
  source.destroy()
  sink.destroy()
 })
}
