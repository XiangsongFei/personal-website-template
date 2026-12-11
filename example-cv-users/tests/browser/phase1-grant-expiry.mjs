// Targeted browser acceptance with an isolated Auth/RPC fixture and a synthetic recovery key.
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
let advanceProfile=false;
try {
  server=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},completeResponses:true,makeRuntime({bindings}){
      const ready=introductionRuntime({origin:bindings.USERS_APP_ORIGIN,receiptRecovery:true,combinedText:true,
        async filterRpcResponse(operation,args,response){
          if(!advanceProfile||operation!=='read_resume_text'||args.section_key!=='profile'||!response.ok)return response;
          const latest=await response.json();
          latest.revision++;
          latest.content.translations.zh.name='Newer saved version';
          return Response.json(latest);
        },
        makeRuntime:options=>runtime({...options,https:false,
          bindings:{...options.bindings,USERS_TEXT_RECOVERY_KEY:'a'.repeat(64)}})});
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
  const denied=()=>page.getByRole('status').filter({hasText:'当前权限不可用。尚未确认保存，可重新登录后检查。'}).first().waitFor();
  const navigation=()=>page.evaluate(()=>location.pathname);
  const saves=[];
  const recoveryStatuses=[];
  page.on('response',r=>{if(new URL(r.url()).pathname==='/api/sites/draft-recovery/key')recoveryStatuses.push(r.status());});
  page.on('request',q=>{
    const path=new URL(q.url()).pathname;
    if(q.method()==='POST'&&['/api/sites/resume-text/save','/api/sites/introduction'].includes(path))saves.push(path);
  });
  async function login(user='a', destination='/dashboard') {
    await page.locator('[name=email]').fill('user-'+user+'@example.invalid');
    await page.locator('[name=password]').fill(TEST_PASSWORD);
    await page.locator('form.account-form button[type=submit]').click();
    await page.waitForURL(origin+destination);
  }
  const marker='ecv:editor-recovery:v1';
  const stored=()=>page.evaluate(key=>sessionStorage.getItem(key),marker);
  const awaitCheckpoint=async()=>{
    try{await page.waitForFunction(key=>!!sessionStorage.getItem(key),marker);}
    catch(error){console.log({recoveryStatuses});throw error;}
  };
  const allow=()=>{
    fixture.controls.denied.delete(fixture.auth.ids.A);
    fixture.textFixture.controls.denied.delete(fixture.auth.ids.A);
  };
  await page.goto(origin+'/login');
  await login();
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
  await awaitCheckpoint();
  const backup=await stored();
  assert.ok(backup.includes('ciphertext')&&!backup.includes('阶段一未保存')&&!backup.includes('Unsaved after qualification expiry'));
  console.log('PASS grant expiry retains text and shows no saved receipt');

  page.on('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'重新登录',exact:true}).click();
  await page.waitForURL(origin+'/login?recoverEditor=1');
  assert.ok(await stored());
  allow();
  await login('a','/dashboard/editor');
  await profile.waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="name"][data-edit-locale="zh"]')?.value==='阶段一未保存资料');
  await select('introduction');
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="introduction"][data-edit-locale="en"]')?.value==='Unsaved after qualification expiry');
  assert.equal(await intro.inputValue(),'阶段一未保存介绍');
  let releaseKey,requestedKey;
  const keyRequested=new Promise(resolve=>{requestedKey=resolve;});
  const gate=new Promise(resolve=>{releaseKey=resolve;});
  const keyPath='**/api/sites/draft-recovery/key';
  const holdKey=async route=>{requestedKey();await gate;await route.continue();};
  await page.route(keyPath,holdKey);
  await page.goto(origin+'/dashboard/editor#profile');
  await page.reload();
  await keyRequested;
  await profile.waitFor();
  assert.equal(await profile.isDisabled(),true);
  releaseKey();
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="name"][data-edit-locale="zh"]')?.value==='阶段一未保存资料');
  await select('introduction');
  console.log('PASS profile stays read-only while its encrypted draft is being opened');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="introduction"][data-edit-locale="en"]')?.value==='Unsaved after qualification expiry');
  await act();
  await page.getByRole('status').filter({hasText:'已保存个人介绍。'}).waitFor();
  await select('profile');
  await act();
  await page.getByRole('status').filter({hasText:'已保存草稿。'}).first().waitFor();
  await page.waitForFunction(key=>!sessionStorage.getItem(key),marker);
  assert.equal(fixture.textFixture.writes,1);
  console.log('PASS same-account reauthentication, reload and verified save recover and then clear encrypted drafts');

  await profile.fill('Alice draft only');
  await awaitCheckpoint();
  await page.goto(origin+'/account');
  await page.getByRole('button',{name:'退出登录',exact:true}).click();
  await page.waitForURL(origin+'/login');
  assert.ok(await stored());
  await login('a');
  await page.goto(origin+'/dashboard/editor#profile');
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="name"][data-edit-locale="zh"]')?.value==='Alice draft only');
  await page.goto(origin+'/account');
  await page.getByRole('button',{name:'退出登录',exact:true}).click();
  await page.waitForURL(origin+'/login');
  await login('b');
  const oldKey=await stored();
  assert.ok(oldKey);
  await page.goto(origin+'/dashboard/editor#profile');
  await profile.waitFor();
  await page.waitForFunction(key=>!sessionStorage.getItem(key),marker);
  assert.notEqual(await profile.inputValue(),'Alice draft only');
  console.log('PASS same-account sign-out/sign-in restores; switching to Bob clears ciphertext without displaying Alice text');

  await profile.fill('Expired local draft');
  await awaitCheckpoint();
  await page.clock.setFixedTime(new Date(Date.now()+61*60_000));
  await page.reload();
  await profile.waitFor();
  await page.waitForFunction(key=>!sessionStorage.getItem(key),marker);
  assert.notEqual(await profile.inputValue(),'Expired local draft');
  console.log('PASS encrypted draft expires after one hour and is removed before restoration');

  await page.clock.setFixedTime(new Date());
  await profile.fill('Draft with unreadable backup');
  await awaitCheckpoint();
  await page.evaluate(key=>{
    const record=JSON.parse(sessionStorage.getItem(key));
    record.ciphertext=(record.ciphertext[0]==='0'?'1':'0')+record.ciphertext.slice(1);
    sessionStorage.setItem(key,JSON.stringify(record));
  },marker);
  await page.reload();
  await profile.waitFor();
  await page.waitForFunction(key=>!sessionStorage.getItem(key),marker);
  assert.notEqual(await profile.inputValue(),'Draft with unreadable backup');
  await profile.fill('New draft after recovery');
  await awaitCheckpoint();
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-edit-field="name"][data-edit-locale="zh"]')?.value==='New draft after recovery');
  console.log('PASS an unreadable encrypted record is cleared and later edits can be recovered');

  await profile.fill('Preserve this conflicting edit');
  await awaitCheckpoint();
  fixture.textFixture.controls.lost=true;
  await act();
  await page.getByRole('status').filter({hasText:'保存结果待核对'}).waitFor();
  advanceProfile=true;
  const checkpointRead=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/draft-recovery/key')&&r.ok());
  const sectionPath='**/api/sites/resume-text/profile';
  const holdRead=async route=>{await checkpointRead;await route.continue();};
  await page.route(sectionPath,holdRead);
  await page.reload();
  await page.getByRole('status').filter({hasText:'草稿版本或原回执需要核对'}).waitFor();
  assert.equal(await profile.inputValue(),'Preserve this conflicting edit');
  assert.equal(await page.getByRole('button',{name:'保存草稿',exact:true}).isEnabled(),false);
  assert.equal(fixture.textFixture.writes,2);
  console.log('PASS a newer server revision keeps its conflict even when the old pending marker is present');
} finally {
  await browser?.close();
  if(server)await server.close();
  rmSync(root,{recursive:true,force:true});
}
