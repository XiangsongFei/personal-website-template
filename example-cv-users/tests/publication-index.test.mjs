import assert from'node:assert/strict'
import test from'node:test'
import {resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,copyFileSync,constants}from'node:fs'
import {randomUUID as id}from'node:crypto'
import {publicationIndex}from'../lib/assets/publication-index.mjs'
const {publicSnapshot}=await import(resolve('lib/assets/visitor-portfolio.node.mjs'))
test('immutable position table bound to live pointer, generation and receipt',async()=>{
 const site=id(),origin='https://lab.invalid',dir=mkdtempSync(resolve(tmpdir(),'ecv-index-'))
 const projects=Array.from({length:24},(_,i)=>({id:id(),title:'Draft '+i}))
 const doc={site,origin,approved:true,published:true,name:'Demo',revision:1,projects,imageSlots:['avatar',...projects.map(x=>'project:'+x.id)]}
 const config={site,origin,project:publicSnapshot}
 const ptr={site,origin,generation:1,revision:1,published:true,approved:true}
 const receipt=()=>({site,generation:ptr.generation,revision:doc.revision,committed:true,order:doc.projects.map(p=>p.id)})
 const index=path=>publicationIndex(resolve(dir,path),{...config,pointer:async()=>({...ptr})})
 const one=index('current'),two=index('current')
 assert.equal(await one.publication(site),null)
 for(const alt of [{order:[]},{site:id()},{generation:0},{committed:false},{revision:2}])assert.throws(()=>one.prepare(1,doc,{...receipt(),...alt}),/MISMATCH/)
 assert.throws(()=>one.prepare(1,{...doc,imageSlots:doc.imageSlots.slice(0,-1)},receipt()),/MISMATCH/)
 one.prepare(1,doc,receipt());two.prepare(1,doc,receipt())
 assert.throws(()=>two.prepare(1,{...doc,name:'Changed'},receipt()),/MISMATCH/)
 assert.deepEqual(await two.publication(site),doc)
 copyFileSync(resolve(dir,'current'),resolve(dir,'backup'),constants.COPYFILE_EXCL)
 const oldReceipt=receipt()
 doc.projects.reverse();doc.imageSlots=['avatar',...doc.projects.map(p=>'project:'+p.id)]
 doc.revision++
 assert.throws(()=>one.prepare(1,doc,{...oldReceipt,revision:doc.revision}),/MISMATCH/)
 one.prepare(1,doc,receipt())
 assert.equal((await two.publication(site)).revision,1)
 ptr.revision=2
 assert.deepEqual(await two.publication(site),doc)
 one.close();two.close()
 const another=index('current')
 assert.deepEqual(await another.publication(site),doc)
 const old=index('backup')
 assert.equal(await old.publication(site),null)
 ptr.revision=1;ptr.generation++
 assert.equal(await old.publication(site),null)
 ptr.revision=2;another.prepare(ptr.generation,doc,receipt())
 assert.deepEqual(await another.publication(site),doc)
 let reads=0
 const race=publicationIndex(resolve(dir,'current'),{...config,pointer:async()=>({...ptr,revision:reads++?3:2})})
 assert.equal(await race.publication(site),null)
 ptr.published=false
 assert.equal(await another.publication(site),null)
 old.close();another.close();race.close()
})
