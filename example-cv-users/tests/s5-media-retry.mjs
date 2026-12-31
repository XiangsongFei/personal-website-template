// Run after node scripts/s5/visitor-build.mjs. No external network or rate changes.
import assert from 'node:assert/strict'
import test from 'node:test'
import {trial} from './s5-portfolio-fixture.mjs'
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright')

test('a throttled thumbnail recovers once, a retired one never retries',async t=>{
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
 t.after(()=>browser.close())
 const origin='https://sites.example-cv.com/synthetic-alpine'
 const h=await trial(t,origin)
 for(const row of h.sections.projects.entries)await h.grant('project:'+row.id)
 await h.commit()
 const page=await browser.newPage({viewport:{width:1440,height:1200}})
 // Playwright's clock replaces resource timing entries with an empty array.
 // Drive only the long retry timer. Network and error events use the real clock.
 await page.addInitScript(()=>{
  const original=setTimeout.bind(window),native=Date.now.bind(Date)
  let offset=0
  Date.now=()=>native()+offset
  const timers=new Map()
  const clear=clearTimeout.bind(window)
  window.clearTimeout=key=>{timers.delete(key);clear(key)}
  window.setTimeout=(fn,ms,...args)=>{
   if(ms<10000||!ms)return original(fn,ms,...args)
   const key=original(()=>timers.delete(key),360000)
   timers.set(key,{deadline:Date.now()+ms,fn})
   return key
  }
  window.advance=ms=>{
   offset+=ms
   for(const [key,{deadline,fn}]of timers)if(deadline<=Date.now()){timers.delete(key);fn()}
  }
 })
 const times=new Map(),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const ordered=[]
 await page.route('**/*',async r=>{
  const url=r.request().url()
  if(!url.startsWith(origin)){errors.push('external');return r.abort()}
  if(url.endsWith('.thumb.webp')){
   if(!times.has(url))ordered.push(url)
   const n=(times.get(url)||0)+1;times.set(url,n)
   if(ordered.indexOf(url)===0&&n===1||ordered.indexOf(url)===2)return r.fulfill({status:429,headers:{'retry-after':'60'},body:''})
   if(ordered.indexOf(url)===1)return r.fulfill({status:404,body:''})
  }
  const out=await h.get(url.slice(origin.length))
  await r.fulfill({status:out.status,body:out.data,headers:{'content-type':out.headers['content-type']||'text/plain',
   'content-security-policy':out.headers['content-security-policy']||"default-src 'none'",'cache-control':'no-store'}})
 })
 await page.goto(origin)
 await page.waitForLoadState('networkidle')
 const advance=async ms=>{await page.evaluate(v=>window.advance(v),ms);await page.waitForLoadState('networkidle')}
 assert.equal(times.size,3)
 await advance(56000)
 assert.deepEqual([...times.values()],[1,1,1])
 await advance(14000)
 await page.locator('.public-project-image').first().waitFor({timeout:3000})
 await page.waitForFunction(()=>!document.body.innerText.includes('自动重试')&&!document.body.innerText.includes('Auto-retry'),undefined,{timeout:3000})
 await advance(90000)
 assert.deepEqual([...times.values()],[2,1,2])
 await page.locator('.public-project-image').first().evaluate(im=>im.decode())
 assert.equal(await page.locator('.public-project-image').count(),1)
 assert.deepEqual(errors,[])
})
