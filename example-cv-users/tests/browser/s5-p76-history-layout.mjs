// Narrow presentation regression: actual local Chrome / PG17.12 and two
// committed synthetic publications. No external services or private real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {generalFixture,button,editor,origin} from '../fixtures/s5-general.mjs';
import {fill,reserve,profile,names} from './s5-general.mjs';
import {projection} from '../fixtures/s5-visitor.mjs';
import {protectSyntheticSessions,localSignedReader} from '../fixtures/s5-p74-reader.mjs';
import {p74Install,p74Control} from '../../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../../scripts/s5/p75-install.mjs';
import {p76Install,p76Control} from '../../scripts/s5/p76-install.mjs';
import {publicationHistoryHref} from '../../lib/history/publication-location.ts';

test('Publication history compact layout, two distinct tabs without a decorative line, mobile and preview',{timeout:120000},async t=>{
 const g=await generalFixture(t,{selfPublish:true,timezoneId:'UTC'});
 const {f}=g;
 await f.sql(projection);await protectSyntheticSessions(f);
 await f.sql(p74Install(f.actorHash));await localSignedReader(t,f);
 for(const op of ['path-on','visitor-on','publish-on'])await f.sql(p74Control(op));
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 await f.sql(p76Install(f.actorHash));await f.sql(p76Control(true));
 const a=await g.login('a'),p=a.p;
 await fill(a,false);await reserve(a,'history-layout');
 const submit=async(begin,confirm)=>{
   await p.goto(editor+'?preview=publication');
   const panel=p.locator('.publication-workspace .text-release[data-release-phase=ready]');
   await panel.waitFor();await button(panel,begin).click();
   const d=p.locator('dialog.publication-review[open]');await d.waitFor();
   await d.getByRole('checkbox').check();await button(d,confirm).click();
   await panel.getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
 };
 await submit('发布网站','确认发布');
 await profile(a,'合成更新版本');await submit('更新网站','确认更新');
 await p.goto(origin+publicationHistoryHref('activity'));
 const section=p.locator('.committed-publication-history'),rows=section.locator('.committed-history-list li');
 const nav=section.locator('.committed-history-tabs');
 await rows.nth(1).waitFor();
 assert.equal(await nav.evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
 assert.equal(await nav.locator('[aria-current=page]').evaluate(el=>getComputedStyle(el).backgroundColor===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()||getComputedStyle(el).getPropertyValue('--action-background').trim()===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()),true);
 assert.equal(await rows.first().locator('strong').innerText(),'更新发布');
 assert.equal(await nav.getByRole('link',{name:'发布记录',exact:true}).getAttribute('aria-current'),'page');
 assert.equal(await section.locator('.committed-history-current').count(),1);
 assert.equal(await rows.last().evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
 assert.match(await rows.first().locator('time').innerText(),/北京时间/);
 assert.equal(await section.evaluate(el=>el.getBoundingClientRect().width<=1025),true);
 if(process.env.S5_EVIDENCE)await section.screenshot({path:join(process.env.S5_EVIDENCE,'activity-desktop.png')});
 await nav.getByRole('link',{name:'已发布版本',exact:true}).click();
 await p.waitForURL('**'+publicationHistoryHref('versions'));await rows.nth(1).waitFor();
 assert.equal(await rows.first().locator('strong').innerText(),'发布版本 2');
 assert.equal(await nav.getByRole('link',{name:'已发布版本',exact:true}).getAttribute('aria-current'),'page');
 assert.equal(await nav.evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
 assert.equal(await nav.locator('[aria-current=page]').evaluate(el=>getComputedStyle(el).backgroundColor===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()||getComputedStyle(el).getPropertyValue('--action-background').trim()===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()),true);
 if(process.env.S5_EVIDENCE)await section.screenshot({path:join(process.env.S5_EVIDENCE,'versions-desktop.png')});
 await p.setViewportSize({width:390,height:844});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 assert.equal(await rows.first().evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 if(process.env.S5_EVIDENCE)await section.screenshot({path:join(process.env.S5_EVIDENCE,'versions-mobile.png')});
 await rows.last().getByRole('button',{name:'查看该版本',exact:true}).click();
 const d=p.locator('dialog.publication-review[open]');await d.waitFor();
 await d.getByRole('heading',{name:names.a[0],exact:true}).waitFor();
 await button(d,'关闭').click();
 await nav.getByRole('link',{name:'发布记录',exact:true}).click();
 await rows.nth(1).waitFor();
 assert.equal(await nav.evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
 assert.equal(await nav.locator('[aria-current=page]').evaluate(el=>getComputedStyle(el).backgroundColor===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()||getComputedStyle(el).getPropertyValue('--action-background').trim()===getComputedStyle(el).getPropertyValue('--dashboard-brand-dark').trim()),true);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await p.waitForLoadState('networkidle');
 // Default History page: on desktop the two buttons align with the right
 // edge of the same heading/description row, not under the copy.
 await p.setViewportSize({width:1440,height:900});
 await section.getByRole('link',{name:'全部历史记录',exact:true}).click();
 await p.waitForURL('**/dashboard/history');
 const launcher=p.locator('.history-workspace > .publication-history');
 await launcher.waitFor();
 const alignment=()=>launcher.evaluate(el=>{
   const row=el.getBoundingClientRect(),left=el.firstElementChild.getBoundingClientRect();
   const links=el.querySelector('.publication-history-links'),right=links.getBoundingClientRect();
   const [a,b]=[...links.querySelectorAll('a')].map(x=>x.getBoundingClientRect());
   return {rightAligned:Math.abs(row.right-right.right)<=2,
     sameRow:Math.abs((left.top+left.bottom)/2-(right.top+right.bottom)/2)<=2,
     sameButtonRow:Math.abs(a.top-b.top)<=2, gap:b.left-a.right,
     noOverflow:el.scrollWidth<=el.clientWidth+1};
 });
 assert.deepEqual(await alignment(),{rightAligned:true,sameRow:true,sameButtonRow:true,gap:6,noOverflow:true});
 if(process.env.S5_EVIDENCE)await p.locator('.history-workspace').screenshot({path:join(process.env.S5_EVIDENCE,'all-history-desktop.png')});
 await p.setViewportSize({width:390,height:844});
 assert.equal(await launcher.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 if(process.env.S5_EVIDENCE)await launcher.screenshot({path:join(process.env.S5_EVIDENCE,'all-history-mobile.png')});
 await launcher.getByRole('link',{name:'已发布版本',exact:true}).click();
 await p.waitForURL('**'+publicationHistoryHref('versions'));
 await rows.nth(1).waitFor();
 assert.equal(await rows.first().locator('strong').innerText(),'发布版本 2');
 await p.waitForLoadState('networkidle');
});
