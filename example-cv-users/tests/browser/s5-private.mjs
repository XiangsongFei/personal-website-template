import assert from 'node:assert/strict';
import test from 'node:test';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {openBrowser,origin,editProfile} from './s5-context.mjs';

test('signed-in bilingual saved preview without sample, empty links or downloads',async t=>{
  const rt=await introductionRuntime({origin,receiptRecovery:true,combinedText:true});
  t.after(()=>rt.mf.dispose());
  const open=await openBrowser(t,rt.mf);
  const {page,requests,login,shot}=await open();
  try{
    await login('a');
    await editProfile(page,'林知夏 · 设计','Xia Lin');
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:width===390?844:900});
      await page.goto(origin+'/dashboard/editor?preview=saved');
      const preview=page.locator('dialog .public-preview');
      await preview.locator('h1').waitFor();
      assert.equal(await preview.locator('h1').innerText(),'林知夏 · 设计');
      assert.equal(await preview.locator('[data-preview-nav]:visible').count(),1);
      assert.equal(await preview.locator('.public-portrait,.public-placeholder,[data-preview-pdf-label],[data-preview-example=true]').count(),0);
      assert.doesNotMatch(await preview.innerText(),/请填写|暂无本地内容|未开放|你的名字/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok(await preview.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      await shot('saved-'+width);
      await preview.locator('.public-nav-language').click();
      await preview.getByText('Xia Lin',{exact:true}).waitFor();
      await preview.locator('[data-preview-nav=profile]').click();
      await page.locator('.site-preview-close').click();
    }
    const save=await page.evaluate(async()=>{
      const scope='X-Workspace-Draft-Scope';
      const headers={[scope]:(await fetch('/dashboard/editor',{method:'HEAD'})).headers.get(scope),'Content-Type':'application/json'};
      const path='/api/sites/resume-text/';
      const {siteId,revision}=await (await fetch(path+'education',{headers})).json();
      const entries=[{id:crypto.randomUUID(),position:0,category:'graduate',translations:{zh:{title:'南湾大学'}}}];
      return (await fetch(path+'save',{method:'POST',headers,body:JSON.stringify({siteId,section:'education',
        requestId:crypto.randomUUID(),expectedRevision:revision,content:{entries}})})).status;
    });
    assert.equal(save,200);
    await page.goto(origin+'/dashboard/editor?preview=saved');
    const education=page.locator('dialog [data-preview-nav=education]');
    await education.click();
    await page.locator('dialog .public-education').getByText('南湾大学').waitFor();
    await page.locator('dialog .public-nav-language').click();
    await education.waitFor({state:'hidden'});
    assert.equal(await page.locator('dialog .public-education:visible').count(),0);
    await page.goto(origin+'/dashboard/editor?preview=appearance');
    await page.locator('.site-preview-dialog[open], [data-preview-panel=appearance]').first().waitFor();
    await shot('appearance');
    assert.ok(!requests.some(r=>r.path.includes('publication')&&r.method==='POST'));
    assert.deepEqual(requests.filter(r=>r.status>=400),[]);
  }catch(error){
    console.error(requests.slice(-12), (await page.locator('body').innerText()).slice(0,520));
    await shot('private-error');
    throw error;
  }
});
