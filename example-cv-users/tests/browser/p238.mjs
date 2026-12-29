// Actual local Chrome + disposable PG17.12, no production calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generalFixture,button,editor,origin} from '../fixtures/s5-general.mjs';
import {fill,reserve,profile,names} from './s5-general.mjs';
import {projection} from '../fixtures/s5-visitor.mjs';
import {protectSyntheticSessions,localSignedReader} from '../fixtures/s5-p74-reader.mjs';
import {p74Install,p74Control} from '../../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../../scripts/s5/p75-install.mjs';
import {p76Install,p76Control} from '../../scripts/s5/p76-install.mjs';
import {publicationHistoryPath as path} from '../../lib/publication/committed-history.ts';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {TEST_PASSWORD,TEST_OTP} from '../auth-fixture.mjs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {privateTextHistoryPath} from '../../lib/history/v41-contract.ts';

test('P238 one account from public creation to private restore and explicit republication',{timeout:240000},async t=>{
 const root=resolve(process.env.P238_PUBLIC_DIST),pub='https://example-cv.com',out=process.env.P238_EVIDENCE;
 const {default:worker}=await import(join(root,'server/index.js'));
 const g=await generalFixture(t,{selfPublish:true,timezoneId:'UTC'});
 const {f}=g;
 await f.sql(projection);await protectSyntheticSessions(f);
 await f.sql(p74Install(f.actorHash));await localSignedReader(t,f);
 for(const op of ['path-on','visitor-on','publish-on'])await f.sql(p74Control(op));
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 const ctx=await g.context(1440),p=await ctx.newPage(),email='user-z@example.invalid';
 const step=async n=>{console.log('checkpoint',n);await p.screenshot({path:join(out,n+'.png')});};
 await ctx.route('**/*',async r=>{
  const q=r.request(),u=new URL(q.url());
  if(u.origin===pub){
   assert.equal(q.method(),'GET');
   if(u.pathname.startsWith('/brand03/'))return r.fulfill({path:join(root,'client',u.pathname)});
   const h=await worker.fetch(new Request(q.url()),{ASSETS:{fetch:async()=>new Response(null,{status:404})}},{waitUntil(){},passThroughOnException(){}});
   return r.fulfill({status:h.status,headers:Object.fromEntries(h.headers),body:await h.text()});
  }
  assert.ok(!q.postData()?.includes('ONLY_A_DEMONSTRATION'));
  if(u.origin===origin&&u.pathname==='/dashboard'&&u.searchParams.has('create')){
   const h=await g.dispatch(u.href,{method:'GET',headers:await q.allHeaders(),redirect:'manual'});
   assert.equal(h.status,303);const dest=h.headers.get('location');
   assert.ok(['/login?create=classic&lang=zh','/dashboard/editor?lang=zh#profile'].includes(dest));
   return r.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(dest)+')</script>'});
  }
  return r.fallback();
 });
 await p.goto(pub+'/?lang=zh');await p.locator('.pitch [data-action=create]').click();
 await p.waitForURL('**/login?create=classic&lang=zh');await step('01-create');
 await p.locator('.account-links a[href^="/register"]').click();
 await p.fill('[name=email]',email);await p.fill('[name=password]',TEST_PASSWORD);await p.fill('[name=confirmPassword]',TEST_PASSWORD);
 await p.click('form button[type=submit]');await p.waitForURL('**/verify-email**');
 await p.fill('[name=email]',email);await p.fill('[name=token]',TEST_OTP);await p.click('form button[type=submit]');
 await p.waitForURL('**/login?create=classic&lang=zh');
 await p.fill('[name=email]',email);await p.fill('[name=password]',TEST_PASSWORD);await p.click('form button[type=submit]');
 await p.waitForURL('**/dashboard/editor?lang=zh#profile');
 const field=l=>p.locator('[data-edit-field=name][data-edit-locale='+l+']');
 await field('zh').waitFor();assert.equal(await field('zh').inputValue(),'');
 await step('02-new-account');
 const scope=await p.evaluate(async key=>(await fetch('/dashboard/editor',{method:'HEAD'})).headers.get(key),workspaceScopeHeader);
 assert.ok(scope);
 const api=async(url,body)=>p.evaluate(async({url,body,scope,key})=>{
  const res=await fetch(url,{method:body?'POST':'GET',cache:'no-store',headers:{[key]:scope,'Content-Type':'application/json','X-Site-Preview':'private-owner'},body:body?JSON.stringify(body):undefined});
  if(!res.ok)throw Error(url+' '+res.status);return {body:await res.json()};
 },{url,body,scope,key:workspaceScopeHeader});
 const preview=async()=> (await api(savedPreviewPath)).body.snapshot;
 const a={id:'a',api,p,c:ctx,preview};
 const first=await fill(a);
 assert.ok(first.sections.filter(x=>['education','experience','projects'].includes(x.section)).every(x=>x.content.entries.length>0));
 await p.reload();await p.waitForFunction(v=>document.querySelector('[data-edit-field=name][data-edit-locale=zh]')?.value===v,names.a[0]);
 const toggle=async who=>p.locator('.dashboard-header').getByRole('button',{name:who,exact:true}).click();
 await field('en').fill('Synthetic pending');
 await toggle('English');assert.equal(await field('en').inputValue(),'Synthetic pending');
 await toggle('中文');assert.equal(await field('zh').inputValue(),names.a[0]);
 assert.deepEqual(await preview(),first);
 await field('en').fill(names.a[1]);
 await p.goto(pub+'/?lang=zh');await p.locator('.feature [data-action=edit]').click();
 await p.locator('dialog[open] [data-field=name]').fill('ONLY_A_DEMONSTRATION');
 await p.locator('dialog[open] [data-action=create]').click();await p.waitForURL('**/dashboard/editor?lang=zh#profile');
 await p.waitForFunction(v=>document.querySelector('[data-edit-field=name][data-edit-locale=zh]')?.value===v,names.a[0]);
 assert.deepEqual(await preview(),first);await step('03-bilingual');
 await p.goto(editor+'?preview=saved');await p.locator('.site-preview-revisions').waitFor();
 const choose=button(p,'打印 / 另存为 PDF');await choose.click();await p.locator('[name=print-email]').waitFor();
 assert.equal(await p.locator('.saved-print input:checked').count(),0);
 const event=p.waitForEvent('popup');await choose.click();const paper=await event;
 await paper.locator('.paper h2').first().waitFor();assert.match(await paper.innerText('body'),/陆知遥/);
 assert.doesNotMatch(await paper.innerText('body'),/ONLY_A_DEMONSTRATION|Synthetic pending|@example.invalid/);
 // Do not race the application's window.print() on the same page.
 const copy=await ctx.newPage();
 await copy.setContent(await paper.content());
 assert.equal(await copy.innerText('body'),await paper.innerText('body'));
 const exported=await copy.pdf({path:join(out,'saved.pdf'),preferCSSPageSize:true,printBackground:true});
 assert.equal(exported.subarray(0,5).toString(),'%PDF-');
 await copy.close();await paper.close();
 assert.deepEqual(await preview(),first);await step('04-private');
 await reserve(a,'atlas-z-test');await step('05-reserved');
 const act=async(begin,confirm)=>{
  await p.goto(editor+'?preview=publication');
  const panel=p.locator('.publication-workspace .text-release[data-release-phase=ready]');
  await panel.waitFor();await button(panel,begin).click();
  const d=p.locator('dialog.publication-review[open]');await d.waitFor();
  await d.getByRole('checkbox').check();await button(d,confirm).click();
  await panel.getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
 };
 await act('发布网站','确认发布');await step('06-published');
 await f.sql(p76Install(f.actorHash));await f.sql(p76Control(true));
 const snapshots=async()=> (await api(path,{action:'history-list',command:{tab:'versions',before:null}})).body.items;
 const detail=async revision=>{
  const {body}=await api(path,{action:'history-detail',command:{revision}});
  assert.equal(body.entry.revision,revision);
  assert.equal(body.entry.contact,false);assert.equal(body.entry.links,false);assert.equal(body.entry.email,false);
  assert.doesNotMatch(JSON.stringify(body),/ONLY_A_DEMONSTRATION|Synthetic pending|secret-a@/);
  return JSON.stringify(body);
 };
 assert.equal((await snapshots()).length,1);assert.match(await detail(1),/陆知遥/);
 await profile(a,'新版青洲');await act('更新网站','确认更新');await step('07-updated');
 assert.match(await detail(2),/新版青洲/);
 const change={target:a.target,section:'profile',operation:'restore',source_revision:1,basis:2,request_id:crypto.randomUUID()};
 await api(privateTextHistoryPath,change);
 assert.equal((await preview()).sections.find(x=>x.section==='profile').content.translations.zh.name,names.a[0]);
 assert.equal((await snapshots()).length,2);assert.match(await detail(2),/新版青洲/);
 await act('更新网站','确认更新');await step('08-republished');
 assert.equal((await snapshots()).length,3);assert.match(await detail(3),/陆知遥/);
 const latest=await preview();await g.logout(a);
 const again=await g.login('z');assert.deepEqual(await again.preview(),latest);
 await again.p.screenshot({path:join(out,'09-return.png')});await g.logout(again);
 console.log('one synthetic account, nine sections, three publications, private restore verified');
});
