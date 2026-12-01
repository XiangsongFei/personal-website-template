import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';

const evidence=process.env.S48_EVIDENCE;
const playwright=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
const profileName='林见山 · 当前草稿';
const savedName='林见山 · 已保存';
const textInput=(root,field,locale='zh')=>root.locator('[data-edit-field="'+field+'"][data-edit-locale="'+locale+'"]');
const openSection=(page,section)=>page.locator('.dashboard-sidebar a[href="#'+section+'"]').click();
const websitePreview=page=>page.locator('.editor-preview');
const dialog=page=>page.getByRole('dialog',{name:'完整网站预览'});
const hero=root=>root.locator('[data-full-site] [data-site-section="profile"] h1');
const inputValue=(page,field,value)=>page.waitForFunction(([field,value])=>
  document.querySelector('[data-edit-field="'+field+'"][data-edit-locale="zh"]')?.value===value,[field,value]);
const labels={preview:'完整预览',close:'关闭预览',save:'保存草稿'};
const screenshots=[];
async function shot(name,page,details){
  if(!evidence)return;
  await page.screenshot({path:join(evidence,name+'.png'),animations:'disabled'});
  screenshots.push([name+'.png',details]);
}

async function fixture(){
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const origin='https://localhost:'+socket.address().port;
  const port=socket.address().port;
  await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
  const runtime=await introductionRuntime({port,origin,receiptRecovery:true,combinedText:true});
  await runtime.mf.ready;
  return {...runtime,origin};
}

async function login(page,origin,name){
  await page.goto(origin+'/login');
  await page.locator('[name=email]').fill('user-'+name+'@example.invalid');
  await page.locator('[name=password]').fill(TEST_PASSWORD);
  await page.locator('form.account-form button[type=submit]').click();
  await page.waitForURL(origin+'/dashboard');
}

async function title(page,expected){
  await hero(dialog(page)).getByText(expected,{exact:true}).waitFor();
}

async function layout(page,device,width){
  await page.waitForFunction(([device,width])=>{
    const site=document.querySelector('dialog[open] [data-full-site]');
    if(!site||site.dataset.siteLayout!==device)return false;
    return (device==='mobile'?site.clientWidth<=width:site.clientWidth>=width)&&site.clientHeight>100&&site.scrollHeight>site.clientHeight;
  },[device,width]);
}

