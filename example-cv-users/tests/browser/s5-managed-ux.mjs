// Run with a new synthetic workspace. Only app.dispatchFetch supplies HTTP responses.
// S5_UX_VIDEO=1 opts into a silent, page-only capture between login and logout.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {openBrowser,origin,withProductPage} from './s5-context.mjs';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';

const editor=origin+'/dashboard/editor';
const website=origin+'/dashboard/website';
const slug='ux-atlas';
const address='https://'+slug+'.sites.example.test';
const zh='沈禾',en='He Shen';
const school='南岸大学建筑与城市规划学院 · 城市步行与公共信息无障碍设计跨学科研究中心';
const institute='Southbank University School of Urban Planning and Inclusive Public Information Design';
const project='把一条街装进口袋 <沿街手册> & Wayfinding';
const description='从地铁出口到社区图书馆，我跟随第一次到访的读者走过这条街，把容易走错的路口标在折页上。\n'+
  '每段路线都包含坡度、路面材料和可休息的位置。与居民复核后，分别制作大字版和方便单手翻阅的口袋版。';
const field=(root,name,locale='zh')=>root.locator('[data-edit-field="'+name+'"][data-edit-locale="'+locale+'"]');
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const release=page=>page.locator('.text-release');
const ready=page=>page.locator('[data-release-phase=ready]').waitFor();
const widths=[360,390,768,1440];
const viewport=width=>({width,height:width<=390?844:900});

async function language(page,locale){
  await button(page.locator('.ui-locale-switch'),locale==='en'?'English':'中文').click();
  await page.locator(locale==='en'?'html[lang=en]':'html[lang=zh-CN]').waitFor({state:'attached'});
}

async function save(page){
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===origin+'/api/sites/resume-text/save'),
    page.locator('.editor-save').click(),
  ]);
  assert.equal(response.status(),200);
  assert.equal((await response.json()).state,'saved');
  await page.locator('.editor-change-summary').getByText(/已保存草稿/).first().waitFor();
}

async function addRecord(page,values){
  await page.locator('.editor-records > button.record-add').click();
  const row=page.locator('.record-list > li:has(.record-title[aria-expanded=true])');
  for(const [name,[chinese,english]] of Object.entries(values)){
    await field(row,name).fill(chinese);
    if(english)await field(row,name,'en').fill(english);
  }
}

async function languagesAtPreview(dialog,name){
  const selector=dialog.getByRole('combobox',{name:'内容语言'});
  await selector.selectOption('en');
  const canvas=dialog.locator('.public-preview');
  await canvas.locator('[data-site-section=education]').getByText(institute,{exact:true}).waitFor();
  assert.equal(await canvas.locator('h1').innerText(),'Résumé');
  assert.doesNotMatch(await canvas.innerText(),/沈禾|沿街手册|Your name|No local content/);
  await selector.selectOption('zh');
  await canvas.locator('h1').getByText(name,{exact:true}).waitFor();
}

async function published(page,name){
  await ready(page);
  await release(page).getByText('操作已确认。',{exact:true}).waitFor();
  assert.equal(await release(page).locator('.website-status-value').innerText(),name);
}

async function openReview(page,action){
  await button(release(page),action).click();
  const dialog=page.locator('dialog.publication-review[open]');
  await dialog.waitFor();
  assert.ok(await button(dialog,action).isDisabled());
  return dialog;
}

async function confirm(dialog,action){
  await dialog.locator('.publication-confirm input').check();
  await button(dialog,action).click();
  await dialog.waitFor({state:'hidden'});
}

async function visit(page,expected,lang='zh'){
  const response=await page.goto(address+(lang==='en'?'/en':'/'));
  assert.equal(response.status(),expected);
  assert.equal(response.headers()['cache-control'],'no-store');
  assert.doesNotMatch(await page.content(),/user-a@example\.invalid|AI Beta|未保存|请填写个人介绍|Add your introduction\./);
  if(expected===404){
    assert.doesNotMatch(await page.content(),/沈禾|沿街手册|Southbank University/);
    return;
  }
  assert.equal(await page.locator('html').getAttribute('lang'),lang==='en'?'en':'zh-CN');
  assert.equal(await page.locator('main img,main a[download],main a[href^="mailto:"]').count(),0);
  assert.equal(await page.locator('main #awards,main #skills').count(),0);
}

