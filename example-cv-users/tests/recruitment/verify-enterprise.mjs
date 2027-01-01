// Compiled account pages and two documented synthetic verification receipts.
// Never request mail, issue a login or contact a remote server.
import test from 'node:test'
import assert from 'node:assert/strict'
import {runtime} from '../runtime.mjs'
import {env} from '../fixtures/product-text.mjs'
import {TEST_OTP} from '../auth-fixture.mjs'
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
test('after either confirmation receipt, enterprise registration continues with password login only',async t=>{
 const mf=runtime({bindings:env})
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
 t.after(async()=>{await browser.close();await mf.dispose()})
 const origin=env.USERS_APP_ORIGIN
 for(const [marker,next,want] of [['#enterprise','/account','/login?lang=en#enterprise'],
  ['#enterprise','/login','/login?lang=en#enterprise'],['','/account','/account'],['','/login','/login?lang=en']]){
  const tab=await browser.newPage()
  let submissions=0
  await tab.route('**/*',async r=>{
   const req=r.request(),url=new URL(req.url())
   assert.equal(url.origin,origin)
   if(url.pathname==='/api/account/verify-email'){
    submissions++
    return r.fulfill({json:{ok:true,code:next==='/account'?'confirmed':'confirmedSignInRequired',user:{id:crypto.randomUUID()},next}})
   }
   if(submissions&&req.isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<title>Local destination</title>'})
   const res=await mf.dispatchFetch(req.url(),{method:req.method(),redirect:'manual',headers:await req.allHeaders()})
   const headers=Object.fromEntries(res.headers)
   for(const key of ['content-encoding','content-length','set-cookie'])delete headers[key]
   await r.fulfill({status:res.status,headers,body:Buffer.from(await res.arrayBuffer())})
  })
  await tab.goto(origin+'/verify-email?lang=en'+marker)
  await tab.fill('[name=email]','synthetic@example.invalid')
  await tab.fill('[name=token]',TEST_OTP)
  await tab.press('[name=token]','Enter')
  await tab.waitForURL(u=>u.pathname!=='/verify-email',{timeout:7000})
  assert.equal(tab.url(),origin+want)
  assert.equal(submissions,1)
  await tab.close()
 }
})
