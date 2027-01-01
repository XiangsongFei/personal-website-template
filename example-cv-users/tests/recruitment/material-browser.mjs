// Set S5_PLAYWRIGHT_MODULE to the existing local Playwright installation.
import { workspaceFixture } from './material-fixture.mjs';
import { origin } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE);
test('real enterprise pages, signed recruitment reads and isolated material binding',{timeout:170000},async t=>{
  const {worker:f,teams,restart}=await workspaceFixture(t);
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const ctx=await browser.newContext({locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844}});
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin){errors.push('external');return route.abort();}
    const headers=await req.allHeaders();delete headers['accept-encoding'];
    const body=req.postDataBuffer();
    const r=await f.mf.dispatchFetch(req.url(),{method:req.method(),headers,redirect:'manual',...(body?{body}:{})});
    const h=Object.fromEntries(r.headers);
    for(const k of ['set-cookie','content-length','content-encoding'])delete h[k];
    const lines=r.headers.getSetCookie();
    if(lines.length)h['set-cookie']=lines.join('\n');
    await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())});
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(12500);
  page.on('pageerror',error=>errors.push(error.name));
  const tag=teams[0].tag;
  const credentials=f.credentials(tag);
  const shot=async label=>{
    if(process.env.NIGHT_SHOTS)await page.screenshot({path:join(process.env.NIGHT_SHOTS,label+'.png'),fullPage:true});
  };
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const open=async()=>{
    await page.goto(origin+'/dashboard/enterprise?lang=zh');
    await page.locator('[data-section=jobs]').click();
    await page.locator('[data-job="'+teams[0].job+'"]').click();
  };
  try{
    await page.goto(origin+'/login');
    await page.fill('[name=email]',credentials.email);
    await page.fill('[name=password]',credentials.password);
    await page.press('[name=password]','Enter');
    await page.waitForURL(origin+'/dashboard');
    await open();
    await click('编辑条件');
    await click('岗位助手');
    const brief='Control room training is optional.'
    const source=page.getByLabel('补充岗位原文（可选）');
    await source.fill(brief);
    await source.fill('');
    assert.equal(await page.getByText('与已保存版本一致。',{exact:true}).count(),0);
    assert.equal(await page.getByText('原文已修改，请重新生成并核对。',{exact:true}).count(),0);
    await page.getByLabel('补充岗位原文（可选）').fill(brief)
    await click('生成建议');
    const box=page.getByRole('textbox',{name:'私人草稿',exact:true});
    const text=await box.inputValue();
    assert.ok(text.includes('Analyst'));
    assert.ok(text.includes(brief));
    await source.fill(brief+' revised.');
    await source.fill(brief);
    await page.getByText('已修改，尚未保存。',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'保存私人草稿',exact:true}).isEnabled(),true);
    await box.fill(text+'\n');
    await click('保存私人草稿');
    await page.getByText('服务端已保存私稿。',{exact:true}).waitFor();
    const extra=page.getByLabel('补充岗位原文（可选）');
    const warning=page.getByText('原文已修改，请重新生成并核对。',{exact:true});
    const same=page.getByText('与已保存版本一致。',{exact:true});
    await extra.fill(brief+' A second condition.');
    await warning.waitFor();
    await extra.fill(brief);
    assert.equal(await warning.count(),0,'restoring the stored source clears regeneration');
    await same.waitFor();
    assert.equal(await page.getByRole('button',{name:'保存私人草稿',exact:true}).isDisabled(),true);
    await extra.fill('');
    assert.equal(await box.inputValue(),text+'\n');
    assert.ok(await page.getByRole('button',{name:'保存私人草稿',exact:true}).isDisabled());
    assert.equal(await page.getByRole('button',{name:'确认采用到私稿',exact:true}).count(),0);
    assert.equal(await page.getByText('原始建议与来源',{exact:true}).count(),0);
    await box.fill(text+'\n\n');
    await warning.waitFor();
    assert.equal(await same.count(),0);
    await extra.fill(brief);
    await page.getByText('已修改，尚未保存。',{exact:true}).waitFor();
    assert.equal(await warning.count(),0);
    await box.fill(text+'\n\n');
    assert.equal(await page.getByText('服务端已保存私稿。',{exact:true}).count(),0);
    await shot('job-pending');
    await box.fill(text+'\n');
    await page.getByText('与已保存版本一致。',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'保存私人草稿',exact:true}).isDisabled(),true);
    await box.fill(text+'\n\n');
    await page.getByText('已修改，尚未保存。',{exact:true}).waitFor();
    await click('保存私人草稿');
    await page.getByText('服务端已保存私稿。',{exact:true}).waitFor();
    await page.getByLabel('已逐项核对原文、条件、数字和不确定项').check();
    await click('确认采用到私稿');await click('撤销采用');
    await page.getByText('已撤销采用，保留草稿。',{exact:true}).waitFor();
    restart();
    await open();
    await click('编辑条件');await click('岗位助手');
    assert.equal(await box.inputValue(),text+'\n\n');
    assert.equal(await page.getByLabel('补充岗位原文（可选）').inputValue(),brief)
    await page.getByText('最近的私人版本',{exact:true}).click()
    await page.getByRole('button',{name:'恢复到编辑区'}).last().click()
    assert.equal(await box.inputValue(),text+'\n')
    await click('保存私人草稿')
    await page.getByText('服务端已保存私稿。',{exact:true}).waitFor()
    const restored=await box.inputValue();
    await box.fill(restored+'\n提供免费食宿。');
    await click('保存私人草稿');
    await page.getByText('服务端已保存私稿。',{exact:true}).waitFor();
    const adopt=page.getByRole('button',{name:'确认采用到私稿',exact:true});
    const verified=page.getByLabel('已逐项核对原文、条件、数字和不确定项');
    await verified.check();
    assert.equal(await adopt.isDisabled(),true);
    await shot('benefit-held');
    await box.fill(restored);
    await click('保存私人草稿');
    await page.getByText('服务端已保存私稿。',{exact:true}).waitFor();
    assert.equal(await verified.isChecked(),false);
    await verified.check();
    await adopt.click();
    await page.getByText('已确认采用，仅限私稿。',{exact:true}).waitFor();
    await click('撤销采用');
    await page.getByText('已撤销采用，保留草稿。',{exact:true}).waitFor();
    await open();
    await click('单独复核');await click('资料助手');
    await click('生成建议');
    assert.match(await box.inputValue(),/Built a sample chart/);
    await shot('profile-draft');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }finally{
    await shot('last-screen');
    await page.goto('about:blank');
    await ctx.unrouteAll({behavior:'wait'});
    await ctx.close();
  }
});
