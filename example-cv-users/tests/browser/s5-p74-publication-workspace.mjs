// Local synthetic accounts and a disposable PostgreSQL only. The restoration
// must not enable legacy history or change the P7.4 confirmation contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {generalFixture,button,website,editor} from '../fixtures/s5-general.mjs';
import {fill,reserve,profile,names} from './s5-general.mjs';
import {projection} from '../fixtures/s5-visitor.mjs';
import {protectSyntheticSessions,localSignedReader} from '../fixtures/s5-p74-reader.mjs';
import {p74Install,p74Control} from '../../scripts/s5/p74-install.mjs';

const publication=editor+'?preview=publication';
const panel=p=>p.locator('.publication-workspace .text-release[data-release-phase=ready]');
test('restored independent owner publication workspace, live release and closed history', {timeout:180000},async t=>{
 const g=await generalFixture(t,{selfPublish:true});
 const {f}=g;
 await f.sql(projection);await protectSyntheticSessions(f);
 await f.sql(p74Install(f.actorHash));await localSignedReader(t,f);
 for(const op of ['path-on','visitor-on','publish-on'])await f.sql(p74Control(op));
 const a=await g.login('a'),b=await g.login('b',390);
 await fill(a,false);await fill(b,false);
 await reserve(a,'coastal-dot');await reserve(b,'snow-dot');
 for(const {p} of [a,b]){
   for(const name of ['网站状态','网站地址','网站管理'])await p.getByRole('heading',{name,exact:true}).waitFor();
   assert.equal(await p.getByRole('button',{name:'发布网站',exact:true}).count(),0);
 }
 if(process.env.S5_EVIDENCE)await a.p.screenshot({path:join(process.env.S5_EVIDENCE,'restored-my-website-desktop.png'),fullPage:true});
 const checkPrivacyLayout=async p=>{
   const geometry=await panel(p).locator('.website-options input[type=checkbox]').evaluateAll(inputs=>inputs.map(input=>{
     const r=input.getBoundingClientRect(),label=input.closest('label');
     return {width:r.width,height:r.height,display:getComputedStyle(label).display,labelHeight:label.getBoundingClientRect().height};
   }));
   assert.equal(geometry.length,3);
   for(const size of geometry){
     assert.ok(size.width>=15&&size.width<=18&&size.height>=15&&size.height<=18,JSON.stringify(size));
     assert.equal(size.display,'flex');assert.ok(size.labelHeight>=44);
   }
 };
 const open=async(p,name,address)=>{
   if(await button(p,'打开导航').isVisible())await button(p,'打开导航').click();
   await p.locator('a.dashboard-nav-item[href="/dashboard/editor?preview=publication"]:visible').click();
   await p.waitForURL(publication);
   await p.getByRole('heading',{name:'预览与发布',exact:true}).waitFor();
   await panel(p).waitFor();
   assert.equal(await p.locator('.website-workspace').count(),0);
   assert.equal(await panel(p).locator('#release-slug').count(),0);
   assert.match(await panel(p).innerText(),new RegExp(address));
   assert.equal(await panel(p).getByRole('checkbox',{checked:true}).count(),0);
   await checkPrivacyLayout(p);
   assert.equal(await p.locator('.publication-history').count(),1);
   await p.getByText('当前公开版本',{exact:true}).waitFor();
   await p.getByText('已保存内容',{exact:true}).waitFor();
   assert.equal(await p.locator('[data-publication-scenario]').count(),0);
   await button(p,'完整预览').click();
   const dialog=p.locator('dialog.site-preview-dialog[open]');
   await dialog.waitFor();
   // Saved private preview remains distinct from the current editor draft.
   await dialog.getByRole('combobox',{name:'来源'}).selectOption('saved');
   await dialog.getByRole('heading',{name,exact:true}).waitFor();
   await button(dialog,'关闭预览').click();
   await panel(p).waitFor();
 };
 // Enter the restored view from both the existing editor and My website.
 await a.p.goto(editor+'#profile');
 await a.p.getByRole('heading',{name:'个人资料',exact:true}).waitFor();
 await open(a.p,names.a[0],'coastal-dot');
 await a.p.locator('a.dashboard-nav-item[href="/dashboard/editor#profile"]:visible').click();
 await a.p.waitForURL(editor+'#profile');
 await a.p.getByRole('heading',{name:'个人资料',exact:true}).waitFor();
 await open(a.p,names.a[0],'coastal-dot');
 // Cold load must not depend on the My website route's CSS.
 await a.p.reload();await panel(a.p).waitFor();await checkPrivacyLayout(a.p);
 if(process.env.S5_EVIDENCE)await a.p.screenshot({path:join(process.env.S5_EVIDENCE,'restored-publication-desktop.png'),fullPage:true});
 await open(b.p,names.b[0],'snow-dot');
 assert.doesNotMatch(await panel(b.p).innerText(),/coastal-dot/);
 await b.p.reload();await panel(b.p).waitFor();await checkPrivacyLayout(b.p);
 if(process.env.S5_EVIDENCE)await b.p.screenshot({path:join(process.env.S5_EVIDENCE,'restored-publication-mobile.png'),fullPage:true});
 const confirm=async(p,begin,finish)=>{
   await button(panel(p),begin).click();
   const dialog=p.locator('dialog.publication-review[open]');await dialog.waitFor();
   const ok=button(dialog,finish);assert.ok(await ok.isDisabled());
   await dialog.getByRole('checkbox').check();await ok.click();
   await panel(p).getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
 };
 await confirm(a.p,'发布网站','确认发布');
 await panel(a.p).getByText('已发布',{exact:true}).waitFor();
 await panel(a.p).getByText('发布版本 1',{exact:true}).waitFor();
 await panel(a.p).getByText('与当前公开版本一致',{exact:true}).waitFor();
 if(process.env.S5_EVIDENCE)await a.p.screenshot({path:join(process.env.S5_EVIDENCE,'restored-publication-published-desktop.png'),fullPage:true});
 await profile(a,'保存未发布的变更');await a.p.reload();await panel(a.p).waitFor();
 await panel(a.p).getByText('发布版本 1',{exact:true}).waitFor();
 await panel(a.p).getByText('有待发布的已保存修改',{exact:true}).waitFor();
 assert.doesNotMatch(await panel(b.p).innerText(),/coastal-dot/);
 for(const [label,tab] of [['发布记录','activity'],['已发布版本','versions']]){
   await a.p.getByRole('link',{name:label,exact:true}).click();
   await a.p.waitForURL('**/dashboard/history?history=publication&tab='+tab);
   await a.p.getByText('暂时无法读取发布历史，请重试。',{exact:true}).waitFor();
   assert.doesNotMatch(await a.p.locator('.history-workspace').innerText(),/示例发布历史/);
   await a.p.locator('a.dashboard-nav-item[href="/dashboard/editor?preview=publication"]:visible').click();
   await panel(a.p).waitFor();
 }
 await confirm(a.p,'撤回网站','确认撤回');
 await panel(a.p).getByText('已撤回',{exact:true}).waitFor();
 await a.p.goto(website);
 await a.p.locator('.website-workspace .text-release[data-release-phase=ready]').waitFor();
 assert.equal(await a.p.locator('#release-slug').inputValue(),'coastal-dot');
 await a.p.getByRole('heading',{name:'我的网站',exact:true}).waitFor();
 for(const op of ['publish-off','visitor-off'])await f.sql(p74Control(op));
});
