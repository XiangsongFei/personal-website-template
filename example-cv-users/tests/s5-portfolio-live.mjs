import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {trial} from './s5-portfolio-fixture.mjs'
for(const origin of ['https://synthetic-alpine.sites.example-cv.com','https://sites.example-cv.com/synthetic-alpine']){
 test('real S5 page, private until grant AND publication, independent withdrawal '+origin,async t=>{
  const h=await trial(t,origin)
  const image='project:'+h.sections.projects.entries[1].id
  const page=async(lang='')=>{
   const r=await h.get(lang);assert.equal(r.status,200)
   return r.data.toString()
  }
  await h.commit()
  assert.doesNotMatch(await page(),/\.webp/)
  await h.grant(image);await h.grant('avatar')
  assert.doesNotMatch(await page(),/\.webp/)
  await h.commit()
  const html=await page('/en')
  const paths=[...html.matchAll(/(?:href|src)="([^"]+\.webp)"/g)].map(m=>m[1].slice(origin.length))
  assert.equal(paths.length,3)
  assert.ok(html.includes('Record 1'))
  for(const value of Object.values(h.refs))assert.ok(!html.includes(value))
  const detail=paths.find(p=>p.endsWith('detail.webp'))
  for(const path of paths){
   const r=await h.get(path)
   assert.equal(r.status,200)
   assert.equal(r.headers['content-type'],'image/webp')
   assert.match(r.headers['cache-control'],/no-store/)
   assert.equal(r.data.subarray(8,12).toString(),'WEBP')
  }
  await h.grant(image,false)
  assert.equal((await h.get(detail)).status,404)
  assert.equal((await page()).match(/\.webp/g).length,1)
  h.restart()
  assert.equal((await h.get(detail)).status,404)
  await h.grant(image);await h.commit()
  assert.equal((await h.get(detail)).status,404)
  const fresh=(await page()).match(/href="([^"]+\.detail\.webp)"/)[1].slice(origin.length)
  assert.equal((await h.get(fresh)).status,200)
  h.proof.cacheCleared=false
  assert.doesNotMatch(await page(),/\.webp/)
  assert.equal((await h.get(fresh)).status,404)
  h.proof.cacheCleared=true
  await h.send('reference',{slot:image,revision:99,current:id()})
  assert.equal((await h.get(fresh)).status,404)
  await h.send('restore',{})
  assert.doesNotMatch(await page(),/\.webp/)
  h.rotate();assert.doesNotMatch(await page(),/\.webp/)
 })
}
