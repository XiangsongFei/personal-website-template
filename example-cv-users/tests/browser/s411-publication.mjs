import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_ORIGIN,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';
import {publicationFixture} from '../fixtures/publication-rpc.mjs';

const browserName=process.argv[2];
assert.ok(['chrome','safari','firefox','webkit'].includes(browserName));
const candidate=process.argv.includes('--candidate');
const evidence=process.env.S411_EVIDENCE;
assert.ok(evidence);
mkdirSync(evidence,{recursive:true,mode:0o700});
const temp=mkdtempSync(join(tmpdir(),'ecv-s411-ui-'));
const production='https://admin.example-cv.com';
const project='makwjnbubmrmopjhzror';
let internalHttp=0;
const fixture=candidate?await publicationFixture({onRequest(kind){
  if(!['nativeMutation','nativeLookup','nativeSave'].includes(kind))internalHttp++;
}}):null;
const authority=candidate?null:await realAuthority({url:'https://'+project+'.supabase.co'});
const appOrigin=candidate?TEST_ORIGIN:production;
const requests=[];
let safariPointerFallbacks=0;
let worker,browser;

try{
  worker=await openS49UsersWorker({root:temp,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    makeRuntime(){
      const app=fixture?.miniflare??runtime({bindings:{USERS_MODE:'production',USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PROJECT_REF:project,
        USERS_SUPABASE_URL:'https://'+project+'.supabase.co',USERS_APP_ORIGIN:production,USERS_PUBLISHABLE_KEY:TEST_KEY},
        outboundService:request=>authority.fetch(request)});
      return {ready:app.ready,dispose:()=>app.dispose(),dispatchFetch(target,init){
        const url=new URL(target),headers=new Headers(init.headers);
        if(headers.get('origin')===url.origin)headers.set('origin',appOrigin);
        requests.push({method:init.method,path:url.pathname,body:!!init.body});
        return app.dispatchFetch(appOrigin+url.pathname+url.search,{...init,headers});
      }};
    }});
  browser=await openBrowser(browserName,worker.origin);
  const {native,exec,ready,screenshot}=browser;
  async function activate(selector){
    await ready('return !!document.querySelector(arguments[0])',selector);
    // Native Safari sometimes reserves its automation window during a pointer
    // command. Dispatch the same control in the actual Safari document.
    if(browserName==='safari')await exec('document.querySelector(arguments[0]).click()',selector);
    else await native.pointerClick(selector);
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
  if(candidate){
    await native.navigate('/login');
    await login('user-a@example.invalid');
    const route='/dashboard/editor?preview=1';
    const manage='dialog .site-preview-header button[aria-pressed="false"]';
    const review='#live-publication-review';
    const primary='.publication-card .dashboard-action-primary';
    const verifyStatus=label=>ready('return document.querySelector(".publication-title [role=status]")?.textContent===arguments[0]',label);
    const enter=async()=>{
      await ready('return !!document.querySelector("dialog[open]")');
      await activate(manage);
    };
    const confirm=async()=>{
      await ready('return !!document.querySelector(arguments[0])',review);
      assert.equal(await exec('return document.querySelector(arguments[0]).disabled',primary),true);
      await activate('.publication-confirm input');
      await activate(primary);
    };
    await native.navigate(route);
    await enter();
    await verifyStatus('未发布');
    await activate(primary);
    await ready('return document.querySelector(".publication-facts").textContent.includes("Example portfolio")');
    await screenshot('candidate-zh-review');
    fixture.controls.lose=true;
    await confirm();
    const unresolved=()=>ready('return document.querySelector(".publication-card h4")?.textContent==="操作结果待核对"');
    await unresolved();
    await screenshot('candidate-zh-unknown');
    const [submission]=fixture.nativeHits.filter(hit=>hit.view==='submit');
    assert.ok(submission?.requestId);
    await native.reload();
    await enter();
    await unresolved();
    assert.equal(fixture.nativeHits.filter(hit=>hit.view==='submit').length,1);
    await activate('[data-publication-lookup]');
    await ready('return [...document.querySelectorAll(".publication-panel [role=status]")].some(node=>node.textContent==="持久回执已确认。")');
    await verifyStatus('已发布');
    assert.ok(fixture.nativeHits.some(hit=>hit.view==='receipt'&&hit.requestId===submission.requestId));
    assert.equal(fixture.pointers.get(fixture.siteA).revision,1);
    await activate('.publication-card .publication-actions .dashboard-action-secondary');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("这是第一版已保存的示例内容")');
    await screenshot('candidate-zh-snapshot');
    await enter();
    await verifyStatus('已发布');
    await activate('.publication-card .publication-actions .dashboard-action-text');
    await confirm();
    await verifyStatus('已撤回');
    assert.equal(fixture.pointers.get(fixture.siteA).snapshotId,null);
    assert.equal(fixture.pointers.has(fixture.siteB),false);
    await screenshot('candidate-zh-withdrawn');
    await native.navigate('/dashboard/website');
    await ready('return document.querySelector("[data-website-publication] [role=status]")?.textContent==="已撤回"');
    await native.navigate('/dashboard/history');
    await ready('return document.querySelector(arguments[0])?.textContent.includes("撤回了网站发布")','[data-history-id="publication-event:2"]');
    await activate('[data-history-id="publication-event:1"]');
    await ready('return document.querySelector(".history-dialog")?.textContent.includes("这是第一版已保存的示例内容")');
    await screenshot('candidate-zh-change-log');
    await activate('.history-dialog .history-version-actions .dashboard-action-secondary');
    await ready('return document.querySelector(".history-important [data-related]")?.textContent.includes("发布快照 1")');
    await activate('.history-important [data-related]');
    await ready('return document.querySelector(".history-dialog")?.textContent.includes("这是第一版已保存的示例内容")');
    await screenshot('candidate-zh-history-version');
    writeFileSync(join(evidence,browserName+'-candidate-result.json'),JSON.stringify({browser:native.info,synthetic:true,
      realWrites:0,workerHttp:requests.length,internalHttp,nativeViews:fixture.nativeHits.map(({view})=>view),passed:true},null,2)+'\n',{mode:0o600});
  }else{
    await native.navigate('/dashboard/website');
    await ready('return location.pathname==="/login"');
    await login('user-a@example.invalid');
    await native.navigate('/dashboard/website');
    await ready('return document.querySelector(".website-status [role=alert]")?.textContent.includes("无法确认")');
    await screenshot('zh-my-website');
    await native.navigate('/dashboard/editor#introduction');
    const draft='.editor-introduction textarea[data-edit-locale="zh"]';
    await ready('return !!document.querySelector(arguments[0])',draft);
    await input(draft,'未保存的合成草稿');
    await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
    const entry='.dashboard-sidebar .dashboard-nav-item[href="/dashboard/editor?preview=1"]';
    await ready('return !!document.querySelector(arguments[0])',entry);
    await exec('document.querySelector(arguments[0]).click()',entry);
    const manage='dialog .site-preview-header button[aria-pressed]';
    const panel='.publication-panel', review='.publication-review';
    async function openManagement(){
      await ready('return !!document.querySelector("dialog[open] .site-preview-toolbar")');
      await activate(manage);
      try{await ready('return !!document.querySelector(arguments[0])',panel);}
      catch(error){
        if(browserName!=='safari')throw error;
        const box=await exec(`const button=document.querySelector(arguments[0]), rect=button.getBoundingClientRect();
          const x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+rect.height/2);
          return {x,y,clickable:document.elementFromPoint(x,y)===button&&button.getAttribute('aria-pressed')==='false'};`,manage);
        if(!box.clickable)throw error;
        safariPointerFallbacks++;
        await exec('document.querySelector(arguments[0]).click()',manage);
        await ready('return !!document.querySelector(arguments[0])',panel);
      }
    }
    await openManagement();
    if(browserName==='chrome'){
      await native.clickAt(3,3);
      await ready('return !document.querySelector(arguments[0])',panel);
      await openManagement();
    }
    const start=panel+' .publication-title button';
    const action=id=>panel+' [data-publication-action="'+id+'"]';
    const selected=label=>ready('return document.querySelector(".publication-card h4[role=status]")?.textContent===arguments[0]',label);
    const primary=review+' .dashboard-action-primary';
    async function confirm(){
      assert.equal(await exec('return document.querySelector(arguments[0]).disabled',primary),true);
      await activate(review+' input[type=checkbox]');
      await activate(primary);
    }
    await ready('return document.querySelector(".publication-notice")?.textContent.includes("未保存")');
    await activate(start);
    await selected('未发布');
    await activate(action('publish'));
    await ready('return document.activeElement?.id==="publication-confirm-heading"');
    await screenshot('zh-review');
    await native.escape();
    await ready('return !document.querySelector(".publication-review")');
    await ready('return document.activeElement?.dataset.publicationAction==="publish"');
    await activate(action('publish'));
    await confirm();
    await selected('已发布');
    await activate(panel+' .publication-card [data-publication-simulate]');
    await selected('已发布 · 有待发布变化');
    await activate(panel+' .publication-card [data-publication-preview]');
    await ready('return document.querySelector(".site-preview-status")?.textContent.includes("示例发布版本 1")');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("第一版已保存的示例内容")');
    assert.equal(await exec('return document.querySelector(".site-preview-body").textContent.includes("未保存的合成草稿")'),false);
    await screenshot('zh-first-snapshot');
    await openManagement();
    await activate(action('update'));
    await confirm();
    await selected('已发布');
    await activate(action('withdraw'));
    await screenshot('zh-withdraw');
    await confirm();
    await selected('已撤回');
    await activate(action('republish'));
    await confirm();
    await selected('已发布');
    await activate(panel+' .publication-card [data-publication-preview]');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("更新后已保存的示例内容")');
    await activate('.site-preview-close');
    await ready('return document.querySelector(arguments[0])?.value==="未保存的合成草稿"',draft);
    await exec('const button=[...document.querySelectorAll("button")].find(button=>button.textContent==="English");button.click()');
    await ready('return document.documentElement.lang==="en"');
    await native.viewport({width:390,height:844});
    // The sidebar may be collapsed at mobile width. Opening via its retained
    // link preserves the editor workspace and exercises the same route.
    await exec('document.querySelector(arguments[0]).click()',entry);
    await openManagement();
    await activate(start);
    await selected('Unpublished');
    await activate(action('publish'));
    await ready('return document.querySelector(".publication-review").textContent.includes("Review before publishing")');
    await screenshot('en-narrow-review');
    assert.equal(await noOverflow(),true);
    assert.equal(await exec('return document.querySelector(".publication-panel").scrollWidth<=document.querySelector(".publication-panel").clientWidth+1'),true);
    await confirm();
    await selected('Published');
    await activate(panel+' .publication-card [data-publication-preview]');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("This is the first saved example")');
    await screenshot('en-narrow-snapshot');
    assert.equal(requests.filter(r=>r.path.startsWith('/api/sites/')||r.path.startsWith('/api/files')||r.path.startsWith('/api/publish')).length,0);
    assert.ok(requests.filter(r=>r.body).every(r=>r.path==='/api/account/login'));
    writeFileSync(join(evidence,browserName+'-result.json'),JSON.stringify({browser:native.info,synthetic:true,
      viewport:[390,844],safariPointerFallbacks,requests:requests.length,publicationRequests:0,realWrites:0,passed:true},null,2)+'\n',{mode:0o600});
  }
}catch(error){
  await browser?.screenshot('diagnostic-failure').catch(()=>undefined);
  writeFileSync(join(evidence,browserName+'-failure.json'),JSON.stringify({message:error.message,requests,
    page:await browser?.exec(`return {path:location.pathname,failed:document.documentElement.dataset.failed,
      active:document.activeElement?.className,hasDialog:!!document.querySelector('dialog[open]')};`).catch(()=>undefined)},null,2));
  throw error;
}finally{
  try{await browser?.close();}
  finally{
    try{if(worker)assert.equal(await worker.close(),true);}
    finally{rmSync(temp,{recursive:true,force:true});}
  }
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
