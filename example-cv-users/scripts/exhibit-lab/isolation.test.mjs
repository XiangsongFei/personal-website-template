import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inspect,reserve} from './journal.mjs'
import {runOnce} from './supervisor.mjs'
import {config} from './session.mjs'

function root(t){
 const d=mkdtempSync(join(tmpdir(),'ecv-synthetic-'))
 t.after(()=>rmSync(d,{recursive:true}))
 return d
}
async function experiment(mode,port){
 const path=fileURLToPath(new URL('./loopback-control.mjs',import.meta.url))
 const child=spawn(process.execPath,[path,mode,...(port?[String(port)]:[])],{
  stdio:['ignore','pipe','pipe'],detached:true,env:{PATH:process.env.PATH}})
 let out='',err='',timeout=false,timer
 const limit=ms=>{clearTimeout(timer);timer=setTimeout(()=>{timeout=true;process.kill(-child.pid,'SIGKILL')},ms)}
 limit(12000)
 child.stdout.on('data',chunk=>{
  out+=chunk
  if(mode==='node'&&out.includes('READY'))limit(1800)
 })
 child.stderr.on('data',chunk=>{err+=chunk})
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
 clearTimeout(timer)
 console.log(mode,{code,timeout,out})
 assert.match(out,/READY/,err)
 return {code,timeout,out}
}
test('direct sync bridge blocks its own transport, splitting processes or using a local Worker permits progress',async t=>{
 const a=await experiment('node')
 assert.equal(a.timeout,true)
 assert.doesNotMatch(a.out,/SYNTHETIC_UPGRADE|IN_PROCESS_TIMER|RETURNED_TO_LOOP/)
 const b=await experiment('worker')
 assert.equal(b.code,0)
 assert.match(b.out,/RETURNED_TO_LOOP/)
 assert.match(b.out,/SYNTHETIC_UPGRADE LAB/)
 assert.match(b.out,/HTTP_STATUS 500|CALL_REJECTED/)
 let upgrades=0
 const server=createServer()
 t.after(()=>server.close())
 server.on('upgrade',(_,socket)=>{upgrades++;socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')})
 await new Promise(done=>server.listen(0,'127.0.0.1',done))
 const c=await experiment('separate',server.address().port)
 assert.equal(c.code,0)
 assert.match(c.out,/CALL_REJECTED/)
 assert.equal(upgrades,1)
})
test('commissioning never reissued, one selected binding only, version change cannot reset attempts',async t=>{
 const path=root(t)
 assert.equal(inspect(path,'Commissioning').result,'UNKNOWN')
 assert.throws(()=>config('Commissioning'),/PREVIOUS/)
 assert.throws(()=>reserve(path,'Commissioning',randomUUID()),/PREVIOUS/)
 assert.throws(()=>config('constructor'),/UNKNOWN/)
 for(const role of ['Recovery','Withdrawal','MediaOwner','MediaWindow']){
  assert.deepEqual(config(role).services,[{binding:'LAB',service:'ecv-private-binding-lab',entrypoint:role,remote:true}])
  const result=await runOnce({root:path,id:randomUUID(),role})
  assert.equal(result.result,'VERIFIED')
  assert.equal(result.cleanup,'CLOSED')
  assert.equal(result.exit,0)
  await assert.rejects(runOnce({root:path,id:randomUUID(),role}),{code:'EEXIST'})
 }
})
test('hung Node child cannot block watchdog or lose durable intent',async t=>{
 const d=root(t)
 const script=join(d,'block.mjs')
 writeFileSync(script,`import {existsSync} from 'node:fs'
 process.once('message',()=>{
  process.once('message',()=>{
   if(!existsSync(${JSON.stringify(join(d,'Recovery/intent.json'))}))process.exit(2)
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0)
  })
  process.send({stage:'READY'})
 })`)
 const job={root:d,id:randomUUID(),role:'Recovery',runner:pathToFileURL(script),callMs:350,setupMs:4000}
 const both=await Promise.allSettled([runOnce(job),runOnce(job)])
 assert.equal(both[1].reason.code,'EEXIST')
 assert.equal(both[0].value.stage,'CALL_TIMEOUT')
 assert.equal(inspect(d,'Recovery').result,'UNKNOWN')
 await assert.rejects(runOnce(job),{code:'EEXIST'})
})
test('interrupted, conflicting or damaged receipts never verify',t=>{
 const d=root(t),role='Withdrawal',id=randomUUID()
 const ticket=reserve(d,role,id)
 assert.equal(inspect(d,role).result,'UNKNOWN')
 ticket.intent()
 const full={challenge:ticket.challenge,role,version:id,protocol:'exhibit-probe-v1'}
 ticket.finish({...full,challenge:randomUUID()},'MISMATCH')
 assert.equal(inspect(d,role).result,'UNKNOWN')
 const saved=readFileSync(join(d,role,'receipt.json'),'utf8')
 assert.ok(!saved.includes(id)&&!saved.includes(ticket.challenge))
 writeFileSync(join(d,role,'receipt.json'),'{')
 assert.equal(inspect(d,role).result,'UNKNOWN')
 assert.throws(()=>reserve(d,role,id),{code:'EEXIST'})
})
