// Targeted closed-fixture regression for a business grant expiring during V40 editing.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
const root=mkdtempSync(join(tmpdir(),'phase1-grant-expiry-'));
let server,browser,fixture;
try {
  server=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},completeResponses:true,makeRuntime({bindings}){
      const ready=introductionRuntime({origin:bindings.USERS_APP_ORIGIN,receiptRecovery:true,combinedText:true,
        makeRuntime:options=>runtime({...options,https:false})});
      return {ready:ready.then(value=>{fixture=value;return value.mf.ready;}),
        dispose:async()=>{await (await ready).mf.dispose();},
        async dispatchFetch(target,init){return (await ready).mf.dispatchFetch(target,init);}};
    }});
  browser=await chromium.launch({executablePath:process.env.S47_CHROMIUM_PATH});
  const context=await browser.newContext({ignoreHTTPSErrors:true,locale:'zh-CN'});
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  const origin=server.origin;
  const select=section=>page.locator('.dashboard-sidebar a[href="#'+section+'"]').click();
  const field=(key,locale)=>page.locator('[data-edit-field="'+key+'"][data-edit-locale="'+locale+'"]');
  const denied=()=>page.getByRole('status').filter({hasText:'当前权限无法访问此草稿'}).first().waitFor();
  const navigation=()=>page.evaluate(()=>location.pathname);
  const saves=[];
  page.on('request',q=>{
    const path=new URL(q.url()).pathname;
    if(q.method()==='POST'&&['/api/sites/resume-text/save','/api/sites/introduction'].includes(path))saves.push(path);
  });
  await page.goto(origin+'/login');
  await page.locator('[name=email]').fill('user-a@example.invalid');
  await page.locator('[name=password]').fill(TEST_PASSWORD);
  await page.locator('form.account-form button[type=submit]').click();
  await page.waitForURL(origin+'/dashboard');
  await page.goto(origin+'/dashboard/editor#profile');

  const profile=field('name','zh');
  await profile.fill('阶段一未保存资料');
  await select('introduction');
  const intro=field('introduction','zh');
  await intro.fill('阶段一未保存介绍');
  const english=field('introduction','en');
  await english.fill('Unsaved after qualification expiry');
  await select('profile');

  // Business permission disappears independently of the account token/cookie.
  fixture.controls.denied.add(fixture.auth.ids.A);
  fixture.textFixture.controls.denied.add(fixture.auth.ids.A);
  const act=()=>page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await act();
  await denied();
  assert.equal(await profile.inputValue(),'阶段一未保存资料');
  await select('introduction');
  await act();
  await denied();
  assert.equal(await intro.inputValue(),'阶段一未保存介绍');
  assert.equal(await english.inputValue(),'Unsaved after qualification expiry');
  assert.equal(await navigation(),'/dashboard/editor');
  assert.equal(await page.getByRole('status').filter({hasText:/已保存草稿|已保存个人介绍/}).count(),0);
  assert.equal(fixture.textFixture.writes,0);
  assert.equal(fixture.sites.get(fixture.auth.ids.A).draft_revision,0);
  const account=await context.request.get(origin+'/account',{maxRedirects:0});
  assert.equal(account.status(),200);
  assert.deepEqual(saves,['/api/sites/resume-text/save','/api/sites/introduction']);
  console.log('PASS grant expiry retains bilingual fields in the open tab, keeps account login and shows no saved receipt');

  // A user-confirmed document reload clears editor memory by design.
  let warned=false;
  page.on('dialog',dialog=>{warned ||= dialog.type()==='beforeunload'; return dialog.accept();});
  await page.reload();
  await denied();
  const durable=await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}));
  assert.ok(!durable.includes('阶段一未保存')&&!durable.includes('Unsaved after qualification expiry'));
  fixture.controls.denied.delete(fixture.auth.ids.A);
  fixture.textFixture.controls.denied.delete(fixture.auth.ids.A);
  await page.reload();
  const restored=field('introduction','zh');
  await restored.waitFor();
  assert.notEqual(await restored.inputValue(),'阶段一未保存介绍');
  console.log(JSON.stringify({confirmedReloadKeepsUnsavedText:false,beforeUnloadWarningObserved:warned}));
} finally {
  await browser?.close();
  if(server)await server.close();
  rmSync(root,{recursive:true,force:true});
}
