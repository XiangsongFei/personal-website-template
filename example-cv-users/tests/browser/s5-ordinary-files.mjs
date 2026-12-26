// Explicit local acceptance only. Reuses the sealed synthetic inputs and the
// disposable PG17.12 + Miniflare fixture. Chrome never forwards a request.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compositionFixture} from '../v69-j5-composition.mjs';
import {fill,reserve,profile} from './s5-general.mjs';
import {origin,button,editor,loginWorkspace} from '../fixtures/s5-general.mjs';

test('Ordinary files on S5: Chrome, synthetic login, receipt recovery, previews and logout',
  {timeout:180000},async t=>{
  const {worker,enableOrdinary,png,pdf,errors,f,read}=await compositionFixture(t);
  const {chromium}=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
  const browser=await chromium.launch({channel:'chrome'});
  t.diagnostic('Chrome '+browser.version());
  const directory=process.env.S5_EVIDENCE;
  assert.ok(directory);
  const uploads=[],reads=[],bad=[];
  let loseReply=false,lookup=0;
  try{
    const c=await browser.newContext({serviceWorkers:'block',locale:'zh-CN',
      viewport:{width:1440,height:960},acceptDownloads:true});
    c.setDefaultTimeout(15000);
    await c.route('**/*',async route=>{
      const r=route.request(),url=new URL(r.url());
      if(url.origin!==origin){bad.push('unexpected origin');return route.abort();}
      try{
        const headers=await r.allHeaders();
        delete headers['accept-encoding'];
        const response=await worker.dispatchFetch(r.url(),{method:r.method(),headers,
          body:r.postDataBuffer()??undefined,redirect:'manual'});
        const h=Object.fromEntries(response.headers);
        delete h['content-length'];delete h['content-encoding'];
        if(response.headers.has('set-cookie'))h['set-cookie']=response.headers.getSetCookie().join('\n');
        const body=Buffer.from(await response.arrayBuffer());
        if(url.pathname==='/api/files/upload'){
          uploads.push(response.status);
          if(loseReply){
            loseReply=false;
            assert.equal(response.status,200);
            return route.abort('connectionfailed');
          }
        }
        if(url.pathname.startsWith('/api/files/operations/'))lookup++;
        if(url.pathname.endsWith('/content')&&response.status===200)reads.push(body);
        return route.fulfill({status:response.status,headers:h,body});
      }catch(e){bad.push(e.name);return route.abort();}
    });
    const p=await c.newPage();
    p.on('pageerror',e=>bad.push(e.name));
    const shot=name=>p.screenshot({path:join(directory,'files-'+name+'.png'),fullPage:true});
    try{
      const a=await loginWorkspace(c,p,'a');
      await p.locator('a[href="/dashboard/website"]:visible').first().waitFor();
      await enableOrdinary();
      await p.locator('a[href="/dashboard/files"]:visible').first().click();
      await p.getByText('选择头像、简历或项目图片后，文件会显示在这里。').waitFor();
      await shot('empty');
      const slot=id=>p.locator('[data-media-slot="'+id+'"]');
      const pick=(id,buffer,name,mimeType)=>slot(id).locator('input[type=file]').setInputFiles({buffer,name,mimeType});
      const notice=p.locator('.private-assets-notice [role=status]');
      const waitNotice=text=>notice.filter({hasText:text}).waitFor();
      await pick('avatar',Buffer.alloc(0),'empty.png','image/png');
      await waitNotice('文件操作失败');
      assert.equal(uploads.length,0);
      await shot('error');
      await pick('avatar',png,'synthetic-avatar.png','image/png');
      await waitNotice('正在提交文件操作');
      await shot('submitting');
      const library=p.locator('.media-file-list');
      await library.getByText('synthetic-avatar.png').waitFor();
      await slot('avatar').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      const assigned=slot('avatar').locator('img');
      await assigned.waitFor();
      await button(slot('avatar'),'移除头像').click();
      await assigned.waitFor({state:'detached'});
      await library.getByText('synthetic-avatar.png').waitFor();
      await slot('avatar').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      await assigned.waitFor();
      await library.locator('button[aria-label*="synthetic-avatar.png"]').click();
      await p.waitForFunction(()=>document.querySelector('dialog[open] img')?.naturalWidth>0);
      await shot('png');
      await p.keyboard.press('Escape');
      await p.locator('dialog[open]').waitFor({state:'detached'});
      loseReply=true;
      await pick('pdf-zh',pdf,'synthetic-cv.pdf','application/pdf');
      await waitNotice('结果待核对');
      await shot('uncertain');
      await button(p,'核对原操作').click();
      await library.getByText('synthetic-cv.pdf').waitFor();
      assert.deepEqual(uploads,[200,200]);
      assert.equal(lookup,1);
      await slot('pdf-zh').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      await slot('pdf-zh').getByText('synthetic-cv.pdf').waitFor();
      await library.locator('button[aria-label*="synthetic-cv.pdf"]').click();
      await p.locator('dialog[open] canvas:visible').first().waitFor();
      await shot('pdf');
      await p.keyboard.press('Escape');
      await p.locator('dialog[open]').waitFor({state:'detached'});
      const [download]=await Promise.all([p.waitForEvent('download'),button(library,'下载').click()]);
      assert.equal(download.suggestedFilename(),'synthetic-cv.pdf');
      assert.deepEqual(readFileSync(await download.path()),pdf);
      await download.delete();
      assert.ok(reads.some(row=>row.equals(png))&&reads.some(row=>row.equals(pdf)));
      for(const width of [360,390,768,1440]){
        await p.setViewportSize({width,height:width<600?844:960});
        await p.evaluate(()=>document.fonts.ready);
        const geometry=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
        assert.ok(geometry[1]<=width+1,JSON.stringify(geometry));
        assert.equal(await library.locator('li').count(),2);
        assert.equal(await p.locator('a[href^="/dashboard/shares"]').count(),0);
        await shot(String(width));
        t.diagnostic('file list viewport '+geometry.join('/'));
      }
      await p.locator('a[href="/dashboard/website"]:visible').first().click();
      await p.locator('.text-release[data-release-phase=ready]').waitFor();
      await shot('website');
      // With actual file references present, publishing must stay text-only.
      await fill(a);
      await reserve(a,'synthetic-ordinary');
      const act=async(begin,confirm)=>{
        await p.goto(editor+'?preview=publication');
        const panel=p.locator('.publication-workspace .text-release[data-release-phase=ready]');
        await button(panel,begin).click();
        const dialog=p.locator('dialog.publication-review[open]');
        await dialog.waitFor();
        assert.doesNotMatch(await dialog.innerText(),/secret-a@|synthetic-avatar|synthetic-cv/);
        await dialog.getByRole('checkbox').check();
        await button(dialog,confirm).click();
        await panel.getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
      };
      await act('发布网站','确认发布');
      await profile(a,'合成更新');
      await act('更新网站','确认更新');
      await act('撤回网站','确认撤回');
      await act('重新发布','确认重新发布');
      const published=await read('synthetic-ordinary','https://sites.example-cv.com/synthetic-ordinary');
      assert.equal(published.publicationRevision,4);
      assert.deepEqual(published.references,[]);
      assert.doesNotMatch(JSON.stringify(published),/secret-a@|synthetic-avatar|synthetic-cv/);
      const history=await a.api('/api/sites/publication/releases/history',
        {action:'history-list',command:{tab:'activity',before:null}});
      assert.deepEqual(history.body.items.map(row=>row.revision),[4,3,2,1]);
      const current=await a.api('/api/files');
      assert.equal(current.body.files.length,2);
      for(const slot of ['avatar','pdf-zh']){
        const id=current.body.references[slot];
        assert.ok(current.body.files.some(row=>row.id===id));
        assert.ok(!JSON.stringify(published).includes(id));
      }
      await p.goto(origin+'/account');
      await button(p,'退出登录').click();
      await p.waitForURL('**/login');
      assert.ok([401,403].includes(await p.evaluate(async()=>(await fetch('/api/files')).status)));
      assert.equal(await f.sql('SELECT count(*) FROM cv_v41_files.assets'),'2');
      assert.equal(await f.sql('SELECT history_enabled FROM cv_v41_files.runtime'),'f');
      assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);
    }catch(error){
      await shot('failure');
      t.diagnostic(JSON.stringify({uploads,lookup,bad,errors}));
      throw error;
    }
  }finally{await browser.close();}
});
