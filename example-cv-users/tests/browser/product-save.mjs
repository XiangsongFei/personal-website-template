// In-process Worker + synthetic identity and database. Never use a live host.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {env,setup} from '../fixtures/product-text.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';
const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
test('account text save checks its original scope, retains edits on a failed preflight and previews only saved content',async t=>{
  const f=await setup(t),origin=env.USERS_APP_ORIGIN;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const ctx=await browser.newContext({serviceWorkers:'block',locale:'zh-CN'});
  let writes=0, checks=0, interrupted=false;
  const errors=[];
  await ctx.route('**/*',async route=>{
    const r=route.request(),url=new URL(r.url());
    if(url.origin!==origin){errors.push('unexpected origin');return route.abort();}
    try {
      const headers=await r.allHeaders();
      if(headers['x-product-text-check']==='1'){
        checks++;
        if(interrupted)return route.fulfill({status:503,body:''});
      }
      if(r.method()==='POST'&&url.pathname===resumeTextPath+'/save')writes++;
      const response=await f.mf.dispatchFetch(r.url(),{method:r.method(),headers,redirect:'manual',body:r.postDataBuffer()??undefined});
      const out=Object.fromEntries(response.headers);
      if(response.headers.has('set-cookie'))out['set-cookie']=response.headers.getSetCookie().join('\n');
      await route.fulfill({status:response.status,headers:out,body:Buffer.from(await response.arrayBuffer())});
    }catch(error){errors.push(error.name);await route.abort();}
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.name));
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin+'/login');
  await page.locator('input[name=email]').fill('user-a@example.invalid');
  await page.locator('input[name=password]').fill(TEST_PASSWORD);
  await button('登录').click();
  await page.waitForURL(origin+'/dashboard');
  await page.goto(origin+'/dashboard/editor#profile');
  const field=lang=>page.locator('[data-edit-field="name"][data-edit-locale="'+lang+'"]');
  await field('zh').fill('林星河');
  await field('en').fill('Alex Lin');
  interrupted=true;
  const before=checks;
  await button('保存草稿').click();
  await page.getByRole('status').filter({hasText:'暂时无法核对登录状态。请保留本页，检查网络后重试。'}).first().waitFor();
  assert.ok(checks>before);assert.equal(writes,0);
  assert.equal(await field('zh').inputValue(),'林星河');
  interrupted=false;
  await button('保存草稿').click();
  await page.getByRole('status').filter({hasText:'已保存草稿。'}).first().waitFor();
  assert.equal(writes,1);assert.equal(f.db.writes,1);
  await page.goto(origin+'/dashboard');
  await page.locator('a[href="/dashboard/editor?preview=saved"]').click();
  const dialog=page.locator('dialog.site-preview-dialog[open]');
  await dialog.getByText('已确认保存的私人草稿',{exact:true}).waitFor();
  await dialog.getByText('林星河',{exact:true}).first().waitFor();
  await dialog.getByRole('combobox',{name:'内容语言'}).selectOption('en');
  await dialog.getByText('Alex Lin',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  assert.equal(writes,1);
});