export async function runManagedUX(t,app){
  const open=await openBrowser(t,app);
  const client=await open(1440);
  const account=client.page;
  let step='login';
  const mark=name=>{step=name;t.diagnostic('Managed browser · '+name);};
  async function matrix(page,label,exercise){
    mark(label);
    for(const width of widths){
      step=label+' @ '+width;
      await page.setViewportSize(viewport(width));
      if(exercise)await exercise(width);
      const layout=await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        const nodes=[document.documentElement,...document.querySelectorAll('dialog[open],dialog[open] .public-preview,main.site-preview-page')];
        return nodes.map(node=>[node.tagName,node.clientWidth,node.scrollWidth]);
      });
      for(const [tag,clientWidth,scrollWidth] of layout)
        assert.ok(clientWidth>0&&scrollWidth<=clientWidth+1,step+' '+tag+' '+JSON.stringify(layout));
      await page.screenshot({path:join(process.env.S5_EVIDENCE,'ux-'+label+'-'+width+'.png'),animations:'disabled'});
    }
  }

  try{
    await account.goto(origin+'/login');
    await account.locator('.account-form button[type=submit]').waitFor();
    await matrix(account,'login',async()=>{
      assert.equal(await account.locator('input[name=email]').inputValue(),'');
      assert.equal(await account.locator('input[name=password]').inputValue(),'');
      await language(account,'en');
      await language(account,'zh');
    });
    await client.login('a');
    await withProductPage(client,async page=>{
      await matrix(page,'dashboard',async width=>{
        await language(page,'en');
        await page.getByRole('heading',{name:'My workspace',exact:true}).waitFor();
        await language(page,'zh');
        if(width<=768){
          await button(page,'打开导航').click();
          await page.locator('.dashboard-mobile-navigation a[href="/dashboard/website"]').waitFor();
          await button(page,'关闭导航').click();
        }
      });
      await page.locator('.dashboard-overview-status a[href="/dashboard/website"]').click();
      await ready(page);
      const panel=release(page);
      await page.getByText('签名接口 · 隔离测试',{exact:false}).first().waitFor();
      const input=page.locator('#release-slug');
      assert.equal(await panel.locator('.website-status-value').innerText(),'未发布');
      assert.equal(await panel.locator('a').count(),0);
      await input.fill('admin');
      assert.ok(await button(panel,'发布网站').isDisabled());
      await input.fill(slug);
      await button(panel,'发布网站').click();
      await panel.getByText(/请先保存.*姓名/).waitFor();
      assert.equal(await page.locator('dialog.publication-review').count(),0);
      await matrix(page,'empty');
      await page.locator('.website-management a[href="/dashboard/editor?preview=saved"]').click();
      const dialog=page.locator('dialog.site-preview-dialog[open]');
      const canvas=dialog.locator('.public-preview');
      await dialog.getByText('已确认保存的私人草稿').waitFor();
      assert.equal(await canvas.locator('h1').innerText(),'个人简历');
      assert.equal(await canvas.locator('[data-preview-example=true],.public-portrait,[data-preview-pdf-label]').count(),0);
      await button(dialog,'关闭预览').click();

      mark('edit independent text modules');
      await page.goto(editor+'#profile');
      await field(page,'name').fill(zh);
      assert.equal(await field(page,'name','en').inputValue(),'');
      await matrix(page,'editor',async()=>{
        await page.locator('.editor-save').click({trial:true});
      });
      await save(page);
      await page.setViewportSize(viewport(390));
      await page.goto(editor+'#education');
      await addRecord(page,{title:[school,institute],program:['信息设计硕士','MA in Information Design'],period:['2020 – 2022','2020 – 2022']});
      await save(page);
      await page.setViewportSize(viewport(768));
      await page.goto(editor+'#experience');
      await addRecord(page,{organization:['南岸读城工作室','Southbank Reading Studio'],title:['信息设计师','Information Designer'],
        period:['2024 至今','2024 – Present'],description:['与图书馆和社区共同制作步行地图。','Created walking maps with libraries and community groups.']});
      await addRecord(page,{organization:['城市无障碍研究室'],title:['研究助理'],period:['2022 – 2024'],description:['走访学校周边路口，记录通勤时段的视线遮挡。']});
      await save(page);
      await page.setViewportSize(viewport(360));
      await page.goto(editor+'#projects');
      await addRecord(page,{title:[project],period:['2025'],description:[description]});
      await save(page);

      await page.goto(editor+'#profile');
      await page.waitForFunction(value=>document.querySelector('[data-edit-field=name][data-edit-locale=zh]')?.value===value,zh);
      const working=zh+' · 尚未保存';
      await field(page,'name').fill(working);
      await button(page,'完整预览').click();
      await dialog.getByText('当前草稿含未保存修改').waitFor();
      assert.equal(await canvas.locator('h1').innerText(),working);
      await matrix(page,'current',async width=>{
        await dialog.getByRole('combobox',{name:'设备'}).selectOption(width===1440?'desktop':width===768?'tablet':'mobile');
      });
      await dialog.getByRole('combobox',{name:'来源'}).selectOption('saved');
      await dialog.getByText('已确认保存的私人草稿').waitFor();
      assert.equal(await canvas.locator('h1').innerText(),zh);
      assert.doesNotMatch(await canvas.innerText(),/尚未保存|请填写|暂无本地内容/);
      assert.equal(await canvas.locator('[data-preview-example=true],.public-portrait,[data-preview-pdf-label]').count(),0);
      await matrix(page,'saved',async width=>{
        await dialog.getByRole('combobox',{name:'设备'}).selectOption(width===1440?'desktop':width===768?'tablet':'mobile');
        await languagesAtPreview(dialog,zh);
      });
      await button(dialog,'关闭预览').click();
      assert.equal(await field(page,'name').inputValue(),working);
      await field(page,'name').fill(zh);
      await page.locator('.editor-change-summary [data-dirty=false]').waitFor();

      await page.goto(website);
      await ready(page);
      await input.fill(slug);
      assert.equal(await panel.locator('fieldset input[type=checkbox]:checked').count(),0);
      await matrix(page,'website',async()=>{
        await language(page,'en');
        await panel.getByText('Unpublished',{exact:true}).waitFor();
        await language(page,'zh');
        await button(panel,'发布网站').click({trial:true});
      });
      const review=await openReview(page,'发布网站');
      await review.getByText(zh,{exact:true}).first().waitFor();
      await review.getByText(/未填写英文姓名/).waitFor();
      assert.ok((await review.innerText()).includes(school));
      assert.equal(client.requests.filter(r=>r.method==='POST'&&r.path===j6OwnerPath).length,0);
      await matrix(page,'review',async()=>{
        await review.locator('.publication-confirm input').check();
        await button(review,'发布网站').click({trial:true});
        await review.locator('.publication-confirm input').uncheck();
        assert.ok(await button(review,'发布网站').isDisabled());
      });
      await confirm(review,'发布网站');
      await published(page,'已发布');
      assert.equal(await panel.locator('a').getAttribute('href'),address);
      await matrix(page,'published',async()=>button(panel,'撤回网站').click({trial:true}));
      await button(panel,'复制链接').click();
      await panel.getByText('链接已复制。').waitFor();

      await visit(page,200);
      assert.equal(await page.locator('h1').innerText(),zh);
      assert.equal(await page.locator('#experience article').count(),2);
      assert.ok((await page.locator('#education').innerText()).includes(school));
      assert.ok((await page.locator('#projects').textContent()).includes(description));
      assert.equal(await page.locator('#projects h3').innerText(),project);
      await matrix(page,'public-zh',async()=>{
        await page.locator('nav a[href="#projects"]').click();
        await page.locator('#projects:target').waitFor();
        await page.locator('nav a[href="#profile"]').click();
        await page.locator('#profile:target').waitFor();
      });
      await page.locator('.public-nav-language').click();
      // J6 carries the active section across languages.
      await page.waitForURL(address+'/en#profile');
      assert.equal(new URL(page.url()).pathname,'/en');
      assert.equal(new URL(page.url()).hash,'#profile');
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      assert.equal(await page.locator('h1').innerText(),'Résumé');
      assert.equal(await page.locator('#experience article').count(),1);
      assert.equal(await page.locator('#projects').count(),0);
      assert.doesNotMatch(await page.locator('main').innerText(),/沈禾|沿街手册|研究助理|Your name|No local content/);
      await matrix(page,'public-en');

      mark('update an incomplete English profile');
      await page.goto(editor+'#profile');
      await field(page,'name','en').fill(en);
      await save(page);
      await visit(page,200,'en');
      assert.equal(await page.locator('h1').innerText(),'Résumé');
      await page.goto(website);
      await ready(page);
      await panel.getByText(/待发布修改/).waitFor();
      await confirm(await openReview(page,'更新网站'),'更新网站');
      await published(page,'已发布');
      await visit(page,200,'en');
      assert.equal(await page.locator('h1').innerText(),en);
      await page.goto(website);
      await ready(page);
      const withdrawal=await openReview(page,'撤回网站');
      await matrix(page,'withdraw-confirm');
      await confirm(withdrawal,'撤回网站');
      await published(page,'已撤回');
      assert.equal(await panel.locator('a').count(),0);
      assert.equal(await input.inputValue(),slug);
      await matrix(page,'withdrawn',async()=>button(panel,'重新发布').click({trial:true}));
      await visit(page,404);
      await matrix(page,'not-found');
      await page.goto(website);
      await ready(page);
      await confirm(await openReview(page,'重新发布'),'重新发布');
      await published(page,'已发布');
      await visit(page,200,'en');
      assert.equal(await page.locator('h1').innerText(),en);
    });

    mark('logout and sign in again outside the recording');
    await account.bringToFront();
    await account.goto(origin+'/account');
    await button(account,'退出登录').click();
    await account.waitForURL('**/login');
    await client.login('a');
    await account.goto(website);
    await ready(account);
    assert.equal(await release(account).locator('.website-status-value').innerText(),'已发布');
    assert.equal(await release(account).locator('a').getAttribute('href'),address);
    await account.goto(editor+'?preview=saved');
    const restored=account.locator('dialog.site-preview-dialog[open]');
    await restored.getByText('已确认保存的私人草稿').waitFor();
    await restored.locator('h1').getByText(zh,{exact:true}).waitFor();
    await restored.getByRole('combobox',{name:'内容语言'}).selectOption('en');
    await restored.locator('h1').getByText(en,{exact:true}).waitFor();
    assert.deepEqual(client.requests.filter(r=>r.status>=400).map(r=>[r.path,r.status]),[[j6OwnerPath+'/review',400],['/',404]]);
    assert.equal(client.requests.filter(r=>r.path===j6OwnerPath&&r.method==='POST'&&r.status===200).length,4);
  }catch(error){
    console.error('N3 failed during',step,client.requests.slice(-6));
    throw error;
  }
}
