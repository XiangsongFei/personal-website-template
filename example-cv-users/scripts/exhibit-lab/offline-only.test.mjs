import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runOnce} from './supervisor.mjs'
import {createClient} from './session.mjs'
const cli=fileURLToPath(new URL('./probe.mjs',import.meta.url))

test('both earlier attempts are unknown even if the Mac journal is absent',t=>{
 const home=mkdtempSync(join(tmpdir(),'ecv-check-'))
 t.after(()=>rmSync(home,{recursive:true}))
 for(const role of ['Commissioning','Recovery']){
  const child=spawnSync(process.execPath,[cli,'status',role],{encoding:'utf8',cwd:home,env:{HOME:home,PATH:process.env.PATH}})
  assert.equal(child.status,2)
  const {receipt,remote}=JSON.parse(child.stdout)
  assert.equal(remote,'NOT_RUN')
  assert.equal(receipt.result,'UNKNOWN')
  assert.equal(receipt.retry,false)
 }
 assert.deepEqual(readdirSync(home),[])
})

test('no CLI or runner can open a remote proxy, including previously unused roles',async t=>{
 const home=mkdtempSync(join(tmpdir(),'ecv-check-'))
 t.after(()=>rmSync(home,{recursive:true}))
 for(const role of ['Commissioning','Recovery','MediaWindow','Withdrawal','MediaOwner']){
  const child=spawnSync(process.execPath,[cli,'--mac-remote-lab',role,'invalid'],{encoding:'utf8',cwd:home,
   env:{PATH:process.env.PATH,HOME:home}})
  assert.equal(child.status,2)
  assert.equal(JSON.parse(child.stderr).code,'REMOTE_DISABLED')
  await assert.rejects(runOnce({root:home,role,remote:true}),/REMOTE_DISABLED/)
 }
 await assert.rejects(createClient({remote:true,role:'Recovery'}),/REMOTE_DISABLED/)
 assert.deepEqual(readdirSync(home),[])
})
