import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {unstable_getMiniflareWorkerOptions} from 'wrangler'
import {config} from './session.mjs'
import {runOnce} from './supervisor.mjs'
import {inspect} from './journal.mjs'

function setup(t){
 const root=mkdtempSync(join(tmpdir(),'ecv-local-test-'))
 t.after(()=>rmSync(root,{recursive:true}))
 return root
}
test('pinned Wrangler interprets exactly one named remote binding, no session started',t=>{
 const file=join(setup(t),'wrangler.json')
 writeFileSync(file,JSON.stringify(config('MediaWindow')))
 const mock=new URL('http://127.0.0.1:12345/')
 const {workerOptions:{serviceBindings}}=unstable_getMiniflareWorkerOptions(file,undefined,{remoteProxyConnectionString:mock})
 assert.deepEqual(Object.keys(serviceBindings),['LAB'])
 assert.equal(serviceBindings.LAB.entrypoint,'MediaWindow')
 assert.equal(serviceBindings.LAB.name,'ecv-private-binding-lab')
 assert.equal(serviceBindings.LAB.remoteProxyConnectionString.href,mock.href)
})
for(const stage of ['SETUP_TIMEOUT','CALL_ERROR','RECEIPT_MISMATCH','CLEANUP_TIMEOUT']){
 test('independent watchdog and durable classification: '+stage,async t=>{
  const root=setup(t),path=join(root,'child.mjs'),role='MediaOwner'
  writeFileSync(path,`
   const stage=${JSON.stringify(stage)}
   const block=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0)
   process.once('message',({role,id,challenge})=>{
    if(stage==='SETUP_TIMEOUT')block()
    process.once('message',()=>{
     if(stage==='CALL_ERROR'){process.send({stage},()=>process.disconnect());return}
     const receipt={role,version:stage==='RECEIPT_MISMATCH'?'incorrect':id,challenge,protocol:'exhibit-probe-v1'}
     process.send({stage:'REPLY',receipt},()=>{
      if(stage==='CLEANUP_TIMEOUT')block()
      process.send({stage:'CLOSED'},()=>process.disconnect())
     })
    })
    process.send({stage:'READY'})
   })`)
  const id=randomUUID()
  const record=await runOnce({root,id,role,runner:pathToFileURL(path),setupMs:stage==='SETUP_TIMEOUT'?500:3500,cleanupMs:350})
  assert.equal(record.stage,stage)
  assert.equal(existsSync(join(root,role,'intent.json')),stage!=='SETUP_TIMEOUT')
  assert.equal(inspect(root,role).result,stage==='SETUP_TIMEOUT'?'NOT_SENT':stage==='CLEANUP_TIMEOUT'?'VERIFIED':'UNKNOWN')
  assert.ok(!readFileSync(join(root,role,'receipt.json'),'utf8').includes(id))
  await assert.rejects(runOnce({root,id,role}),{code:'EEXIST'})
 })
}
