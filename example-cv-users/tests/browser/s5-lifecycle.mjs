import assert from 'node:assert/strict';
import test from 'node:test';
import {rehearsal} from '../fixtures/s5-rehearsal.mjs';
import {openBrowser,origin,editProfile} from './s5-context.mjs';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {rehearsalOrigin} from '../../lib/publication/text-review.ts';

const intro='.editor-introduction textarea[data-edit-locale="zh"]';
const preview='dialog .public-preview';
const button=(at,name)=>at.getByRole('button',{name,exact:true});
const site=origin+'/dashboard/website';
const primary='我用 Figma 整理社区导航设计方案。';
const refined='我使用 Figma 整理社区导航设计方案。';
const ready=page=>page.locator('[data-release-phase=ready]').waitFor();
async function saved(page,name){
  await page.goto(origin+'/dashboard/editor?preview=saved');
  await page.locator(preview+' h1').waitFor();
  assert.equal(await page.locator(preview+' h1').innerText(),name);
}
async function editIntro(page,zh,en){
  await page.goto(origin+'/dashboard/editor#introduction');
  await page.locator(intro).fill(zh);
  await page.locator('.editor-introduction textarea[data-edit-locale=en]').fill(en);
  await page.locator('.editor-save').click();
  await page.locator('.editor-change-summary').getByText(/已保存个人介绍/).waitFor();
}
async function review(page,action,name){
  await button(page.locator('.text-release'),action).click();
  const dialog=page.locator('dialog.publication-review');
  await dialog.waitFor();
  const confirm=button(dialog,action);
  assert.ok(await confirm.isDisabled());
  if(name)assert.equal(await dialog.locator('h1').innerText(),name);
  await dialog.getByRole('checkbox').check();
  return confirm;
}
async function send(page,action,name){
  const confirm=await review(page,action,name);
  await confirm.click();
  await ready(page);
  await page.getByText('操作已确认。',{exact:true}).waitFor();
}
async function visitor(page,slug,name,width,code=200){
  await page.setViewportSize({width,height:width<640?844:900});
  const response=await page.goto(rehearsalOrigin(slug)+'/');
  assert.equal(response.status(),code);
  assert.equal(response.headers()['cache-control'],'no-store');
  assert.doesNotMatch(await page.locator('body').innerText(),/user-[ab]@|Dashboard|AI Beta|草稿|未保存|请填写/);
  if(code===200){
    assert.equal(await page.locator('h1').innerText(),name);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
}

test('two browser accounts, private AI edits, publication, lost reply, update, withdrawal and republish',async t=>{
  const f=await rehearsal(origin);
  t.after(()=>f.mf.dispose());
  const open=await openBrowser(t,f.mf);
  const A=await open(),B=await open(390),V=await open();
  const a=A.page,b=B.page,v=V.page;
  let step='login';
  try{
    await A.login('a');await B.login('b');
    step='profile A';await editProfile(a,'林知夏','Alice Lin');
    step='profile B';await editProfile(b,'陈远舟','Bob Chen');
    await saved(a,'林知夏');await saved(b,'陈远舟');
    step='introduction';
    await editIntro(a,primary,'I design neighbourhood maps.');
    await a.reload();
    await a.waitForFunction(([selector,value])=>document.querySelector(selector)?.value===value,[intro,primary]);
    const other=await A.context.newPage();
    await saved(other,'林知夏');
    await other.locator(preview).getByText(primary).waitFor();
    step='AI refinement';
    await a.bringToFront();
    await a.locator(intro).click();
    await a.locator('.editor-introduction .editor-ai-menu summary').click();
    await button(a,'优化表达').click();
    const dialog=a.locator('dialog.s412-ai-dialog');
    await dialog.locator('.s412-ai-check input').check();
    await button(dialog,'查看建议').click();
    await button(dialog,'采用到未保存草稿').click();
    await dialog.getByText('已填写到草稿，尚未保存。').waitFor();
    await A.shot('adoption');
    await button(dialog,'关闭').click();
    assert.equal(await a.locator(intro).inputValue(),refined);
    await other.bringToFront();
    await other.locator(preview).getByText(primary).waitFor();
    assert.ok(!(await other.locator(preview).innerText()).includes(refined));
    assert.equal(f.accounts.get(f.auth.ids.A).revision,0);
    step='save and invalidate';
    await a.bringToFront();
    await a.locator('.editor-save').click();
    await a.locator('.editor-change-summary').getByText(/已保存个人介绍/).waitFor();
    await other.bringToFront();
    await other.locator(preview).getByText(refined).waitFor();
    await other.close();
    assert.doesNotMatch(await b.locator(preview).innerText(),/Figma|林知夏/);
    step='appearance';
    await a.goto(origin+'/dashboard/editor?preview=appearance');
    await a.locator('label.site-preview-palette').filter({hasText:'常青'}).click();
    await button(a,'保存外观').click();
    await a.getByText('已同步网站草稿外观。').waitFor();
    assert.equal(f.accounts.get(f.auth.ids.A).appearance.appearance.palette,'evergreen');
    step='website';
    await a.goto(site);await ready(a);
    await a.locator('#release-slug').fill('admin');
    assert.ok(await button(a,'发布网站').isDisabled());
    await a.locator('#release-slug').fill('alice');
    const confirm=await review(a,'发布网站','林知夏');
    assert.ok((await a.locator(preview).innerText()).includes(refined));
    await A.shot('review');
    assert.equal(f.accounts.get(f.auth.ids.A).revision,0);
    step='publication receipt loss';
    A.faults.drop=j6OwnerPath;
    await confirm.evaluate(el=>{el.click();el.click();});
    await a.locator('[data-release-phase=unknown]').waitFor();
    await A.shot('receipt-unknown');
    await a.reload();
    await button(a,'核对原操作').click();await ready(a);
    await a.getByText('操作已确认。',{exact:true}).waitFor();
    assert.equal(A.requests.filter(r=>r.path===j6OwnerPath&&r.method==='POST').length,1);
    assert.equal(f.accounts.get(f.auth.ids.A).revision,1);
    assert.ok(await a.locator('.text-release time').getAttribute('datetime'));
    assert.equal(await a.locator('.text-release a').getAttribute('href'),rehearsalOrigin('alice'));
    await a.bringToFront();
    await button(a,'复制链接').click();
    await a.getByText('链接已复制。').waitFor();
    await A.shot('published');
    const contactChoice=a.locator('.text-release .website-options input').first();
    await contactChoice.check();
    await button(a,'刷新状态').click();
    await ready(a);
    assert.equal(await contactChoice.isChecked(),true);
    await contactChoice.uncheck();
    step='B duplicate and publish';
    await b.goto(site);await ready(b);
    await b.locator('#release-slug').fill('alice');
    await button(b,'发布网站').click();
    await b.getByText(/网址已被占用/).waitFor();
    await b.locator('#release-slug').fill('bob');
    await send(b,'发布网站','陈远舟');
    assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await B.shot('mobile-status');
    step='public A and B';
    await visitor(v,'alice','林知夏',1440);
    assert.equal(await v.locator('.public-preview').getAttribute('data-preview-palette'),'evergreen');
    assert.ok((await v.locator('main').innerText()).includes(refined));
    await v.locator('.public-nav-language').click();
    await v.getByText('Alice Lin',{exact:true}).waitFor();
    await visitor(v,'bob','陈远舟',390);
    const bob=await v.locator('main').innerHTML();
    step='private update';
    await editIntro(a,'第二版 <地图> & Design\n'+'Atlas'.repeat(60),'Second edition');
    await visitor(v,'alice','林知夏',768);
    assert.ok((await v.locator('main').innerText()).includes(refined));
    await a.goto(site);await ready(a);
    await a.getByText(/有待发布修改/).waitFor();
    await send(a,'更新网站','林知夏');
    for(const width of [390,768,1440]){
      await visitor(v,'alice','林知夏',width);
      assert.match(await v.locator('main').innerText(),/第二版 <地图> & Design\nAtlas/);
      await V.shot('updated-'+width);
    }
    step='withdraw';
    await send(a,'撤回网站');
    await visitor(v,'alice','',390,404);
    assert.doesNotMatch(await v.locator('body').innerText(),/第二版|林知夏/);
    await V.shot('withdrawn');
    await visitor(v,'bob','陈远舟',390);
    assert.equal(await v.locator('main').innerHTML(),bob);
    await saved(a,'林知夏');
    assert.match(await a.locator(preview).innerText(),/第二版/);
    step='republish';
    await editIntro(a,'第三版 · 街区地图','Third edition');
    await a.goto(site);await ready(a);
    await send(a,'重新发布','林知夏');
    await visitor(v,'alice','林知夏',1440);
    assert.match(await v.locator('main').innerText(),/第三版/);
    assert.doesNotMatch(await v.locator('main').innerText(),/第二版|Figma/);
    assert.equal(f.accounts.get(f.auth.ids.A).revision,4);
    assert.equal(f.accounts.get(f.auth.ids.B).revision,1);
    assert.ok(f.admissions.size>0);
    assert.deepEqual([...A.requests,...B.requests,...V.requests].filter(r=>r.status>=400).map(r=>[r.path,r.status]),
      [[j6OwnerPath+'/review',409],['/',404]]);
  }catch(error){
    console.error('failed at',step);
    for(const [id,client] of Object.entries({A,B,V})){
      console.error(id,client.requests.slice(-4),(await client.page.locator('body').innerText()).slice(-480));
      await client.shot('error-'+id);
    }
    throw error;
  }
});

test('interrupted saves, unavailable preview and explicit same-key retry after a request never arrived',{timeout:35000},async t=>{
  const f=await rehearsal(origin);
  t.after(()=>f.mf.dispose());
  const open=await openBrowser(t,f.mf);
  const {page,login,faults,requests,shot}=await open(768);
  await login('a');
  await editProfile(page,'沈宁','Ning Shen');
  await page.goto(origin+'/dashboard/editor#introduction');
  await page.locator(intro).fill('第一次保存，回执丢失');
  faults.drop='/api/sites/introduction';
  await page.locator('.editor-save').click();
  await page.getByText(/保存结果待核对，修改仍保留/).waitFor();
  assert.equal(await page.locator(intro).inputValue(),'第一次保存，回执丢失');
  await button(page,'核对保存结果').click();
  await page.getByText(/原保存回执已确认/).waitFor();
  assert.equal(f.sites.get(f.auth.ids.A).draft_revision,1);
  // After all initial reads, isolate the failure to a preview retry.
  await saved(page,'沈宁');
  await page.locator(preview).getByText('第一次保存，回执丢失').waitFor();
  f.controls.readsFail=true;
  await page.locator('.site-preview-retry').click();
  await page.locator('.site-preview-status').getByText(/暂时无法读取已保存草稿/).waitFor();
  assert.equal(await page.locator(preview).count(),0);
  await shot('read-unavailable');
  f.controls.readsFail=false;
  await page.locator('.site-preview-retry').click();
  await page.locator(preview).getByText('第一次保存，回执丢失').waitFor();
  await page.goto(site);await ready(page);
  await page.locator('#release-slug').fill('ning');
  const publish=await review(page,'发布网站','沈宁');
  faults.before=j6OwnerPath;
  await publish.click();
  await button(page,'核对原操作').click();
  await button(page,'按原编号重试发布').waitFor();
  assert.equal(f.accounts.get(f.auth.ids.A).revision,0);
  await button(page,'按原编号重试发布').click();
  await ready(page);
  await page.getByText('操作已确认。',{exact:true}).waitFor();
  assert.equal(f.accounts.get(f.auth.ids.A).revision,1);
  assert.equal(f.accounts.get(f.auth.ids.A).receipts.size,1);
  assert.equal(requests.filter(row=>row.path===j6OwnerPath+'/receipt').length,1);
  assert.deepEqual(requests.filter(row=>row.status>=400),[{method:"GET",path:"/api/sites/resume-text/preview",status:503}]);
});

test('late translation cannot replace a newer field and sign-out clears private previews across tabs',{timeout:35000},async t=>{
  const f=await rehearsal(origin);
  t.after(()=>f.mf.dispose());
  const open=await openBrowser(t,f.mf);
  const {page,login,context,faults,requests}=await open();
  await login('a');
  await editProfile(page,'林知夏','Alice Lin');
  await editIntro(page,primary,'Initial English');
  await page.locator(intro).click();
  await page.locator('.editor-introduction .editor-ai-menu summary').click();
  await button(page,'重新翻译为英文').click();
  const dialog=page.locator('dialog.s412-ai-dialog');
  await dialog.locator('.s412-ai-check input').check();
  const hold={started:Promise.withResolvers(),resume:Promise.withResolvers()};
  faults.hold=hold;
  await button(dialog,'查看建议').click();
  const english=page.locator('.editor-introduction textarea[data-edit-locale=en]');
  try{
    await hold.started.promise;
    // Model an edit arriving while the original comparison dialog is open.
    await english.evaluate(el=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Later English');
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
  }finally{hold.resume.resolve();}
  await button(dialog,'采用到未保存草稿').click();
  await dialog.getByText(/本建议未采用/).waitFor();
  await button(dialog,'关闭').click();
  assert.equal(await english.inputValue(),'Later English');
  await page.locator('.editor-save').click();
  await page.locator('.editor-change-summary').getByText(/已保存个人介绍/).waitFor();
  const second=await context.newPage();
  await saved(second,'林知夏');
  await page.goto(origin+'/account');
  await button(page,'退出登录').click();
  await page.waitForURL('**/login');
  await second.locator(preview).waitFor({state:'hidden'});
  await login('b');
  await editProfile(page,'陈远舟','Bob Chen');
  await saved(page,'陈远舟');
  assert.doesNotMatch(await page.locator(preview).innerText(),/Figma|林知夏|Later English/);
  assert.ok(requests.some(row=>row.path==='/api/ai/suggest'&&row.status===200));
});