async function scenario(name,engine,launch={}){
  const runtime=await fixture();
  const browser=await engine.launch(launch);
  const context=await browser.newContext({ignoreHTTPSErrors:true,locale:'zh-CN',viewport:{width:1480,height:940},serviceWorkers:'block'});
  try {
    const {origin}=runtime;
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    const errors=[], writes=[];
    page.on('pageerror',error=>errors.push(error.name));
    context.on('request',req=>{
      const path=new URL(req.url()).pathname;
      if(req.method()==='POST'&&path.startsWith('/api/sites/'))writes.push(path);
    });
    page.on('dialog',event=>event.accept());
    await login(page,origin,'a');
    assert.equal(await page.getByRole('button',{name:labels.preview,exact:true}).count(),0);
    await page.goto(origin+'/dashboard/editor#profile');
    await textInput(page,'name').fill(savedName);
    await textInput(page,'name','en').fill('Alex Lin · Saved');
    await page.getByRole('button',{name:labels.save,exact:true}).click();
    await page.getByRole('status').filter({hasText:'已保存草稿'}).waitFor();
    assert.equal(writes.length,1);
    await textInput(page,'name').fill(profileName);
    await textInput(page,'name','en').fill('Alex Lin · Working draft');
    await textInput(page,'shared:graduationValue','shared').fill('2026');
    await openSection(page,'introduction');
    const description='我设计面向教育和公共服务的数据工具，关注信息可访问性与长期维护。';
    await textInput(page,'introduction').fill(Array(8).fill(description).join('\n'));
    await textInput(page,'introduction','en').fill('I design accessible data tools for education and public services.');
    await openSection(page,'contact');
    await page.locator('button[data-view-option="site-text"]').click();
    await textInput(page,'educationLabel').fill('学习与研究');
    await textInput(page,'educationLabel','en').fill('Learning and Research');
    await textInput(page,'experienceLabel').fill('任职与实践');
    await textInput(page,'experienceLabel','en').fill('Work and Practice');
    await page.locator('button[data-view-option="links"]').click();
    await textInput(page,'shared:github','shared').fill('https://github.com/synthetic-portfolio');
    await page.locator('button[data-view-option="contact"]').click();
    await textInput(page,'availability').fill('欢迎就公共数据与无障碍协作联系。');
    for(const [section,field,zh,en] of [
      ['education','title','交互设计研究','Interaction Design'],
      ['experience','title','公共服务产品设计','Public Service Product Design'],
      ['projects','title','可访问性地图','Accessibility Map'],
      ['skills','title','协作与研究','Collaboration and Research'],
      ['awards','name','公共创新奖','Public Innovation Award'],
    ]){
      await openSection(page,section);
      await page.locator('.editor-records > button.record-add').click();
      const current=page.locator('.record-list li:has(.record-title[aria-expanded=true])');
      await textInput(current,field).fill(zh);
      await textInput(current,field,'en').fill(en);
      if(section==='projects')await textInput(current,'shared:href','shared').fill('javascript:noop()');
      if(section==='awards')await textInput(current,'shared:year','shared').fill('2026');
    }
    const entry=page.locator('.dashboard-header-actions').getByRole('button',{name:labels.preview,exact:true});
    assert.equal(await page.getByRole('button',{name:labels.preview,exact:true}).count(),1);
    if(name==='Chrome')await shot('chrome-entry',page,'顶栏完整预览入口及右侧实时预览');
    await entry.click();
    const overlay=dialog(page);
    await overlay.waitFor();
    await title(page,profileName);
    assert.equal(new URL(page.url()).hash,'#awards');
    const site=overlay.locator('[data-full-site]');
    const choose=(label,value)=>overlay.getByLabel(label,{exact:true}).selectOption(value);
    await layout(page,'desktop',660);
    const checkSize=async(width,height,mode)=>{
      await page.waitForFunction(([width,height,mode])=>{
        const frame=document.querySelector('.site-preview-viewport-shell');
        const site=frame?.querySelector('[data-full-site]');
        return frame?.offsetWidth===width&&frame.offsetHeight===height&&site?.dataset.siteLayout===mode;
      },[width,height,mode]);
    };
    const resize=async(label,value)=>{
      const input=overlay.getByRole('textbox',{name:label,exact:true});
      await input.fill(value);
      await input.press('Enter');
    };
    const introductionHeight=()=>site.locator('.public-intro').evaluate(node=>node.scrollHeight);
    const desktopIntroductionHeight=await introductionHeight();
    for(const [preset,width,height,mode] of [
      ['desktop',1440,900,'desktop'],['laptop',1280,800,'desktop'],
      ['tablet',768,1024,'desktop'],['mobile',390,844,'mobile'],
    ]){
      await choose('设备',preset);
      await checkSize(width,height,mode);
      if(name==='Chrome'&&preset==='tablet')await shot('chrome-tablet',page,'平板原始尺寸 768 × 1024 CSS px，适应窗口');
    }
    assert.ok(await introductionHeight()>desktopIntroductionHeight,'narrow viewport should wrap the same introduction');
    await resize('宽度','580');
    await resize('高度','640');
    await checkSize(580,640,'mobile');
    await overlay.getByRole('button',{name:'互换宽高'}).click();
    await checkSize(640,580,'mobile');
    await resize('宽度','740');
    await checkSize(740,580,'desktop');
    if(name==='Chrome')await shot('chrome-custom-viewport',page,'自定义原始视口 740 × 580 CSS px');
    for(const invalid of ['','-1','abc','17.5']){
      await resize('宽度',invalid);
      await checkSize(740,580,'desktop');
    }
    await resize('宽度','1');
    await resize('高度','9000');
    await checkSize(240,2560,'mobile');
    await overlay.getByRole('button',{name:'互换宽高'}).click();
    await checkSize(2560,240,'desktop');
    await choose('设备','desktop');
    for(const zoom of ['100','85','70','fit']){
      await choose('缩放',zoom);
      await checkSize(1440,900,'desktop');
      const frame=await overlay.locator('.site-preview-viewport-shell').evaluate(node=>({
        effective:node.getBoundingClientRect().width/node.offsetWidth,root:document.documentElement.scrollWidth,window:innerWidth,
      }));
      if(zoom==='fit')assert.ok(frame.effective<1&&frame.effective>.2);
      else assert.ok(Math.abs(frame.effective-Number(zoom)/100)<.01);
      assert.ok(frame.root<=frame.window+2);
    }
    for(const section of ['profile','introduction','education','experience','projects','skills','awards','contact'])
      assert.equal(await site.locator('[data-site-section="'+section+'"]').count(),1);
    for(const value of ['学习与研究','任职与实践','交互设计研究','公共服务产品设计','可访问性地图','协作与研究','公共创新奖','欢迎就公共数据与无障碍协作联系。'])
      await site.getByText(value,{exact:true}).first().waitFor({state:'attached'});
    assert.equal(await site.locator('a[href^="javascript:"]').count(),0);
    assert.equal(await site.locator('a[href="https://github.com/synthetic-portfolio"]').count(),1);
    assert.equal(await hero(overlay).locator('[data-preview-edit-feedback]').count(),1);
    await overlay.getByRole('checkbox',{name:'显示填写示例'}).uncheck();
    assert.equal(await site.locator('[data-preview-example=true]').count(),0);
    if(name==='Chrome')await shot('chrome-desktop',page,'Chrome 桌面完整预览和当前草稿');
    await choose('设备','mobile');
    await layout(page,'mobile',392);
    await choose('内容语言','en');
    await title(page,'Alex Lin · Working draft');
    await site.getByText('Learning and Research',{exact:true}).waitFor({state:'attached'});
    await choose('缩放','85');
    await site.locator('[data-preview-nav="experience"]').click();
    await page.waitForFunction(()=>document.querySelector('dialog[open] [data-full-site]')?.scrollTop>100);
    await choose('缩放','fit');
    if(name==='Chrome'){
      await page.setViewportSize({width:430,height:870});
      await layout(page,'mobile',392);
      await shot('chrome-mobile-en',page,'Chrome 手机窗口内的英文预览与滚动定位');
      await page.setViewportSize({width:1480,height:940});
    }
    await choose('内容语言','zh');
    await overlay.getByRole('button',{name:'网站外观',exact:true}).click();
    const pick=(group,option)=>overlay.getByRole('group',{name:group,exact:true}).getByText(option,{exact:true}).click();
    await pick('配色','常青');
    assert.equal(await site.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(247, 250, 246)');
    await pick('配色','靛蓝');
    assert.equal(await site.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(250, 249, 255)');
    await pick('字体','阅读衬线');
    await pick('排版','紧凑');
    await overlay.getByRole('checkbox',{name:'技能',exact:true}).uncheck();
    assert.equal(await site.locator('[data-site-section="skills"]').isVisible(),false);
    assert.equal(await site.locator('[data-preview-nav="skills"]').count(),0);
    assert.equal(await site.getAttribute('data-preview-palette'),'indigo');
    assert.equal(await site.getAttribute('data-preview-font'),'reading');
    await choose('设备','desktop');
    if(name==='Chrome'){
      await site.locator('[data-preview-nav="profile"]').click();
      await shot('chrome-appearance',page,'Chrome 靛蓝主题、衬线字体、紧凑排版及栏目开关');
    }
    await pick('配色','纯白');
    assert.equal(await site.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 255, 255)');
    if(name==='Chrome')await shot('chrome-white',page,'纯白主题');
    await pick('配色','自定义');
    const background=overlay.getByRole('textbox',{name:'背景色 HEX'});
    const accent=overlay.getByRole('textbox',{name:'强调色 HEX'});
    await background.fill('#1d2733');
    await accent.fill('#1c2632');
    await overlay.getByText('强调色对比度不足，文字使用易读颜色。',{exact:true}).waitFor();
    assert.equal(await site.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(29, 39, 51)');
    assert.equal(await hero(overlay).evaluate(node=>getComputedStyle(node).color),'rgb(255, 255, 255)');
    assert.equal(await site.locator('.public-intro p').first().evaluate(node=>getComputedStyle(node).color),'rgb(210, 212, 214)');
    assert.equal(await site.locator('.public-date b').first().evaluate(node=>getComputedStyle(node).color),'rgb(255, 255, 255)');
    assert.equal(await site.locator('.public-contact h2').evaluate(node=>getComputedStyle(node).color),'rgb(255, 255, 255)');
    assert.equal(await site.locator('.public-section h3').first().evaluate(node=>getComputedStyle(node).color),'rgb(255, 255, 255)');
    assert.equal(await site.locator('.public-graduation > span').first().evaluate(node=>getComputedStyle(node).color),'rgb(210, 212, 214)');
    assert.equal(await site.evaluate(node=>getComputedStyle(node.querySelector('.public-nav-home')).color),'rgb(255, 255, 255)');
    await accent.fill('#9de8cb');
    await accent.press('Enter');
    assert.equal(await site.evaluate(node=>getComputedStyle(node.querySelector('.public-nav-home')).color),'rgb(157, 232, 203)');
    await background.fill('invalid');
    await background.press('Enter');
    assert.equal(await background.inputValue(),'#1d2733');
    if(name==='Chrome')await shot('chrome-custom-theme',page,'自定义深色背景、强调色及紧凑外观面板');
    await overlay.getByRole('button',{name:'恢复默认外观'}).click();
    assert.equal(await site.getAttribute('data-preview-palette'),'default');
    assert.equal(await site.locator('[data-site-section="skills"]').isVisible(),true);
    for(const name of ['个人介绍','教育经历','工作经历','项目经历','技能','荣誉奖项']){
      const toggle=overlay.getByRole('checkbox',{name,exact:true});
      await toggle.uncheck();
      await toggle.check();
    }

    let reached,release;
    const observed=new Promise(resolve=>{reached=resolve;});
    const hold=new Promise(resolve=>{release=resolve;});
    await context.route('**'+savedPreviewPath,async route=>{
      const response=await route.fetch({maxRedirects:0,timeout:8000});
      reached(response.status());
      await hold;
      await route.fulfill({response}).catch(()=>{});
    },{times:1});
    try{
      await choose('来源','saved');
      assert.equal(await observed,200);
      await choose('来源','published');
      await overlay.getByText('已发布快照读取尚未开放。',{exact:true}).waitFor();
      assert.equal(await overlay.locator('[data-full-site]').count(),0);
    } finally {release();}
    await choose('来源','saved');
    await title(page,savedName);
    assert.equal(await site.getByText('任职与实践',{exact:true}).count(),0);
    assert.equal(await site.locator('[data-preview-example=true]').count(),0);
    await overlay.getByText('栏目版本',{exact:true}).click();
    assert.equal(await overlay.locator('.site-preview-revisions dd').count(),10);
    if(name==='Chrome')await shot('chrome-saved',page,'Chrome 已保存私有草稿与每个栏目的版本');
    await choose('来源','local');
    await title(page,profileName);
    await page.keyboard.press('Escape');
    await overlay.waitFor({state:'detached'});
    await entry.evaluate(node=>{if(node!==document.activeElement)throw Error('preview opener did not regain focus');});
    assert.equal(new URL(page.url()).hash,'#awards');
    assert.equal(await page.locator('.dashboard-sidebar a[href="#awards"] [data-unsaved-dot]').count(),1);
    await openSection(page,'profile');
    await inputValue(page,'name',profileName);
    assert.equal(await websitePreview(page).locator('h1').textContent(),profileName);
    assert.equal(writes.length,1);
    assert.equal(runtime.textFixture.writes,1);
    if(name==='Chrome'){
      await page.setViewportSize({width:390,height:850});
      await page.getByRole('button',{name:'打开导航',exact:true}).click();
      await entry.click();
      await overlay.waitFor();
      await page.keyboard.press('Escape');
      await overlay.waitFor({state:'detached'});
      await page.getByRole('button',{name:'关闭导航',exact:true}).click();
      await page.setViewportSize({width:1480,height:940});
      const language=page.getByRole('group',{name:'界面语言'});
      await language.getByRole('button',{name:'English'}).click();
      await page.getByRole('button',{name:'Full preview',exact:true}).click();
      await page.getByRole('dialog',{name:'Full website preview'}).waitFor();
      await shot('chrome-english-ui',page,'英文工作台与完整预览工具栏');
      await page.getByRole('button',{name:'Close preview'}).click();
      await page.getByRole('button',{name:'中文',exact:true}).first().click();
    }

    await page.locator('.dashboard-sidebar a[href="/dashboard/editor?preview=publication"]').click();
    await page.locator('.publication-workspace-heading').getByRole('button',{name:labels.preview,exact:true}).click();
    await choose('来源','saved');
    await title(page,savedName);
    const other=await context.newPage();
    await other.goto(origin+'/account');
    await other.getByRole('button',{name:'退出登录',exact:true}).click();
    await other.waitForURL(origin+'/login');
    await page.waitForURL(url=>url.pathname==='/login',{timeout:10000});
    assert.equal(await page.locator('dialog[open]').count(),0);
    await login(other,origin,'b');
    await other.goto(origin+'/dashboard/website');
    await other.locator('.website-management a[href="/dashboard/editor?preview=1"]').click();
    try {await dialog(other).waitFor({timeout:9000});}
    catch(error){throw Error('Website preview did not open at '+new URL(other.url()).pathname+
      new URL(other.url()).search,{cause:error});}
    await dialog(other).getByLabel('来源',{exact:true}).selectOption('saved');
    await dialog(other).getByText('合成乙',{exact:true}).waitFor();
    assert.equal(await dialog(other).getByText(savedName,{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',name,browser.version(),JSON.stringify({savedWrites:writes.length,isolatedAccounts:2}));
  } finally {
    await context.close();
    await browser.close();
    await runtime.mf.dispose();
  }
}

async function verifyPasswordSessionExit(engine,launch){
  const browser=await engine.launch(launch);
  try {
    for(const cleanup of [false,true]){
      const runtime=await fixture();
      const context=await browser.newContext({ignoreHTTPSErrors:true,locale:'zh-CN',viewport:{width:1480,height:940}});
      try {
        const page=await context.newPage();
        await login(page,runtime.origin,'a');
        await page.goto(runtime.origin+'/dashboard/editor#profile');
        await textInput(page,'name').fill(savedName);
        await page.getByRole('button',{name:labels.save,exact:true}).click();
        await page.getByRole('status').filter({hasText:'已保存草稿'}).waitFor();
        await page.getByRole('button',{name:labels.preview,exact:true}).click();
        await dialog(page).getByLabel('来源',{exact:true}).selectOption('saved');
        await title(page,savedName);
        const other=await context.newPage();
        await other.goto(runtime.origin+'/change-password');
        assert.equal(await page.evaluate(()=>document.visibilityState),'visible');
        assert.equal(await other.evaluate(()=>document.visibilityState),'visible');
        runtime.auth.controls.update='lost';
        if(cleanup)runtime.auth.controls.logout='unknown';
        const form=other.locator('form.account-form');
        await form.locator('[name=currentPassword]').fill(TEST_PASSWORD);
        await form.locator('[name=newPassword]').fill('SYNTHETIC_S48_REPLACEMENT_PASSWORD');
        await form.locator('[name=confirmNewPassword]').fill('SYNTHETIC_S48_REPLACEMENT_PASSWORD');
        const change=other.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/change-password');
        await form.getByRole('button',{name:'修改密码',exact:true}).click();
        const response=await change;
        assert.equal(response.status(),503);
        const data=await response.json();
        if(cleanup){
          assert.equal(data.cleanup,true);
          assert.equal(data.next,undefined);
          await title(page,savedName);
          runtime.auth.controls.logout='ok';
          await other.getByRole('button',{name:'完成退出'}).click();
          await other.waitForURL(runtime.origin+'/login');
        } else {
          assert.equal(data.next,'/login');
        }
        await page.waitForURL(url=>url.pathname==='/login');
        assert.equal(await page.locator('dialog[open]').count(),0);
        console.log('PASS cross-window private preview invalidation',cleanup?'completed logout retry':'password change closed session');
      } finally {
        await context.close();
        await runtime.mf.dispose();
      }
    }
  } finally {await browser.close();}
}

if(evidence)mkdirSync(evidence,{recursive:true,mode:0o700});
const engines={Chrome:[playwright.chromium,{channel:'chrome'}],Firefox:[playwright.firefox],WebKit:[playwright.webkit]};
for(const name of process.argv.slice(2)){
  assert.ok(Object.hasOwn(engines,name),name);
  await scenario(name,...engines[name]);
  if(name==='Chrome')await verifyPasswordSessionExit(...engines[name]);
}
if(evidence&&screenshots.length)writeFileSync(join(evidence,'PLAYWRIGHT-SCREENSHOTS.md'),
  '# S4.8 本机合成浏览器截图\n\n'+screenshots.map(([file,title])=>'- ['+title+']('+file+')').join('\n')+'\n',{mode:0o600});
