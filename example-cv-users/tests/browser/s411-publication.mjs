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
import {fixturePng} from '../fixtures/private-assets.mjs';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';

const browserName=process.argv[2];
assert.ok(['chrome','safari','firefox','webkit'].includes(browserName));
const fullStatus=process.argv.includes('--full-status');
const candidate=fullStatus||process.argv.includes('--candidate');
const evidence=process.env.S411_EVIDENCE;
assert.ok(evidence);
mkdirSync(evidence,{recursive:true,mode:0o700});
const temp=mkdtempSync(join(tmpdir(),'ecv-s411-ui-'));
const production='https://admin.example-cv.com';
const project='makwjnbubmrmopjhzror';
let internalHttp=0;
const fullReads=[];
let snapshotId=crypto.randomUUID(),sourceVersionId=crypto.randomUUID(),releaseRevision=1,fullDenied=false;
const fixture=candidate?await publicationFixture({combined:true,assetAccess:false,...(fullStatus?{
  makeRuntime(options){
    return runtime({...options,bindings:{...options.bindings,USERS_J5_METADATA_MODE:'candidate',USERS_J6_OWNER_MODE:'candidate'},
      serviceBindings:{...options.serviceBindings,USERS_J5_METADATA_RPC:()=>assert.fail('Website needs no metadata request'),
        async USERS_J6_OWNER_RPC(request){
          assert.equal(new URL(request.url).pathname,'/rpc/j6_owner_release');
          const actor=fixture.auth.principal(request);
          const {target,view_key,command}=await request.json();
          const alice=actor?.id===fixture.auth.ids.A;
          assert.ok(alice||actor?.id===fixture.auth.ids.B);
          assert.deepEqual([target,view_key,command],[alice?fixture.siteA:fixture.siteB,'status',null]);
          fullReads.push(target);
          if(fullDenied)return Response.json({code:'42501'},{status:403});
          return Response.json({siteId:target,revision:alice?releaseRevision:0,snapshotId:alice?snapshotId:null,
            sourceVersionId:alice?sourceVersionId:null,verifiedOrigin:alice?'https://alice.sites.example.test':null});
        }}});
  },
}:{}),onRequest(kind){
  if(!['nativeMutation','nativeLookup','nativeSave'].includes(kind))internalHttp++;
}}):null;
const authority=candidate?null:await realAuthority({url:'https://'+project+'.supabase.co'});
const appOrigin=candidate?TEST_ORIGIN:production;
const requests=[];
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
        requests.push({method:init.method,path:url.pathname,search:url.search,body:!!init.body});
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
  async function changeAccount(){
    await exec("void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(response=>{if(response.ok)location.assign('/login')})");
    await ready('return location.pathname==="/login"');
    await login('user-b@example.invalid');
  }
  const noOverflow=()=>exec('return document.documentElement.scrollWidth<=innerWidth+1');
  const canvasReady=()=>ready('return document.querySelector("dialog[open] .site-preview-frame")?.getBoundingClientRect().width>100');
  const settings='.dashboard-sidebar .dashboard-nav-item[href="/dashboard/editor?preview=appearance"]';
  const publicationHistory='/dashboard/history?history=publication&tab=';
  const settingsReturns=[];
  const settingsReady=()=>ready('return !!document.querySelector("[data-settings-ready]")&&!document.documentElement.hasAttribute("data-workspace-verifying")');
  async function settingsRoundtrip(label,marker,close='button'){
    await settingsReady();
    const before=await exec(`window.settingsOrigin=document.querySelector(arguments[0]);
      return {url:location.pathname+location.search+location.hash,scroll:scrollY,
        section:document.querySelector('.dashboard-sidebar [aria-current=page]')?.textContent};`,marker);
    assert.equal(await exec('return !!window.settingsOrigin'),true);
    await activate(settings);
    const open='dialog[open][data-preview-panel=appearance]';
    await ready('return !!document.querySelector(arguments[0])&&location.hash.endsWith("website-settings")',open);
    await ready('return document.querySelector(".dashboard-sidebar [aria-current=page]")?.textContent==="网站设置"');
    await ready('return document.querySelector(".dashboard-breadcrumb")?.textContent.includes("网站设置")');
    if(close==='escape')await native.escape();
    else if(close==='back')await exec('history.back()');
    else await activate('.site-preview-close');
    await ready('return !document.querySelector(arguments[0])&&location.pathname+location.search+location.hash===arguments[1]&&!document.documentElement.hasAttribute("data-workspace-verifying")',open,before.url);
    assert.equal(await exec('return window.settingsOrigin===document.querySelector(arguments[0])',marker),true,label);
    assert.equal(await exec('return document.querySelector(".dashboard-sidebar [aria-current=page]")?.textContent'),before.section);
    const after=await exec('return scrollY');
    assert.ok(Math.abs(after-before.scroll)<=2,label+': '+before.scroll+'→'+after);
    settingsReturns.push({label,close,url:before.url,scrollBefore:before.scroll,scrollAfter:after});
  }
  if(fullStatus){
    const website='/dashboard/website';
    const panel='[data-website-publication]';
    const status=expected=>ready('return document.querySelector(arguments[0]+" [role=status]")?.textContent===arguments[1];',panel,expected);
    const address=()=>exec('return document.querySelector(arguments[0]+" code")?.textContent??null;',panel);
    await login('user-a@example.invalid');
    await native.navigate(website);
    await status('已发布');
    assert.equal(await address(),'https://alice.sites.example.test');
    snapshotId=null;sourceVersionId=null;releaseRevision=2;
    await native.reload();
    await status('已撤回');
    fullDenied=true;
    await native.reload();
    await status('当前会话没有发布读取资格。');
    assert.equal(await address(),null);
    fullDenied=false;
    await changeAccount();
    await native.navigate(website);
    await status('未发布');
    assert.equal(await address(),null);
    assert.deepEqual(fullReads,[fixture.siteA,fixture.siteA,fixture.siteA,fixture.siteB]);
    assert.equal(fixture.nativeHits.length,0);
    assert.equal(requests.filter(row=>row.path===j6OwnerPath&&row.method==='GET').length,4);
    assert.ok(requests.every(row=>!row.body||row.path.startsWith('/api/account/')));
    writeFileSync(join(evidence,browserName+'-full-status-result.json'),
      JSON.stringify({synthetic:true,fullReleaseReads:fullReads.length,legacyReads:0,realWrites:0,passed:true},null,2)+'\n',{mode:0o600});
  }else if(candidate){
    await native.navigate('/login');
    await login('user-a@example.invalid');
    await settingsReady();
    await activate(settings);
    await ready('return document.querySelector("dialog .site-preview-frame")?.textContent.includes("这是第一版已保存的示例内容")');
    await ready('return document.querySelector("dialog .site-preview-frame h1")?.textContent==="示例履历"');
    await screenshot('candidate-zh-saved-settings');
    await activate('.site-preview-close');
    await ready('return location.pathname==="/dashboard"&&!location.hash&&!document.querySelector("dialog[open]")');
    const route='/dashboard/editor?preview=publication';
    const review='dialog.publication-review[open]';
    const primary=review+' .dashboard-action-primary';
    const verifyStatus=label=>ready('return document.querySelector(".publication-state [role=status]")?.textContent===arguments[0]',label);
    const enter=()=>ready('return !!document.querySelector("[data-publication-workspace]")');
    const confirm=async()=>{
      await ready('return !!document.querySelector(arguments[0])',review);
      assert.equal(await exec('return document.querySelector(arguments[0]).disabled',primary),true);
      await activate('.publication-confirm input');
      await activate(primary);
    };
    await native.navigate(route);
    await enter();
    await verifyStatus('未发布');
    assert.equal(await exec('return document.querySelectorAll("[data-publication-scenario]").length'),0);
    await activate('[data-publication-action=publish]');
    await ready('return document.querySelector(".publication-facts").textContent.includes("Example portfolio")');
    await screenshot('candidate-zh-review');
    fixture.controls.lose=true;
    await confirm();
    const unresolved=()=>ready('return document.querySelector(".publication-notice h3")?.textContent==="操作结果待核对"');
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
    await activate('[data-publication-preview]');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("这是第一版已保存的示例内容")');
    await canvasReady();
    await screenshot('candidate-zh-snapshot');
    // Another client can commit a withdrawal while the modal is open. Drive the
    // synthetic Worker directly so the preview receives no component event.
    await exec(`
      const siteId=arguments[0];
      void fetch('/dashboard/editor',{method:'HEAD',cache:'no-store'}).then(async workspace=>{
        const scope=workspace.headers.get('X-Workspace-Draft-Scope');
        const command={action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:1};
        const response=await fetch('/api/sites/publication',{method:'POST',cache:'no-store',
          headers:{'Content-Type':'application/json','X-Workspace-Draft-Scope':scope},
          body:JSON.stringify({siteId,command})});
        window.testExternalWithdrawal=(await response.json()).state;
      });`,fixture.siteA);
    await ready('return window.testExternalWithdrawal==="confirmed"');
    await exec('document.dispatchEvent(new Event("visibilitychange"))');
    const withdrawnPreview=()=>ready('return document.querySelector(".site-preview-status")?.textContent.includes("此站点已撤回发布")');
    await withdrawnPreview();
    assert.equal(await exec('return document.querySelectorAll("dialog[open] [data-full-site]").length'),0);
    const source='dialog[open] select[aria-label="来源"]';
    const reads=fixture.nativeHits.filter(hit=>hit.view==='status').length;
    await input(source,'local');
    await ready('return document.querySelector(".site-preview-status")?.textContent.includes("当前编辑器草稿")');
    await input(source,'published');
    await withdrawnPreview();
    assert.ok(fixture.nativeHits.filter(hit=>hit.view==='status').length>reads);
    await activate('.site-preview-close');
    await enter();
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
    for(const tab of ['activity','versions']){
      fixture.controls.historyPageSize=tab==='activity'?1:0;
      const before=fixture.historyHits.length;
      await native.navigate(publicationHistory+tab);
      await ready('return document.querySelector(".history-"+arguments[0])?.children.length>0',tab==='activity'?'timeline':'important');
      const queries=fixture.historyHits.slice(before);
      assert.ok(queries.length>0);
      assert.deepEqual(queries[0].args,{section:'publication',include_publication:'yes'});
      assert.equal(queries[0].view,tab);
      if(tab==='activity'){
        await activate('nav.history-pagination button:nth-of-type(2):not(:disabled)');
        await ready('return !!document.querySelector(`[data-history-id="publication-event:1"]`)&&!document.querySelector(`[data-history-id="publication-event:2"]`)');
        assert.deepEqual(fixture.historyHits.at(-1).args,{section:'publication',cursor:'publication-fixture-next',include_publication:'yes'});
        await settingsRoundtrip('发布记录第二页','.history-workspace');
        await ready('return !!document.querySelector(`[data-history-id="publication-event:1"]`)&&!document.querySelector(`[data-history-id="publication-event:2"]`)');
      }
    }
    fixture.controls.historyDenied=true;
    await native.reload();
    await ready('return document.querySelector(".history-status")?.textContent.includes("没有权限")');
    assert.equal(await exec('return document.querySelectorAll(".history-row").length'),0);
    fixture.controls.historyDenied=false;
    fixture.controls.deny=true;
    await native.navigate(route);
    await verifyStatus('没有当前站点的发布资格');
    assert.equal(await exec('return document.querySelectorAll("[data-publication-scenario],[data-publication-action]").length'),0);
    fixture.controls.deny=false;
    await changeAccount();
    await native.navigate(route);
    await verifyStatus('未发布');
    assert.equal(await exec('return document.querySelectorAll("[data-publication-lookup]").length'),0);
    await native.navigate(publicationHistory+'versions');
    await ready('return document.querySelector(".history-status")?.textContent.includes("暂无已发布快照")');
    assert.equal(await exec('return document.querySelectorAll(".history-row").length'),0);
    await native.navigate('/dashboard/editor#profile');
    await settingsReady();
    await exec(`
      const watch=new MutationObserver(()=>{
        if(document.querySelector('dialog[open][data-preview-panel=appearance]'))window.testExposedSettings=true;
      });
      watch.observe(document.querySelector('body'),{attributes:true,childList:true,subtree:true});
      void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(response=>{
        if(!response.ok)return;
        const channel=new BroadcastChannel('ecv-workspace-session');
        channel.postMessage({type:'changed',source:'synthetic-other-tab'});channel.close();
        setTimeout(()=>{window.testAccountEnded=true;},50);
      });`);
    await ready('return window.testAccountEnded===true');
    await exec('document.querySelector(arguments[0]).click();return window.testExposedSettings??false',settings);
    await ready('return location.pathname==="/login"&&!document.querySelector("dialog[open]")');
    writeFileSync(join(evidence,browserName+'-candidate-result.json'),JSON.stringify({browser:native.info,synthetic:true,
      realWrites:0,workerHttp:requests.length,internalHttp,nativeViews:fixture.nativeHits.map(({view})=>view),settingsReturns,passed:true},null,2)+'\n',{mode:0o600});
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
    const entry='.dashboard-sidebar .dashboard-nav-item[href="/dashboard/editor?preview=publication"]';
    const panel='.publication-panel', review='dialog.publication-review[open]';
    const action=id=>panel+' [data-publication-action="'+id+'"]';
    const selected=state=>ready('return document.querySelector(".publication-panel")?.dataset.publicationStatus===arguments[0]',state);
    const primary=review+' .dashboard-action-primary';
    async function confirm(){
      assert.equal(await exec('return document.querySelector(arguments[0]).disabled',primary),true);
      await activate(review+' input[type=checkbox]');
      await activate(primary);
      await ready('return !document.querySelector(arguments[0])',review);
    }
    await activate(entry);
    await selected('unpublished');
    assert.equal(await exec('return document.querySelectorAll("dialog[open]").length'),0);
    await ready('return document.querySelector(".publication-notice")?.textContent.includes("未保存")');
    for(const state of ['unpublished','published','pending-update','withdrawn']){
      await activate('[data-publication-scenario="'+state+'"]');
      await selected(state);
      await screenshot('zh-'+state);
    }
    await activate('.publication-domain-options summary');
    assert.equal(await exec('return document.querySelectorAll(".publication-domain-options a").length'),0);
    await activate('.publication-domain-options summary');
    await activate('[data-publication-scenario=unpublished]');
    await activate(action('publish'));
    await ready('return document.activeElement?.closest("dialog")?.classList.contains("publication-review")');
    await screenshot('zh-review');
    await native.tab();
    await ready('return !!document.activeElement?.closest("dialog.publication-review")');
    await native.escape();
    await ready('return !document.querySelector(arguments[0])',review);
    await ready('return document.activeElement?.dataset.publicationAction==="publish"');
    await activate(action('publish'));
    await confirm();
    await selected('published');
    await activate('[data-publication-simulate]');
    await selected('pending-update');
    await activate('[data-publication-preview]');
    await ready('return document.querySelector(".site-preview-status")?.textContent.includes("示例发布版本 1")');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("第一版已保存的示例内容")');
    await canvasReady();
    assert.equal(await exec('return document.querySelector(".site-preview-body").textContent.includes("未保存的合成草稿")'),false);
    assert.equal(await exec('return document.querySelector(".site-preview-header").querySelectorAll("button").length'),1);
    await screenshot('zh-first-snapshot');
    await activate('.site-preview-close');
    await selected('pending-update');
    await activate(action('update'));
    await screenshot('zh-update');
    await confirm();
    await selected('published');
    await activate(action('withdraw'));
    await screenshot('zh-withdraw');
    await confirm();
    await selected('withdrawn');
    await activate(action('republish'));
    await confirm();
    await selected('published');
    await activate('[data-publication-preview]');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("更新后已保存的示例内容")');
    await activate('.site-preview-close');
    await activate(settings);
    await ready('return document.querySelector("dialog[open][data-preview-panel=appearance] h2")?.textContent==="网站设置"');
    assert.equal(await exec('return document.querySelector("dialog[open]").querySelectorAll(".publication-panel").length'),0);
    await canvasReady();
    await screenshot('zh-website-settings');
    await activate('.site-preview-palette:last-child > span');
    await ready('return !!document.querySelector(".site-preview-appearance input[type=color]")');
    await screenshot('zh-website-settings-custom');
    await activate('.site-preview-close');
    await selected('published');
    await settingsRoundtrip('发布工作台','.publication-workspace','escape');
    await selected('published');
    await activate('.publication-workspace-heading button');
    await ready('return document.querySelector("dialog[open][data-preview-panel=preview] h2")?.textContent==="完整网站预览"');
    assert.equal(await exec('return document.querySelector(".site-preview-header").querySelectorAll("button").length'),1);
    await canvasReady();
    await screenshot('zh-full-preview');
    await activate('.site-preview-close');
    await ready('return document.querySelector(arguments[0])?.value==="未保存的合成草稿"',draft);
    const dimensions=await exec(`const box=element=>Math.round(element.getBoundingClientRect().height);
      return {innerWidth,title:getComputedStyle(document.querySelector(".publication-workspace h1")).fontSize,
        segmentHeight:box(document.querySelector(".publication-scenario")),
        actionHeight:box(document.querySelector(".publication-state .dashboard-action"))};`);
    assert.ok(dimensions.segmentHeight>=36&&dimensions.segmentHeight<=40);
    assert.ok(dimensions.actionHeight>=36&&dimensions.actionHeight<=40);
    await exec(`window.wrongHistoryRows=0;
      const watch=new MutationObserver(()=>{
        if(location.search.includes('history=publication'))
          window.wrongHistoryRows+=document.querySelectorAll('.history-timeline [data-history-id^=example-]').length;
      });
      watch.observe(document.querySelector('body'),{childList:true,subtree:true});`);
    await activate('.publication-history-links [href$="tab=activity"]');
    await ready('return location.search.includes("tab=activity")&&document.querySelectorAll(".history-timeline [data-history-id^=publication-event]").length===4');
    assert.equal(await exec('return document.querySelectorAll(".history-timeline [data-history-id]").length'),4);
    assert.equal(await exec('return window.wrongHistoryRows'),0);
    await screenshot('zh-publication-activity');
    await ready('return document.activeElement===document.querySelector(".history-tabs [aria-selected=true]")');
    await exec('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}))');
    await ready('return location.search.includes("tab=versions")&&document.querySelectorAll(".history-important .history-row").length===2');
    await ready('return document.activeElement===document.querySelector(".history-tabs [aria-selected=true]")');
    assert.equal(await exec('return document.querySelectorAll(".history-versions,.history-version-group button:not(.history-row)").length'),0);
    await screenshot('zh-published-versions');
    await exec('history.back()');
    await ready('return location.search.includes("tab=activity")&&document.querySelectorAll(".history-timeline .history-row").length===4');
    await exec('history.forward()');
    await ready('return location.search.includes("tab=versions")&&document.querySelectorAll(".history-important .history-row").length===2');
    await native.reload();
    await ready('return !!document.querySelector(".history-important .history-row")');
    await settingsRoundtrip('已发布版本','.history-workspace');
    await activate(entry);
    await ready('return !!document.querySelector(".publication-history-links")');
    await activate('.publication-history-links [href$="tab=versions"]');
    await ready('return location.search.includes("tab=versions")&&document.querySelectorAll(".history-important .history-row").length===2');
    await native.viewport({width:1440,height:635});
    await native.navigate('/dashboard/history');
    await ready('return !!document.querySelector(".history-timeline [data-history-id^=example-]")');
    await settingsReady();
    assert.equal(await exec('return document.querySelectorAll("[data-history-id^=publication-event]").length'),0);
    await input('.history-search input','修改');
    await activate('.history-filter-actions .dashboard-action-primary');
    await settingsRoundtrip('修改记录筛选','.history-workspace');
    assert.equal(await exec('return document.querySelector(".history-search input").value'),'修改');
    await activate('.history-filter-actions button:last-child');
    await ready('return document.querySelectorAll(".history-timeline .history-row").length===6');
    await exec('scrollTo(0, Math.min(210,document.documentElement.scrollHeight-innerHeight))');
    await settingsRoundtrip('修改记录滚动','.history-workspace');
    await activate('.history-tabs button:last-child');
    await ready('return !!document.querySelector(".history-versions .history-row")');
    await settingsRoundtrip('普通版本历史','.history-workspace');
    await ready('return document.querySelector(".history-tabs button:last-child").getAttribute("aria-selected")==="true"');
    await native.viewport({width:1440,height:940});
    for(const [label,url,marker] of [
      ['概览','/dashboard','.dashboard-main h1'],
      ['我的网站','/dashboard/website','.website-status'],
      ['文件管理','/dashboard/files','.dashboard-main h1'],
      ...['profile','introduction','education','projects','experience','skills','awards','contact'].map(section=>[
        section,'/dashboard/editor#'+section,'.resume-editor h1']),
    ]){
      await native.navigate(url);
      await ready('return !!document.querySelector(arguments[0])',marker);
      if(label==='文件管理'&&browser.attach){
        await browser.attach('选择头像',fixturePng,'settings-return.png','image/png');
        await ready('return document.querySelector("[data-media-slot=avatar] strong")?.textContent==="settings-return.png"');
      }
      await settingsRoundtrip(label,marker,label==='概览'?'back':'button');
      if(label==='文件管理'&&browser.attach)
        await ready('return document.querySelector("[data-media-slot=avatar] strong")?.textContent==="settings-return.png"');
    }
    await native.navigate('/dashboard');
    await settingsReady();
    await activate(settings);
    await ready('return location.hash==="#website-settings"&&!!document.querySelector("dialog[open]")');
    await exec('history.back()');
    await ready('return !location.hash&&!document.querySelector("dialog[open]")');
    await exec('history.forward()');
    await ready('return location.hash==="#website-settings"&&!!document.querySelector("dialog[open]")');
    await native.reload();
    await ready('return !!document.querySelector("dialog[open]")');
    await activate('.site-preview-close');
    await ready('return location.pathname==="/dashboard/website"&&!document.querySelector("dialog[open]")');
    await native.navigate('/dashboard/editor?preview=appearance');
    await ready('return !!document.querySelector("dialog[open]")');
    await native.escape();
    await ready('return location.pathname==="/dashboard/website"&&!document.querySelector("dialog[open]")');
    await native.navigate('/dashboard/editor?preview=publication');
    await selected('unpublished');
    await settingsReady();
    await exec('const button=[...document.querySelectorAll("button")].find(button=>button.textContent==="English");button.click()');
    await ready('return document.documentElement.lang==="en"');
    await native.viewport({width:390,height:844});
    await activate('.dashboard-menu-toggle');
    await activate('.dashboard-mobile-navigation .dashboard-nav-item[href="/dashboard/editor?preview=publication"]');
    await activate('[data-publication-scenario=unpublished]');
    await selected('unpublished');
    await screenshot('en-narrow-workspace');
    await activate('.dashboard-menu-toggle');
    await activate('.dashboard-mobile-navigation .dashboard-nav-item[href="/dashboard/editor?preview=appearance"]');
    await canvasReady();
    await screenshot('en-narrow-settings');
    await activate('.site-preview-close');
    await selected('unpublished');
    await native.viewport({width:390,height:720});
    await activate(action('publish'));
    await ready('return document.querySelector("dialog.publication-review")?.textContent.includes("Review before publishing")');
    await screenshot('en-narrow-review');
    assert.equal(await noOverflow(),true);
    assert.equal(await exec('const review=document.querySelector("dialog.publication-review");return review.scrollWidth<=review.clientWidth+1 && review.getBoundingClientRect().right<=innerWidth'),true);
    assert.equal(await exec('const body=document.querySelector(".publication-review-body");body.scrollTop=body.scrollHeight;return body.scrollTop>0 && document.querySelector(".publication-review footer").getBoundingClientRect().bottom<=innerHeight'),true);
    await confirm();
    await selected('published');
    await activate('[data-publication-preview]');
    await ready('return document.querySelector(".site-preview-body")?.textContent.includes("This is the first saved example")');
    await canvasReady();
    await screenshot('en-narrow-snapshot');
    await changeAccount();
    await native.navigate('/dashboard/editor?preview=publication');
    await selected('unpublished');
    assert.equal(await exec('return document.querySelector(".publication-notice")?.textContent.includes("unsaved")??false'),false);
    assert.equal(requests.filter(r=>r.path.startsWith('/api/sites/')||r.path.startsWith('/api/files')||r.path.startsWith('/api/publish')).length,0);
    assert.ok(requests.filter(r=>r.body).every(r=>['/api/account/login','/api/account/logout'].includes(r.path)));
    writeFileSync(join(evidence,browserName+'-result.json'),JSON.stringify({browser:native.info,synthetic:true,
      viewport:[390,844],dimensions,settingsReturns,requests:requests.length,publicationRequests:0,realWrites:0,passed:true},null,2)+'\n',{mode:0o600});
  }
}catch(error){
  await browser?.screenshot('diagnostic-failure').catch(()=>undefined);
  writeFileSync(join(evidence,browserName+(candidate?'-candidate':'')+'-failure.json'),JSON.stringify({message:error.message,stack:error.stack,requests,
    page:await browser?.exec(`return {path:location.pathname,search:location.search,hash:location.hash,failed:document.documentElement.dataset.failed,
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
