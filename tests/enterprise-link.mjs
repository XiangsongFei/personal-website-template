// Local built Worker, offline assets and synthetic navigation targets only.
import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../dist/server/index.js'
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
for(const [locale,width]of [['zh',390],['en',1440]])for(const hr of [false,true]){
 test('brand hiring link '+locale+' '+(hr?'hr':'admin'),async t=>{
  const b=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
  t.after(()=>b.close())
  const p=await b.newPage({viewport:{width,height:913}})
  const origin='https://example-cv.com'
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url())
   if(u.origin!==origin)return r.fulfill({body:'Destination',contentType:'text/html'})
   if(u.pathname!=='/')return r.fulfill({path:'dist/client'+u.pathname})
   const html=await worker.fetch(new Request(u.href),{PUBLIC_HR_ENTRY:hr?'hr':'admin'},{waitUntil(){},passThroughOnException(){}})
   return r.fulfill({body:await html.text(),contentType:'text/html'})
  })
  await p.goto(origin+'/?lang='+locale)
  await p.locator('[data-action=hire]').first().click()
  await p.locator('dialog [data-action=login]').click()
  await p.waitForURL(u=>u.origin!==origin)
  assert.equal(p.url(),'https://'+(hr?'hr':'admin')+'.example-cv.com/login/enterprise?lang='+locale)
 })
}
