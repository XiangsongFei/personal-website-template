import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {stripTypeScriptTypes} from 'node:module'
const source=readFileSync(new URL('../app/dashboard/recruitment/leave.ts',import.meta.url),'utf8')
const code=stripTypeScriptTypes(source).replace('export function initialWorkspaceRead','function initialWorkspaceRead')
function view(pathname,enterprise=true){
 const window=new EventTarget()
 const read=runInNewContext(code+'\ninitialWorkspaceRead',{window,location:{pathname},queueMicrotask,
  document:{querySelector:()=>enterprise}})
 return {read,fire:type=>window.dispatchEvent(new Event(type)),window}
}
test('only an enterprise shell defers its first read after a committed departure',()=>{
 for(const [path,company,expect] of [['/dashboard',true,0],['/dashboard/enterprise',true,0],['/dashboard',false,1],['/dashboard/management',true,1]]){
  const {read,fire}=view(path,company)
  let n=0
  fire('beforeunload')
  const cancel=read(()=>n++)
  assert.equal(n,expect)
  cancel()
  fire('pageshow')
  assert.equal(n,expect)
 }
})
test('cancelled navigation and page resume release a pending read only once',async()=>{
 const {window,fire,read}=view('/dashboard/enterprise')
 let n=0
 window.addEventListener('beforeunload',e=>e.preventDefault(),{once:true})
 window.dispatchEvent(new Event('beforeunload',{cancelable:true}))
 read(()=>n++)
 await Promise.resolve()
 assert.equal(n,1)
 fire('beforeunload')
 read(()=>n++)
 assert.equal(n,1)
 fire('pageshow')
 fire('focus')
 assert.equal(n,2)
})
