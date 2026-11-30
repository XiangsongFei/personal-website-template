import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {freeLocalPort,startS49Child,stopS49Child,localSocketClosed} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {createShareResponseAudit} from '../../scripts/s411-share/response-audit.mjs';
import {createShareToken,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {pdfShareFixture,syntheticResume} from '../fixtures/pdf-share.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';

const kind=process.argv[2],evidence=resolve(process.argv[3]);
assert.ok(['chrome','safari'].includes(kind));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s411-share-ui-'));
const result={browser:kind,synthetic:true,checks:[],measurements:{},cleanup:{}};
const mark=name=>{console.log('PASS',name);result.checks.push(name);};
const tokens=new Set();
const audit=createShareResponseAudit();
const owner='.pdf-share-owner',dialog='dialog[open]',recipient='.pdf-share-receiver';
const painted='return [...document.querySelectorAll("dialog[open] canvas")].some(c=>!c.hidden&&c.width>0&&c.height>0)';
let safari,driverPort,browser,local,candidate;

async function open(){
  return openS49Browser({kind,origin:local.origin,evidence,clipboard:kind==='chrome',networkAudit:audit,
    safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
}
async function click(selector){
  await browser.ready('return [...document.querySelectorAll(arguments[0])].some(e=>e.getClientRects().length);',selector);
  await browser.native.snapshotNetwork?.();
  await browser.native.pointerClick(selector);
}
async function button(label,scope='body'){
  const locate=`const [label,scope]=arguments;
    const element=[...(document.querySelector(scope)?.querySelectorAll('button')??[])].find(e=>
      (e.getAttribute('aria-label')??e.textContent.trim())===label&&!e.disabled&&e.getClientRects().length&&!e.closest('[hidden]'));
    if(!element)return null;
    element.scrollIntoView({block:'nearest'});
    const box=element.getBoundingClientRect(),x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
    if(!element.contains(document.elementFromPoint(x,y)))return null;
    for(const tagged of document.querySelectorAll('[data-share-driver]'))delete tagged.dataset.shareDriver;
    element.dataset.shareDriver='target';
    return [x,y];`;
  try{
    await browser.ready(locate,label,scope);
    await browser.native.snapshotNetwork?.();
    if(kind==='safari'){
      const point=await browser.exec(locate,label,scope);
      assert.ok(point,'button moved before Safari pointer input');
      await browser.native.clickAt(...point);
    }else await browser.native.pointerClick('[data-share-driver=target]');
  }catch(error){throw Error('Button not interactable: '+label+' in '+scope,{cause:error});}
}
async function field(selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`const e=document.querySelector(arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,arguments[1]);
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}
async function shows(label,scope='body'){
  await browser.ready('return document.querySelector(arguments[1])?.textContent.includes(arguments[0]);',label,scope);
}
async function login(name){
  await browser.native.navigate('/login');
  await browser.ready('return !!document.querySelector(".account-form button[type=submit]");');
  await browser.native.snapshotNetwork?.();
  await browser.exec(`void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(response=>{
      if(response.ok)location.assign('/dashboard');
      else document.documentElement.dataset.syntheticLogin=String(response.status);
    });`,'user-'+name+'@example.invalid',TEST_PASSWORD);
  await browser.ready('return location.pathname==="/dashboard";');
}
async function logout(){
  await browser.native.navigate('/account');
  await browser.ready('return !!document.querySelector(".account-security button");');
  const lang=await browser.exec("return localStorage.getItem('example-cv-users:locale');");
  await button(lang==='en'?'Sign out':'退出登录','.account-security');
  await browser.ready('return location.pathname==="/login"&&!!document.querySelector(".account-form");');
}
async function measure(label,selector){
  const value=await browser.exec(`const root=document.querySelector(arguments[0]),box=root.getBoundingClientRect();
    return {viewport:innerWidth,height:innerHeight,width:Math.round(box.width),top:Math.round(box.top),left:Math.round(box.left),
      right:Math.round(box.right),bottom:Math.round(box.bottom),pageScroll:document.documentElement.scrollWidth};`,selector);
  assert.ok(value.viewport>=390&&value.viewport<=400&&value.left>=-1&&value.right<=value.viewport+1&&value.pageScroll<=value.viewport+1,label);
  result.measurements[label]=value;
}
async function watchDownload(){
  await browser.exec(`
    const original=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
    URL.createObjectURL=function(bytes){
      const address=original.call(this,bytes);
      if(bytes instanceof Blob&&bytes.type==='application/pdf'){
        window.shareReadback=bytes.arrayBuffer().then(data=>crypto.subtle.digest('SHA-256',data))
          .then(hash=>[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join(''));
      }
      return address;
    };
    HTMLAnchorElement.prototype.click=function(){
      if(!this.href.startsWith('blob:')||!window.shareReadback)return click.call(this);
      const name=this.download;
      void window.shareReadback.then(digest=>{window.downloadedShare={name,digest};});
      URL.createObjectURL=original;HTMLAnchorElement.prototype.click=click;
    };
  `);
}
async function probeOwnerToken(){
  await browser.exec(`const original=Crypto.prototype.getRandomValues;
    Crypto.prototype.getRandomValues=function(buffer){
      const value=original.call(this,buffer);
      if(buffer instanceof Uint8Array&&buffer.byteLength===32)
        window.syntheticShareToken=btoa(String.fromCharCode(...buffer)).replace(/=+$/,'').replace(/\\+/g,'-').replace(/\\//g,'_');
      return value;
    };`);
}
async function collectOwnerToken(){
  const token=await browser.exec(`const value=window.syntheticShareToken;delete window.syntheticShareToken;return value;`);
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  tokens.add(token);
  assert.ok(await browser.exec(`const secret=arguments[0],leaves=[location.href,document.referrer,document.cookie,
    ...Object.values(localStorage),...Object.values(sessionStorage),...performance.getEntriesByType('resource').map(e=>e.name)];
    return leaves.every(value=>!value.includes(secret));`,token));
  return token;
}
function runtimeFixture(options){
  return ({bindings})=>{
    const fixture=pdfShareFixture({...options,origin:bindings.USERS_APP_ORIGIN});
    return {ready:fixture.then(async f=>{
      if(!options.productionShape)candidate=f;
      return f.mf.ready;
    }),dispose:async()=>{await (await fixture).mf.dispose();},
    async dispatchFetch(target,init){
      const f=await fixture;
      if(!options.productionShape)return f.mf.dispatchFetch(target,init);
      const url=new URL(target),headers=new Headers(init.headers),production='https://admin.example-cv.com';
      if(headers.get('origin')===url.origin)headers.set('origin',production);
      return f.mf.dispatchFetch(production+url.pathname+url.search,{...init,headers});
    }};
  };
}
async function serve(options){
  return openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    responseAudit:audit,completeResponses:true,makeRuntime:runtimeFixture(options)});
}
async function restart(){
  await browser.close();browser=undefined;
  assert.ok(await local.close());local=undefined;
}

try{
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    safari=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],
      {cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safaridriver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  local=await serve({productionShape:true});browser=await open();result.version=browser.native.info;
  await browser.native.navigate('/dashboard/shares');
  await browser.ready('return location.pathname==="/login";');
  await login('a');
  await click('.dashboard-sidebar a[href="/dashboard/shares"]');
  await shows('简历分享',owner);
  assert.equal(await browser.exec('return document.querySelector(\'.dashboard-sidebar a[href="/dashboard/shares"]\').getAttribute("aria-current");'),'page');
  await shows('简历分享','.dashboard-breadcrumb');
  await browser.screenshot('workspace-zh');
  await click('.dashboard-sidebar a[href="/dashboard/files"]');
  await shows('文件目录','.media-directory');
  await shows('分享示例文件','.media-directory');
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-owner");'),false);
  await browser.attach('添加 PDF 文件',await syntheticResume('Private local fixture','local'), 'browser-only.pdf','application/pdf');
  await shows('browser-only.pdf','.media-directory');
  await shows('正式分享须等上传和验证服务开放','.media-directory');
  const privateRow=await browser.exec(`const row=[...document.querySelectorAll('.media-file-list li')].find(e=>e.textContent.includes('browser-only.pdf'));
    return {share:!!row?.querySelector('a[href*="/dashboard/shares"]'),view:!!row?.querySelector('button[aria-label*="browser-only.pdf"]')};`);
  assert.deepEqual(privateRow,{share:false,view:true});
  await click('button[aria-label="查看 PDF：browser-only.pdf"]');
  await browser.ready(painted);
  await browser.native.escape();
  await browser.ready('return !document.querySelector("dialog[open]");');
  await browser.attach('添加图片',fixturePng,'browser-only.png','image/png');
  await shows('browser-only.png','.media-directory');
  await click('button[aria-label="查看图片 browser-only.png"]');
  await browser.ready('return document.querySelector("dialog[open] img")?.naturalWidth===96;');
  await browser.native.escape();
  await browser.ready('return !document.querySelector("dialog[open]");');
  await browser.exec("document.getElementById('share-sample-files')?.scrollIntoView({block:'center'});");
  await browser.screenshot('file-library-shortcuts');
  const shortcut='.media-directory a[aria-label$="resume-sample-en.pdf"]';
  await click(shortcut);
  await shows('resume-sample-en.pdf','.pdf-share-selection');
  await browser.native.snapshotNetwork?.();
  await browser.exec('history.back();');
  await shows('文件目录','.media-directory');
  await wait(300);
  await browser.native.snapshotNetwork?.();
  await browser.exec('history.forward();');
  await shows('resume-sample-en.pdf','.pdf-share-selection');
  await wait(300);
  await browser.native.reload();
  await shows('resume-sample-en.pdf','.pdf-share-selection');
  await button('创建分享',owner);
  assert.match(await browser.exec('return document.querySelector("#share-file").selectedOptions[0].textContent;'),/resume-sample-en.pdf/);
  for(const label of ['1 天','7 天','30 天']){
    await button(label,dialog);
    assert.equal(await browser.exec('return document.querySelector("dialog .pdf-share-chips button[aria-pressed=true]").textContent.trim();'),label);
  }
  const originalEstimate=await browser.exec('return Date.parse(document.querySelector(".pdf-share-expiry time").dateTime);');
  await browser.exec(`const actual=Date.now;Date.now=()=>actual()+2*3600_000;
    window.dispatchEvent(new Event('focus'));Date.now=actual;`);
  await browser.ready('return Date.parse(document.querySelector(".pdf-share-expiry time").dateTime)>arguments[0]+3600_000;',originalEstimate);
  await browser.exec("window.dispatchEvent(new Event('focus'));");
  await browser.ready('return Math.abs(Date.parse(document.querySelector(".pdf-share-expiry time").dateTime)-arguments[0])<120_000;',originalEstimate);
  await browser.screenshot('create-presets-zh');
  await button('自定义时长',dialog);
  await field(dialog+' input[type=number]','91');
  await button('天',dialog);
  await button('确认创建',dialog);
  await shows('有效期或备注无效',dialog);
  await field(dialog+' input[type=number]','6');
  await button('小时',dialog);
  await browser.screenshot('create-custom-zh');
  await button('确认创建',dialog);
  await shows('分享已创建',dialog);
  const exampleLink=await browser.exec('return document.querySelector(".pdf-share-copy").value;');
  assert.match(exampleLink,/^https:\/\/share\.example\.invalid\/resume#example-/);
  await browser.exec(`Object.getPrototypeOf(navigator.clipboard).writeText=function(value){window.shareClipboard=value;return Promise.resolve();};`);
  await button('复制链接',dialog);
  assert.equal(await browser.exec('const value=window.shareClipboard;delete window.shareClipboard;return value;'),exampleLink);
  await shows('已复制',dialog);
  await browser.screenshot('share-created-copied-zh');
  await button('接收方预览',dialog);
  await browser.ready(painted);
  await shows('接收方示例',dialog);
  await watchDownload();
  await button('下载 PDF',dialog);
  await browser.ready('return window.downloadedShare?.name==="resume-sample-en.pdf"&&window.downloadedShare.digest.length===64;');
  await button('连续阅读',dialog);
  await button('下一页',dialog);
  await browser.ready('return !!document.querySelector(\'dialog [data-viewer-page="2"] canvas:not([hidden])\');');
  await field(dialog+' select[aria-label="PDF 缩放"]','125');
  await shows('125%',dialog);
  await browser.ready(painted);
  await button('适应页面',dialog);
  await browser.ready(painted);
  await browser.screenshot('recipient-preview-zh');
  await browser.native.escape();
  await shows('分享已创建',dialog);
  await button('完成',dialog);
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy");'),false);
  await button('撤销','.pdf-share-list li:first-child');
  await shows('已经下载的副本无法收回',dialog);
  await button('确认撤销',dialog);
  await click('.pdf-share-filters button:last-child');
  assert.equal(await browser.exec('return document.querySelectorAll(".pdf-share-list li").length;'),1);
  await button('接收方预览','.pdf-share-list li');
  await shows('此分享已过期或被撤销。',dialog);
  assert.equal(await browser.exec('return !!document.querySelector("dialog canvas");'),false);
  await browser.screenshot('recipient-revoked-zh');
  await browser.native.escape();
  await click('.pdf-share-filters button:nth-child(3)');
  await shows('已过期','.pdf-share-list li');
  await button('接收方预览','.pdf-share-list li');
  await shows('此分享已过期或被撤销。',dialog);
  await browser.native.escape();
  await button('English','.dashboard-header');
  await browser.native.viewport({width:390,height:840});
  await button('Open navigation','.dashboard-header');
  await shows('Résumé sharing','#dashboard-mobile-navigation');
  await button('Close navigation','.dashboard-header');
  await shows('Résumé sharing',owner);
  await measure('workspace-390',owner);
  await browser.screenshot('workspace-en-390');
  await button('New share',owner);
  await button('Specific date and time',dialog);
  const localZone=await browser.exec('return Intl.DateTimeFormat().resolvedOptions().timeZone;');
  await shows('Local · '+localZone,dialog);
  await button('UTC',dialog);
  await field(dialog+' input[type=datetime-local]',new Date(Date.now()+7*86400_000).toISOString().slice(0,16));
  await shows('Estimated expiry',dialog);
  await measure('create-calendar-390',dialog);
  await browser.screenshot('create-calendar-en-390');
  await button('Create share',dialog);
  await shows('Share created',dialog);
  await button('Recipient preview',dialog);
  await browser.ready(painted);
  await measure('recipient-390',dialog);
  await browser.screenshot('recipient-preview-en-390');
  await browser.native.escape();
  await button('Done',dialog);
  await logout();
  await login('b');
  await browser.native.navigate('/dashboard/shares');
  await shows('Résumé sharing',owner);
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy,.pdf-share-state[data-state=active]");'),false);
  mark('Protected desktop and mobile workspace, same directory, private local PDF, presets, custom date/time, copy, preview, filters and session switch');
  await restart();
  result.cleanup.sample=true;

  local=await serve({routeAssets(request,{auth,siteIds,files}){
    const actor=auth.principal(request);
    if(!actor)return new Response(null,{status:403});
    const siteId=siteIds.get(actor.id),siteFiles=files.filter(file=>file.siteId===siteId);
    const linked=siteFiles.find(file=>file.kind==='pdf-zh'&&file.state==='ready');
    return Response.json({siteId,projectIds:[],files:siteFiles.map(({id,name,kind,size,sha256,state})=>({id,name,kind,size,sha256,state})),
      references:linked?{'pdf-zh':linked.id}:{},revision:0,capabilities:{png:true,pdf:true}});
  }});
  browser=await open();await login('a');
  await browser.native.navigate('/dashboard/files');
  const ready=candidate.files.filter(file=>file.owner===candidate.auth.ids.A&&file.state==='ready'&&file.kind.startsWith('pdf-'));
  const qualified=ready.find(file=>file.kind==='pdf-en');
  const denied=candidate.files.filter(file=>!ready.includes(file)&&file.owner===candidate.auth.ids.A);
  await browser.ready('return document.querySelectorAll(".private-assets-list a[href^=\'/dashboard/shares?asset=\']").length===2;');
  for(const file of denied){
    assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);','a[href="/dashboard/shares?asset='+file.id+'"]'),false);
  }
  await click('a[href="/dashboard/shares?asset='+qualified.id+'"]');
  await shows(qualified.name,'.pdf-share-selection');
  await button('创建分享',owner);
  assert.deepEqual(await browser.exec('return [...document.querySelector("#share-file").options].map(x=>x.value).sort();'),ready.map(x=>x.id).sort());
  assert.equal(await browser.exec('return document.querySelector("#share-file").value;'),qualified.id);
  await browser.native.escape();
  for(const file of [...denied,candidate.files.find(file=>file.owner===candidate.auth.ids.B&&file.state==='ready')]){
    await browser.native.navigate('/dashboard/shares?asset='+file.id);
    await shows('该文件当前不可分享','.pdf-share-selection');
    assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy,dialog[open]");'),false);
  }
  await browser.native.navigate('/dashboard/shares?asset=fragment-not-an-id');
  await shows('该文件当前不可分享','.pdf-share-selection');
  await browser.native.navigate('/dashboard/shares?asset='+qualified.id);
  await probeOwnerToken();
  await button('创建分享',owner);
  await button('自定义时长',dialog);await button('天',dialog);await field(dialog+' input[type=number]','91');
  await button('确认创建',dialog);
  await shows('服务未接受该有效期或备注',owner);
  const rejectedToken=await collectOwnerToken();
  assert.equal(candidate.records.size,0);
  candidate.controls.lost=true;
  await button('创建分享',owner);await button('确认创建',dialog);
  await shows('结果待核对',owner);
  await browser.ready('return !!sessionStorage.getItem(Object.keys(sessionStorage).find(x=>x.startsWith("ecv:pdf-share-pending:")));');
  const pending=await browser.exec(`return Object.entries(sessionStorage).find(([key])=>key.startsWith('ecv:pdf-share-pending:'))?.[1];`);
  assert.deepEqual(Object.keys(JSON.parse(pending)).sort(),['fingerprint','key']);
  const lostToken=await collectOwnerToken();
  const lostDigest=await tokenDigest(lostToken);
  assert.ok([...candidate.records.values()].some(row=>row.digest===lostDigest));
  await browser.native.reload();
  await button('核对原请求',owner);
  await shows('原链接无法恢复',owner);
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy");'),false);
  assert.equal(candidate.records.size,1);
  await browser.screenshot('owner-reconciled-no-link');
  await probeOwnerToken();
  await button('创建分享',owner);
  candidate.controls.catalogFault=true;
  await browser.exec('const original=Date.now;window.restoreTestClock=()=>{Date.now=original;};Date.now=()=>original()+8*86400_000;');
  await button('确认创建',dialog);
  await shows('分享已创建',dialog);
  await browser.ready('return !!document.querySelector(".pdf-share-copy")?.value;');
  await browser.exec('window.restoreTestClock();delete window.restoreTestClock;');
  const link=await browser.exec('return document.querySelector(".pdf-share-copy").value;');
  const token=await collectOwnerToken();
  assert.equal(new URL(link).hash.slice(1),token);
  assert.notEqual(token,rejectedToken);
  const digest=await tokenDigest(token);
  const created=[...candidate.records.values()].find(row=>row.digest===digest);
  assert.equal(created.file.id,qualified.id);
  assert.equal(created.file.nativeVersion,qualified.nativeVersion);
  await button('完成',dialog);
  assert.equal(await browser.exec('return document.body.textContent.includes(arguments[0])||!!document.querySelector(".pdf-share-copy");',token),false);
  await browser.exec(`const original=Date.now;window.restoreTestClock=()=>{Date.now=original;};
    Date.now=()=>original()+16*86400_000;window.dispatchEvent(new Event('focus'));`);
  await browser.ready('return !document.querySelector(".pdf-share-state[data-state=active]");');
  await browser.exec("window.restoreTestClock();delete window.restoreTestClock;window.dispatchEvent(new Event('focus'));");
  await browser.ready('return !!document.querySelector(".pdf-share-state[data-state=active]");');
  await button('查看链接','.pdf-share-list li:first-child');
  await shows('分享链接',dialog);
  assert.equal(await browser.exec('return document.querySelector(".pdf-share-copy").value;'),link);
  await browser.exec(`const original=window.open;window.open=(url,target,options)=>{
    window.syntheticRecipientWindow={url,target,options};window.open=original;return null;
  };`);
  await button('接收方预览',dialog);
  assert.deepEqual(await browser.exec(`const result=window.syntheticRecipientWindow;delete window.syntheticRecipientWindow;return result;`),
    {url:link,target:'_blank',options:'noopener,noreferrer'});
  await browser.native.escape();
  assert.equal(await browser.exec('return document.documentElement.innerHTML.includes(arguments[0]);',token),false);
  await logout();
  await login('b');
  await browser.native.navigate('/dashboard/shares?asset='+qualified.id);
  await shows('该文件当前不可分享','.pdf-share-selection');
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy,.pdf-share-state[data-state=active]")||Object.keys(sessionStorage).some(k=>k.startsWith("ecv:pdf-share-pending:"));'),false);
  candidate.controls.ownerEnabled=false;
  await browser.native.reload();
  await shows('无法完成操作',owner);
  assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-state,.pdf-share-copy")'),false);
  candidate.controls.ownerEnabled=true;
  mark('Qualified current and unassigned PDFs only, fixed version, server expiry denial, UNKNOWN and same original key, no-link state, no simulated fallback');
  await browser.close();browser=undefined;
  browser=await open();
  assert.deepEqual(await browser.native.cookies(),[]);
  await browser.native.viewport({width:390,height:840});
  await browser.native.navigate('/share/resume#'+token);
  await shows(qualified.name,recipient);
  await button('English',recipient);
  assert.ok(await browser.exec(`const secret=arguments[0];return !location.hash&&!document.referrer&&
    !navigator.serviceWorker?.controller&&!document.querySelector('.dashboard,.auth-screen,iframe,embed,object')&&
    [...Object.values(localStorage),...Object.values(sessionStorage),...performance.getEntriesByType('resource').map(e=>e.name)]
    .every(value=>!value.includes(secret));`,token));
  await button('View PDF',recipient);
  await browser.ready(painted);
  await measure('anonymous-recipient-390',dialog);
  await browser.screenshot('anonymous-recipient-pdf-en-390');
  await browser.native.escape();
  if(kind==='chrome'){
    const downloaded=await browser.native.privateDownload('Shared résumé',undefined,'Download PDF',recipient);
    assert.deepEqual(downloaded.bytes,Buffer.from(qualified.bytes));
  }else{
    await watchDownload();await button('Download PDF',recipient);
    await browser.ready('return window.downloadedShare?.name==="Resume.pdf";');
    assert.equal(await browser.exec('return window.downloadedShare.digest;'),qualified.sha256);
  }
  created.revokedAt=new Date().toISOString();
  await button('Download PDF',recipient);
  await shows('This link is unavailable.',recipient);
  await browser.native.navigate('/share/resume#'+token);
  await shows('This share has expired or been revoked.',recipient);
  await browser.screenshot('anonymous-recipient-revoked-en-390');
  const invalid=createShareToken();tokens.add(invalid);
  await browser.native.navigate('/share/resume#'+invalid);
  await shows('This link is unavailable.',recipient);
  assert.equal(await browser.exec('return !!document.querySelector("canvas,dialog[open]")||!!location.hash;'),false);
  assert.ok(candidate.calls.native>=2);
  mark('Anonymous pinned PDF read, exact download, new request after revocation, fragment and storage cleanup');
  await restart();
  result.cleanup.candidate=true;

  const recorded=await audit.scan(tokens);
  result.audit=recorded;
  assert.equal(recorded.responses,recorded.requests);
  assert.equal(recorded.scanned,recorded.responses);
  for(const key of ['interrupted','missing','duplicate','uncorrelated','unreadable','pendingResponses'])assert.equal(recorded[key],0,key);
  assert.equal(recorded.matches.length,0,'forbidden token matches');
  assert.equal(recorded.browserCrosscheck[kind].unmatched,0,'browser response correlation');
  const gatewayOnly=recorded.browserCrosscheck[kind].gatewayOnly;
  const browserTimingExclusions=entry=>
    entry.route==='browser_icon'&&entry.status===404?'optional icon':
    kind==='safari'&&entry.route==='dashboard'&&entry.status===303?'redirect hop':
    kind==='safari'&&['login','logout'].includes(entry.route)&&entry.status===200?'session action with immediate navigation':
    kind==='safari'&&['static_asset','login_page'].includes(entry.route)&&entry.status===200?'resource replaced on navigation':
    kind==='safari'&&entry.route==='recipient_pdf'&&entry.status===410&&recorded.index.some(row=>
      row.id===entry.id&&row.method==='GET'&&row.scanned&&row.complete&&row.noBodyReason==='empty recipient denial')?
      'empty denied download omitted by Safari Resource Timing':undefined;
  result.gatewayOnlyReasons=gatewayOnly.map(entry=>({...entry,reason:browserTimingExclusions(entry)}));
  assert.ok(result.gatewayOnlyReasons.every(entry=>entry.reason),'unexplained gateway-only request');
  assert.ok(gatewayOnly.every(entry=>recorded.index.some(row=>row.id===entry.id&&row.scanned)),'gateway-only responses were fully scanned');
  if(kind==='safari')assert.deepEqual(recorded.safariPdfDenials,{responses:2,completeEmptyNoStore:2});
  mark('Complete synthetic response audit and token scan');
}finally{
  await browser?.close();
  if(local)result.cleanup.failedWorker=await local.close();
  if(!result.audit&&tokens.size)result.audit=(await audit.scanAfterStop(tokens))?.workerResponses;
  if(safari){await stopS49Child(safari);result.cleanup.safari=await localSocketClosed({host:'127.0.0.1',port:driverPort});}
  rmSync(root,{recursive:true});
  writeFileSync(join(evidence,kind+'.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
}
