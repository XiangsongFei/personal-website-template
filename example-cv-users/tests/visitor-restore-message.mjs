import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
const engines=await import(process.env.S5_PLAYWRIGHT_MODULE||'playwright');

for(const engine of ['chromium','webkit']){
 test(engine+' restore withdraws prior pictures and explains the required new grant',async t=>{
  const proc=spawn(process.execPath,['examples/visitor-lab/start.mjs'],{stdio:['pipe','pipe','inherit']});
  const done=once(proc,'exit');
  t.after(async()=>{proc.stdin.end('\n');assert.equal((await done)[0],0);});
  const [line]=await once(createInterface({input:proc.stdout}),'line');
  const urls=line.match(/http:\/\/127\.0\.0\.1:\d+\//g);
  assert.equal(urls.length,2);
  const b=await engines[engine].launch();t.after(()=>b.close());
  const page=await b.newPage(),guest=await b.newPage();
  await page.goto(urls[0]);page.setDefaultTimeout(8000);await page.locator('section img').first().waitFor();
  const click=async(key,pos)=>{
   const old=await page.locator('#notice').elementHandle();
   const prior=page.waitForResponse(r=>r.url()===urls[0]+'list');
   const target=pos===undefined?page:page.locator('section[data-position="'+pos+'"]');
   await target.locator('button[data-key="'+key+'"]').click();
   const response=await prior;
   assert.equal(response.status(),200);
   const body=await response.json();
   assert.ok(Number.isSafeInteger(body.stamp));
   // The local renderer keeps these bindings in the document's script scope.
   await page.waitForFunction('current.stamp === '+String(body.stamp)+' && !busy');
   assert.ok(await old.isVisible());
   assert.equal(await page.locator('section img').count(),body.items.length);
  };
  const count=async n=>{
   await guest.goto(urls[1]);await guest.waitForLoadState('networkidle');
   assert.equal(await guest.locator('section img').count(),n);
  };
  for(const i of [0,1,2])await click('grant',i);
  await count(0);await click('publish');await count(3);
  await click('up',2);await click('publish');await count(3);
  await click('restore');await count(0);
  const notice=await page.locator('#notice').innerText();
  assert.match(notice,/原公开图片已撤下/);
  assert.match(notice,/重新授权并主动发布/);
  assert.match(notice,/发布版本 2/);
  await click('publish');await count(0);
  await click('grant',1);await count(0);
  await click('publish');await count(1);
 });
}
