// UI presentation test on disposable PG and synthetic account only.
// The history list uses fixed boundary timestamps; underlying timestamp
// transport, comparison and publication remain the normal local product path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generalFixture,button,website,editor} from '../fixtures/s5-general.mjs';
import {fill,profile,reserve,names} from './s5-general.mjs';
import {projection} from '../fixtures/s5-visitor.mjs';
import {protectSyntheticSessions,localSignedReader} from '../fixtures/s5-p74-reader.mjs';
import {p74Install,p74Control} from '../../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../../scripts/s5/p75-install.mjs';
import {privateTextHistoryPath} from '../../lib/history/v41-contract.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';

test('Beijing history presentation, midnight groups, accurate date filters and release time in a UTC browser',{timeout:180000},async t=>{
 const g=await generalFixture(t,{selfPublish:true,timezoneId:'UTC'});
 const {f}=g;
 await f.sql(projection);await protectSyntheticSessions(f);
 await f.sql(p74Install(f.actorHash));await localSignedReader(t,f);
 for(const op of ['path-on','visitor-on','publish-on'])await f.sql(p74Control(op));
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 const a=await g.login('a'),p=a.p;
 await fill(a,false);await profile(a,'Boundary revision 2');await profile(a,'Boundary revision 3');
 assert.equal(await p.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),'UTC');
 const boundary=[
  {revision:3,savedAt:'2026-12-26T16:00:00Z'},
  {revision:2,savedAt:'2026-12-25T16:00:00Z'},
  {revision:1,savedAt:'2026-12-25T15:59:00Z'}
 ];
 await a.c.route('**'+privateTextHistoryPath,async route=>{
  const input=route.request().postDataJSON();
  if(!['list','list_activity','list_saves','list_restores'].includes(input.operation))return route.fallback();
  assert.equal(input.target,a.target);
  assert.equal((await route.request().allHeaders())[workspaceScopeHeader.toLowerCase()],a.scope);
  let items=input.section==='profile'&&input.operation!=='list_restores'?boundary.filter(r=>input.source_revision===null||r.revision<input.source_revision):[];
  if(input.operation!=='list')items=items.map(row=>({...row,action:'save',sourceRevision:null}));
  await route.fulfill({status:200,contentType:'application/json',headers:{[workspaceScopeHeader]:a.scope,'cache-control':'private, no-store'},
    body:JSON.stringify({siteId:a.target,section:input.section,items,next:null})});
 });
 await p.goto(new URL('/dashboard/history',website).href);
 const rows=p.locator('.history-timeline .history-row');
 await rows.nth(2).waitFor();
 const groups=await p.locator('.history-timeline .history-day').allTextContents();
 assert.deepEqual(groups,['2026年12月27日','2026年12月26日','2026年12月25日']);
 const times=await rows.locator('time').evaluateAll(xs=>xs.map(x=>({text:x.textContent,title:x.title,raw:x.getAttribute('datetime')})));
 assert.equal(times[1].text,'00:00');assert.equal(times[2].text,'23:59');
 assert.deepEqual(times.map(x=>x.raw),boundary.map(x=>x.savedAt));
 assert.ok(times.every(x=>x.title.includes('北京时间')));
 await button(p,'日期 (北京时间)').click();await button(p,'自定义日期').click();
 await p.getByLabel('起始日期 (北京时间)',{exact:true}).fill('2026-12-26');
 await p.getByLabel('结束日期 (北京时间)',{exact:true}).fill('2026-12-26');
 await p.setViewportSize({width:390,height:844});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await p.setViewportSize({width:1440,height:900});
 await button(p,'应用筛选').click();
 await p.waitForFunction(()=>document.querySelectorAll('.history-timeline .history-row').length===1);
 assert.equal(await rows.locator('time').getAttribute('datetime'),boundary[1].savedAt);
 await rows.first().click();
 await p.locator('.history-dialog').getByText(/北京时间/).first().waitFor();
 await p.keyboard.press('Escape');
 await p.getByRole('tab',{name:'版本历史',exact:true}).click();
 await p.locator('.history-list .history-row time').first().waitFor();
 assert.ok((await p.locator('.history-list .history-row time').first().innerText()).includes('北京时间'));
 await reserve(a,'beijing-time-test');
 await p.goto(editor+'?preview=publication');
 const panel=p.locator('.publication-workspace .text-release[data-release-phase=ready]');
 await panel.waitFor();
 await button(panel,'发布网站').click();
 const dialog=p.locator('dialog.publication-review[open]');
 await dialog.waitFor();
 const expiry=dialog.locator('time');
 assert.equal(await expiry.evaluate(el=>el.textContent===new Date(el.dateTime).toLocaleTimeString('zh',{timeZone:'Asia/Shanghai'})+' 北京时间'),true);
 await dialog.getByRole('checkbox').check();await button(dialog,'确认发布').click();
 await panel.getByText('已发布',{exact:true}).waitFor();
 const pub=panel.locator('time').first();await pub.waitFor();
 assert.equal(await pub.evaluate(el=>el.textContent===new Date(el.dateTime).toLocaleString('zh',{timeZone:'Asia/Shanghai'})+' 北京时间'),true);
 await p.goto(website);await button(p,'更换网址').waitFor();
 const last=p.locator('.website-status time');
 assert.equal(await last.evaluate(el=>el.textContent===new Date(el.dateTime).toLocaleString('zh',{timeZone:'Asia/Shanghai'})+' 北京时间'),true);
});
