// Build the isolated visitor first. This case exercises actual failed image
// state in a second browser, including engines without Resource Timing status.
import assert from 'node:assert/strict';
import test from 'node:test';
import {trial} from './s5-portfolio-fixture.mjs';
const tools=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright');
for(const engine of ['chromium','webkit']){
 test(engine+' reopens only the selected failed thumbnail',async t=>{
  const browser=await tools[engine].launch();
  t.after(()=>browser.close());
  const origin='https://sites.example-cv.com/synthetic-alpine';
  const site=await trial(t,origin);
  for(const project of site.sections.projects.entries)await site.grant('project:'+project.id);
  await site.commit();
  const page=await browser.newPage({viewport:{width:1440,height:1200}});
  const calls=new Map(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=route.request().url();
   if(!url.startsWith(origin+'/')&&url!==origin){
    errors.push('unexpected origin');
    return route.abort();
   }
   if(url.endsWith('.thumb.webp')){
    const n=(calls.get(url)||0)+1;
    calls.set(url,n);
    if(n===1)return route.fulfill({status:429,headers:{'retry-after':'60','cache-control':'no-store'},body:''});
   }
   const result=await site.get(url.slice(origin.length));
   return route.fulfill({status:result.status,body:result.data,headers:{
    'content-type':result.headers['content-type']||'text/plain',
    'content-security-policy':result.headers['content-security-policy']||"default-src 'none'",
    'cache-control':'no-store'
   }});
  });
  await page.goto(origin);
  await page.waitForLoadState('networkidle');
  const retry=page.getByRole('button',{name:/重试|Retry/});
  assert.equal(await retry.count(),3);
  assert.deepEqual([...calls.values()],[1,1,1]);
  await retry.first().click();
  const image=page.locator('a[href$=".detail.webp"] img.public-project-image');
  await image.waitFor({timeout:6000});
  await image.evaluate(node=>node.decode());
  assert.equal(await image.count(),1);
  assert.equal(await retry.count(),2);
  assert.deepEqual([...calls.values()].sort(),[1,1,2]);
  assert.deepEqual(errors,[]);
  await page.close();
 });
}
