import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id}from'node:crypto'
import {trial} from './s5-portfolio-fixture.mjs'
import {sampleText} from '../scripts/s47/full-text.mjs'
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')
test('S5 browser: real bilingual timeline, stable slots, one failure and retry',async t=>{
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
 t.after(()=>browser.close())
 const origin='https://sites.example-cv.com/synthetic-alpine'
 for(const count of [1,10,24,40]){
  const h=await trial(t,origin)
  const items=Array.from({length:count},(_,i)=>{
   const item=sampleText('projects').entries[0]
   item.id=id();item.position=i
   item.translations.zh.title='作品 '+i
   item.translations.en.title='Study '+i
   return item
  })
  h.sections.projects.entries=items
  const visible=items.filter((_,i)=>i%7!==3)
  for(const item of [...visible].reverse())await h.grant('project:'+item.id)
  await h.commit()
  const source=new Map()
  for(const width of [390,1440]){
   const ctx=await browser.newContext({viewport:{width,height:840},serviceWorkers:'block'})
   const errors=[];let limit=0
   const p=await ctx.newPage()
   p.on('pageerror',err=>errors.push(err.message))
   p.setDefaultTimeout(10000)
   let inject=count===10&&width===390
   await ctx.route('**/*',async r=>{
    const url=r.request().url()
    if(!url.startsWith(origin)){errors.push('external');return r.abort()}
    if(inject&&url.endsWith('.thumb.webp')){inject=false;return r.fulfill({status:503,body:''})}
    const out=await h.get(url.slice(origin.length))
    if(out.status===429){
     assert.equal(out.headers['retry-after'],'60')
     limit++
    }else if(out.status!==200)errors.push('HTTP '+out.status)
    await r.fulfill({status:out.status,body:out.data,headers:{'content-type':out.headers['content-type']||'text/plain','content-security-policy':out.headers['content-security-policy']||"default-src 'none'",'cache-control':'no-store'}})
   })
   for(const en of [false,true]){
    const res=await p.goto(origin+(en?'/en':''))
    assert.equal(res.status(),200)
    const images=p.locator('.public-project-image')
    if(!en&&count===10&&width===390){
     const retry=p.getByRole('button',{name:/重试/})
     await retry.waitFor()
     assert.ok(await images.count()>0);await retry.click()
    }
    // This fixture intentionally shares the same rate bucket across both
    // visitors. Observe the unchanged quota, then retry only failed images.
    if(count===40&&width===1440&&en){
     for(let y=0;y<=await p.evaluate(()=>document.body.scrollHeight)+750;y+=750){
      await p.evaluate(top=>scrollTo(0,top),y)
      await p.waitForTimeout(30)
     }
     await p.waitForLoadState('networkidle')
    }
    if(limit){
     console.log('rate-limited first load',count,width,limit)
     assert.equal(count,40)
     const retry=p.getByRole('button',{name:/重试|Retry/})
     await retry.first().waitFor()
     await new Promise(done=>setTimeout(done,61000))
     const rejected=await retry.count()
     assert.ok(rejected>0)
     for(let i=0;i<rejected;i++)await retry.first().click()
     console.log('manual retries after server cooldown',rejected)
     limit=0
    }
    assert.equal(await images.count(),visible.length)
    for(let j=0;j<visible.length;j++){
     const img=images.nth(j)
     await img.scrollIntoViewIfNeeded()
     await img.evaluate(im=>im.decode())
     const key=visible[j].id
     assert.equal(await img.getAttribute('alt'),visible[j].translations[en?'en':'zh'].title)
     const url=await img.getAttribute('src')
     if(source.has(key))assert.equal(source.get(key),url)
     source.set(key,url)
    }
    assert.equal(new Set(source.values()).size,visible.length)
    assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
    console.log(count,width,en?'en':'zh',visible.length)
   }
   const opened=p.waitForEvent('popup')
   await p.locator('a[href$=".detail.webp"]').first().click()
   const popup=await opened;await popup.waitForLoadState('load')
   assert.ok(await popup.locator('img').evaluate(img=>img.naturalWidth>0))
   await popup.close();await ctx.close()
   assert.deepEqual(errors,[])
  }
 }
})
