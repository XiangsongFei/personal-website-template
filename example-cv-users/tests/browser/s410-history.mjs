import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

const browserName=process.argv[2];
assert.ok(['chrome','safari','firefox','webkit'].includes(browserName));
const evidence=process.env.S410_EVIDENCE;
assert.ok(evidence);
mkdirSync(evidence,{recursive:true,mode:0o700});
const temp=mkdtempSync(join(tmpdir(),'ecv-s410-ui-'));
const production='https://admin.example-cv.com';
const project='makwjnbubmrmopjhzror';
const authority=await realAuthority({url:'https://'+project+'.supabase.co'});
const requests=[];
let worker,browser;

try{
  worker=await openS49UsersWorker({root:temp,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    makeRuntime(){
      const app=runtime({bindings:{USERS_MODE:'production',USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PROJECT_REF:project,
        USERS_SUPABASE_URL:'https://'+project+'.supabase.co',USERS_APP_ORIGIN:production,USERS_PUBLISHABLE_KEY:TEST_KEY},
        outboundService:request=>authority.fetch(request)});
      return {ready:app.ready,dispose:()=>app.dispose(),dispatchFetch(target,init){
        const url=new URL(target),headers=new Headers(init.headers);
        if(headers.get('origin')===url.origin)headers.set('origin',production);
        requests.push({method:init.method,path:url.pathname,body:!!init.body});
        return app.dispatchFetch(production+url.pathname+url.search,{...init,headers});
      }};
    }});
  browser=await openBrowser(browserName,worker.origin);
  const {native,exec,ready,screenshot}=browser;
  async function activate(selector){
    await ready('return !!document.querySelector(arguments[0])',selector);
    await native.pointerClick(selector);
  }
  async function navigateSidebar(selector){
    await ready('return !!document.querySelector(arguments[0])',selector);
    await exec('document.querySelector(arguments[0]).click()',selector);
  }
  async function login(email){
    if(!await exec('return location.pathname==="/login"'))await native.navigate('/login');
    await ready('return location.pathname==="/login"&&!!document.querySelector(".account-form")');
    await exec(`
      void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(async response=>{
        const result=await response.json();
        if(response.ok&&result.ok&&result.next==='/account')location.assign('/dashboard');else document.documentElement.dataset.failed=String(response.status);
      }).catch(()=>{document.documentElement.dataset.failed='transport';});`,email,TEST_PASSWORD);
    await ready('return location.pathname==="/dashboard"||!!document.documentElement.dataset.failed');
    assert.equal(await exec('return document.documentElement.dataset.failed??null'),null);
  }
  async function input(selector,value){
    await exec(`const node=document.querySelector(arguments[0]);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value')
      .set.call(node,arguments[1]);node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));`,selector,value);
  }
  const noOverflow=()=>exec('return document.documentElement.scrollWidth<=innerWidth+1');
  await native.navigate('/login');
  await ready('return location.pathname==="/login"&&!!document.querySelector(".account-form")');
  if(browserName!=='safari'){
    await native.navigate('/dashboard/history');
    await ready('return location.pathname==="/login"');
  }
  await login('user-a@example.invalid');
  const editorLink='.dashboard-sidebar .dashboard-nav-item[href="/dashboard/editor#introduction"]';
  const draftField='.editor-introduction textarea[data-edit-locale="zh"]';
  const draftText='未保存的合成草稿';
  await native.navigate('/dashboard/editor#introduction');
  await ready('return !!document.querySelector(arguments[0])',draftField);
  await input(draftField,draftText);
  await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
  const historyLink='.dashboard-sidebar .dashboard-nav-item[href="/dashboard/history"]';
  await navigateSidebar(historyLink);
  await ready('return location.pathname==="/dashboard/history"&&document.querySelectorAll(".history-row").length===6');
  assert.equal(await exec('return document.querySelector(".history-note").textContent.includes("示例数据")'),true);
  const heights=async()=>exec(`return [...document.querySelectorAll('.history-filters input,.history-filter-actions button,.history-filter-menu .media-menu-trigger')]
    .map(el=>Math.round(el.getBoundingClientRect().height));`);
  const openMenu=async(name)=>{
    const selector='.history-filter-menu button[aria-label="'+name+'"]';
    await activate(selector);
    await ready('return !!document.querySelector(".history-filter-menu :popover-open")').catch(async error=>{
      const geometry=await exec(`const button=document.querySelector(arguments[0]), box=button.getBoundingClientRect();
        const x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
        return {x,y,hit:document.elementFromPoint(x,y)===button,target:button.getAttribute('popovertarget'),
          panel:!!button.popoverTargetElement};`,selector);
      if(browserName!=='safari'||!geometry.hit||!geometry.panel)throw Error(JSON.stringify(geometry),{cause:error});
      await native.clickAt(geometry.x,geometry.y);
    });
    await ready('return !!document.querySelector(".history-filter-menu [data-positioned]:popover-open")');
    const stats=await exec(`const p=document.querySelector(".media-action-panel:popover-open"),r=p.getBoundingClientRect();
      return {height:r.height,content:[...p.querySelectorAll('button')].map(e=>e.getBoundingClientRect().height),bottom:r.bottom,vh:innerHeight};`);
    assert.ok(stats.height>0&&stats.height<=stats.content.reduce((sum,h)=>sum+h,0)+40&&stats.bottom<=stats.vh);
    return stats;
  };
  const chooseDate=async(index)=>{
    await openMenu('日期 (北京时间)');
    await activate('.media-action-panel:popover-open button:nth-of-type('+index+')');
    await ready('return !document.querySelector(".media-action-panel:popover-open")');
  };
  const submit='.history-filter-actions button[type=submit]';
  const reset='.history-filter-actions button[type=button]';
  const first='.history-timeline > li:first-child > .history-row';
  const firstSample='.history-important > li:first-child > .history-row';
  const close='.history-dialog header button';
  const buttonText=(text)=>exec(`const node=[...document.querySelectorAll('.history-dialog button')]
    .find(e=>e.textContent.trim()===arguments[0]); if(node)node.click();return !!node;`,text);
  const metrics={desktop:await heights()};
  assert.ok(metrics.desktop.length>=6&&metrics.desktop.every(h=>h===38));
  metrics.desktopAlignment=await exec(`const y=[...document.querySelectorAll('.history-filters input,.history-filter-actions button,.history-filter-menu .media-menu-trigger')]
    .map(el=>el.getBoundingClientRect().bottom);return Math.max(...y)-Math.min(...y);`);
  assert.ok(metrics.desktopAlignment<=1);
  assert.equal(await exec('return document.querySelectorAll(".history-filters input[type=date]").length'),0);
  metrics.dateMenu=await openMenu('日期 (北京时间)');
  await screenshot('date-menu');
  await native.escape();
  await ready('return !document.querySelector(".media-action-panel:popover-open")');
  await openMenu('栏目');
  await activate('.history-workspace h1');
  await ready('return !document.querySelector(".media-action-panel:popover-open")');
  metrics.actionMenu=await openMenu('操作');
  await native.escape();
  await ready('return !document.querySelector(".media-action-panel:popover-open")');
  await chooseDate(2);
  await activate(submit);
  assert.ok(await exec('return !document.querySelector(".history-filters input[type=date]")'));
  await chooseDate(3);
  await activate(submit);
  await chooseDate(4);
  metrics.custom=await heights();
  assert.equal(metrics.custom.length,metrics.desktop.length+2);
  assert.ok(metrics.custom.every(h=>h===38));
  await screenshot('custom-date-controls');
  await input('.history-date:has(+.history-date) input','2026-11-29');
  await input('.history-date:not(:has(+.history-date)) input','2026-11-27');
  await ready('return !!document.querySelector(".history-workspace [role=alert]")&&document.querySelector(".history-filter-actions button").disabled');
  await input('.history-date:has(+.history-date) input','2026-11-28');
  await input('.history-date:not(:has(+.history-date)) input','2026-11-28');
  await activate(submit);
  assert.equal(await exec('return document.querySelector(".history-pagination")===null'),false);
  await activate(reset);
  await ready('return !document.querySelector(".history-filters input[type=date]")');
  await screenshot('activity-zh');
  await activate('.history-pagination button:last-child');
  await ready('return document.querySelector(".history-pagination [role=status]")?.textContent==="第 2 页"');
  assert.equal(await exec('return document.querySelectorAll(".history-row").length'),6);
  await activate('.history-pagination button:first-child');
  await activate(first);
  await ready('return !!document.querySelector(".history-dialog .history-changes")');
  assert.match(await exec('return document.querySelector(".history-dialog").textContent'),/梳理了社区步行路线/);
  assert.equal(await buttonText('比较版本'),false);
  assert.equal(await buttonText('恢复示例'),false);
  await screenshot('activity-detail-direct');
  await activate(close);
  metrics.pointerOutline=await exec('return getComputedStyle(document.querySelector(arguments[0])).outlineColor',first);
  assert.equal(metrics.pointerOutline,'rgba(0, 0, 0, 0)');
  assert.equal(await exec('return document.activeElement===document.querySelector(arguments[0])',first),true);
  await activate(first);
  assert.equal(await buttonText('前往相关版本'),true);
  await ready('return !document.querySelector("dialog[open]")&&document.activeElement?.matches(".history-versions [data-related]")');
  assert.ok(await exec('return document.activeElement.textContent.includes("项目经历 · 第 2 次保存")'));
  await screenshot('related-version-handoff');
  await activate('.history-versions [data-related]');
  await ready('return !!document.querySelector(".history-dialog .history-language-columns")');
  await native.escape();
  await activate('.history-tabs button:first-child');

  await activate('.history-timeline > li:nth-child(5) > .history-row');
  await ready('return [...document.querySelectorAll(".history-file-thumb")].filter(x=>x.complete&&x.naturalWidth>0).length===2');
  assert.match(await exec('return document.querySelector(".history-difference").textContent'),/portrait-updated.png/);
  assert.match(await exec('return document.querySelector(".history-difference").textContent'),/portrait.png/);
  await screenshot('avatar-before-after');
  const firstMedia='.history-difference section:first-child .history-file-trigger';
  const thumb=await exec('return document.querySelector(".history-file-thumb").src');
  await activate(firstMedia);
  await ready('return !!document.querySelector(".local-image-dialog img[data-viewer-page]")');
  const zoom=()=>exec('return Number.parseInt(document.querySelector(".local-image-dialog output").value,10)');
  const scale=await zoom();
  await activate('.local-image-dialog [aria-label="放大"]');
  assert.ok(await zoom()>scale);
  await screenshot('history-image-viewer');
  await native.escape();
  await ready('return !document.querySelector(".local-media-viewer[open]")&&document.activeElement===document.querySelector(arguments[0])',firstMedia);
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await exec(`void fetch(arguments[0]).then(()=>{document.documentElement.dataset.blob='live';},
    ()=>{document.documentElement.dataset.blob='released';});`,thumb);
  await ready('return document.documentElement.dataset.blob==="released"');

  await activate('.history-timeline > li:nth-child(4) > .history-row');
  await ready('return [...document.querySelectorAll(".history-file-thumb")].filter(x=>x.complete&&x.naturalWidth>0).length===2');
  assert.match(await exec('return document.querySelector(".history-difference").textContent'),/community-map-accessible.png/);
  await screenshot('project-before-after');
  await native.escape();

  await activate('.history-timeline > li:nth-child(3) > .history-row');
  await ready('return document.querySelectorAll(".history-file-pdf .history-file-trigger").length===2');
  assert.match(await exec('return document.querySelector(".history-difference").textContent'),/resume-sample-zh-updated.pdf/);
  await screenshot('pdf-before-after');
  await activate('.history-difference section+section .history-file-trigger');
  await ready('return !!document.querySelector(".local-pdf-dialog canvas")&&document.querySelector(".local-pdf-page")?.textContent==="1 / 2"');
  assert.ok(await exec('return document.querySelector(".local-pdf-dialog a[download]")?.getAttribute("download").endsWith("-updated.pdf")'));
  await screenshot('history-pdf-reader');
  await exec(`document.querySelector('.local-pdf-dialog [aria-label="连续阅读"]').click();
    [...document.querySelectorAll('.local-pdf-toolbar button')].find(el=>el.textContent.trim()==='下一页').click();`);
  await ready('return document.querySelector(".local-pdf-page")?.textContent==="2 / 2"&&!!document.querySelector(".local-pdf-dialog canvas")');
  await native.escape();
  await ready('return !!document.querySelector(".history-dialog[open]")&&!document.querySelector(".local-media-viewer[open]")');
  await native.escape();

  await input('.history-filters input[type=search]','技能');
  await activate(submit);
  await ready('return document.querySelectorAll(".history-row").length===1&&document.querySelector(".history-row").textContent.includes("技能")');
  await activate('.history-row');
  await ready('return document.querySelector(".history-dialog[open]")?.textContent.includes("没有可查看的关联修订")');
  metrics.shortDialog=await exec('return Math.round(document.querySelector(".history-dialog").getBoundingClientRect().height)');
  await screenshot('activity-detail-compact');
  assert.ok(metrics.shortDialog<320,`short activity dialog measured ${metrics.shortDialog}px`);
  assert.equal(await exec('return document.activeElement===document.querySelector(arguments[0])',close),true);
  await native.escape();
  await ready('return document.activeElement===document.querySelector(".history-row")');
  assert.notEqual(await exec('return getComputedStyle(document.activeElement).outlineStyle'),'none');
  await native.tab();
  await ready('return document.activeElement!==document.querySelector(".history-row")');
  await activate('.history-tabs button:nth-child(2)');
  await ready('return document.querySelectorAll(".history-versions .history-row").length===6&&document.querySelectorAll(".history-important .history-row").length===2');
  await screenshot('versions-zh');
  await activate(firstSample);
  await ready('return document.querySelector(".history-dialog h2").textContent.includes("作品集更新")');
  assert.equal(await exec('return document.querySelectorAll(".history-file-pdf").length'),2);
  await activate('.history-dialog .history-language-columns section:nth-child(2) .history-disclosure summary');
  assert.equal(await exec('return !!document.querySelector(".history-disclosure[open]")'),true);
  await screenshot('version-bilingual');
  assert.equal(await buttonText('比较版本'),true);
  metrics.compareMenu=await openMenu('比较对象');
  await screenshot('comparison-menu');
  await activate(close.replace(' button',' h2'));
  await ready('return !document.querySelector(".media-action-panel:popover-open")');
  await openMenu('比较对象');
  assert.equal(await buttonText('初版作品集'),true);
  await ready('return !!document.querySelector(".history-difference")');
  assert.match(await exec('return document.querySelector(".history-comparison-sources p:first-child strong").textContent'),/^初版作品集/);
  await screenshot('compare-zh');
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await activate('.history-version-heading button');
  metrics.createDialog=await exec('return Math.round(document.querySelector(".history-dialog").getBoundingClientRect().height)');
  assert.ok(metrics.createDialog<390,`create sample dialog measured ${metrics.createDialog}px`);
  const longName='求职版本测试 '.repeat(12).slice(0,74).trim();
  await input('.history-create input',longName);
  await input('.history-create textarea','合成演示备注');
  await activate('.history-create button');
  await ready('return document.querySelector(".history-row").textContent.includes(arguments[0])',longName);
  await native.viewport({width:390,height:844});
  metrics.narrow=await heights();
  assert.ok(metrics.narrow.every(h=>h===44));
  assert.ok(await noOverflow());
  const english=await exec(`const button=[...document.querySelectorAll('.dashboard-header button')].find(item=>item.textContent.trim()==='English');
    if(!button)return false;button.click();return true;`);
  assert.equal(english,true);
  await ready('return document.querySelector(".history-workspace h1").textContent==="History"');
  await screenshot('version-en-narrow');
  await activate(firstSample);
  metrics.scroll=await exec(`const b=document.querySelector('.history-dialog-body'),h=document.querySelector('.history-dialog header'),
    y=h.getBoundingClientRect().y;b.scrollTop=b.scrollHeight;return {top:b.scrollTop,headerMoves:h.getBoundingClientRect().y!==y};`);
  assert.ok(metrics.scroll.top>0&&!metrics.scroll.headerMoves);
  await screenshot('sticky-close-en-narrow');
  await exec('document.querySelector(".history-dialog-body").scrollTop=0');
  assert.equal(await buttonText('Restore sample'),true);
  await ready('return !!document.querySelector(".history-confirm")');
  assert.equal(await exec('return !!document.querySelector(".history-dialog .history-content")'),false);
  assert.equal(await exec('return !!document.querySelector(".history-dialog .history-comparison")'),false);
  await screenshot('restore-en-narrow');
  assert.equal(await buttonText('Cancel'),true);
  await ready('return !document.querySelector(".history-confirm")&&!!document.querySelector(".history-dialog .history-content")');
  assert.equal(await buttonText('Restore sample'),true);
  await ready('return document.querySelector(".history-confirm")?.textContent.includes("unsaved edits")');
  assert.equal(await buttonText('Confirm sample'),true);
  await ready('return document.querySelector(".history-dialog [role=status]")?.textContent.includes("Sample confirmed")');
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await native.viewport({width:1440,height:940});
  await navigateSidebar(editorLink);
  await ready('return document.querySelector(arguments[0])?.value===arguments[1]',draftField,draftText);
  await navigateSidebar(historyLink);
  await ready('return document.querySelector(".history-tabs button[aria-selected=true]")?.textContent==="Change log"');
  await native.reload();
  await ready('return document.querySelector(".history-tabs button[aria-selected=true]")?.textContent==="Change log"');
  await activate('.history-tabs button:nth-child(2)');
  await ready('return document.querySelectorAll(".history-important .history-row").length===2');
  await native.viewport({width:1440,height:940});
  await navigateSidebar(editorLink);
  await ready('return !!document.querySelector(arguments[0])&&document.querySelector(arguments[0]).value===""',draftField);
  const logout=await exec(`
    void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(response=>{
      if(response.ok)location.assign('/login');
    });return true;`);
  assert.equal(logout,true);
  await ready('return location.pathname==="/login"');
  await login('user-b@example.invalid');
  await native.navigate('/dashboard/history');
  await ready('return document.querySelectorAll(".history-row").length===6');
  assert.equal(await exec('return [...document.querySelectorAll(".history-row")].some(e=>e.textContent.includes(arguments[0]))',longName),false);
  assert.equal(requests.filter(r=>r.path.startsWith('/api/sites/')||r.path.startsWith('/api/files')).length,0);
  assert.ok(requests.filter(r=>r.body).every(r=>['/api/account/login','/api/account/logout'].includes(r.path)));
  writeFileSync(join(evidence,browserName+'-result.json'),JSON.stringify({browser:native.info,synthetic:true,
    zoomViewport:[390,844],metrics,historyNetworkRequests:0,realWrites:0,requests:requests.length,passed:true},null,2)+'\n',{mode:0o600});
}catch(error){
  await browser?.screenshot('diagnostic-failure').catch(()=>undefined);
  writeFileSync(join(evidence,browserName+'-failure.json'),JSON.stringify({message:error.message,requests,
    page:await browser?.exec(`return {path:location.pathname,failed:document.documentElement.dataset.failed,
      active:document.activeElement?.className,hasDialog:!!document.querySelector('dialog[open]')};`).catch(()=>undefined)},null,2));
  throw error;
}finally{
  await browser?.close();
  if(worker)assert.equal(await worker.close(),true);
  rmSync(temp,{recursive:true,force:true});
}

async function openBrowser(name,origin){
  if(name==='chrome'||name==='safari')return openS49Browser({kind:name,origin,evidence});
  const engines=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
  const browser=await engines[name].launch();
  try{
    const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:940},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    const exec=(script,...args)=>page.evaluate('(function(){'+script+'})(...'+JSON.stringify(args)+')');
    const ready=(script,...args)=>page.waitForFunction('(function(){'+script+'})(...'+JSON.stringify(args)+')',undefined,{timeout:10000});
    return {exec,ready,screenshot:label=>page.screenshot({path:join(evidence,name+'-'+label+'.png')}),
      native:{info:browser.version(),navigate:path=>page.goto(origin+path),reload:()=>page.reload(),
        pointerClick:selector=>page.locator(selector).click(),viewport:size=>page.setViewportSize(size),
        escape:()=>page.keyboard.press('Escape'),tab:()=>page.keyboard.press('Tab')},close:()=>browser.close()};
  }catch(error){await browser.close();throw error;}
}
