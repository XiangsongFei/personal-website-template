import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {freeLocalPort,startS49Child,stopS49Child,localSocketClosed} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {createShareToken,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {pdfShareFixture} from '../fixtures/pdf-share.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';

const kind=process.argv[2],evidence=resolve(process.argv[3]);
assert.ok(['chrome','safari','firefox','webkit'].includes(kind));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s411-share-browser-'));
const result={browser:kind,synthetic:true,checks:[],cleanup:{}};
const mark=name=>{console.log('PASS',name);result.checks.push(name);};
let driver,driverPort,browser,local,sample,candidate;
const open=async origin=>{
  if(kind==='chrome'||kind==='safari')
    return openS49Browser({kind,origin,evidence,safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
  const pw=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
  const instance=await pw[kind].launch(),context=await instance.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:940},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort('blockedbyclient'));
  const page=await context.newPage();
  const script=(text,...args)=>page.evaluate('(()=>{return (function(){'+text+'})(...'+JSON.stringify(args)+');})()');
  return {
    native:{navigate:path=>page.goto(origin+path),viewport:size=>page.setViewportSize(size),escape:()=>page.keyboard.press('Escape'),
      pointerClick:selector=>page.locator(selector).click(), info:instance.version()},
    exec:script,ready:(text,...args)=>page.waitForFunction('(()=>{return (function(){'+text+'})(...'+JSON.stringify(args)+');})()',null,{timeout:12000}),
    screenshot:name=>page.screenshot({path:join(evidence,kind+'-'+name+'.png')}),
    close:()=>instance.close(), page,
  };
};

async function button(label,scope='body'){
  await browser.ready(`return [...(document.querySelector(arguments[1])?.querySelectorAll('button')??[])]
    .some(e=>e.textContent.trim()===arguments[0]&&!e.disabled&&e.getClientRects().length);`,label,scope);
  await browser.exec(`for(const e of document.querySelectorAll('[data-share-driver]')) delete e.dataset.shareDriver;
    [...document.querySelector(arguments[1]).querySelectorAll('button')]
    .find(e=>e.textContent.trim()===arguments[0]&&!e.disabled&&e.getClientRects().length).dataset.shareDriver='target';`,label,scope);
  await browser.native.pointerClick('[data-share-driver=target]');
}
async function field(selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`const e=document.querySelector(arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,arguments[1]);
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}
async function text(label,scope='body'){
  await browser.ready('return document.querySelector(arguments[1])?.textContent.includes(arguments[0]);',label,scope);
}
const filePanel='.pdf-share-owner', dialog='dialog[open]', preview='.pdf-share-demo';
async function login(name){
  await browser.native.navigate('/login');
  await browser.ready('return !!document.querySelector(".account-form button[type=submit]")');
  await browser.exec(`
    void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(async response=>{
        if(response.ok)location.assign('/dashboard')
        else document.documentElement.dataset.testLogin=String(response.status);
      });`,'user-'+name+'@example.invalid',TEST_PASSWORD);
  await browser.ready('return location.pathname==="/dashboard"');
}
const painted='return [...document.querySelectorAll("dialog[open] canvas")].some(c=>!c.hidden&&c.width>0&&c.height>0)';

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
    };
`);
}

try{
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safaridriver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  if(kind==='chrome'||kind==='safari'){
    const production='https://admin.example-cv.com',calls=[];
    sample=await pdfShareFixture({productionShape:true});
    local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},makeRuntime(){
      const mf=sample.mf;
      return {ready:mf.ready,dispose:()=>mf.dispose(),async dispatchFetch(target,init){
        const url=new URL(target),headers=new Headers(init.headers);
        if(headers.get('origin')===url.origin)headers.set('origin',production);
        calls.push(url.pathname);
        return mf.dispatchFetch(production+url.pathname+url.search,{...init,headers});
      }};
    }});
    browser=await open(local.origin);
    result.version=browser.native.info;
    await login('a');
    await browser.native.navigate('/dashboard/files');
    await text('简历分享',filePanel);
    await browser.ready('return document.title.includes("工作区");');
    await text('已过期',filePanel);
    await button('分享链接',filePanel);
    await field(dialog+' select','custom');
    await field(dialog+' input[type=number]','6');
    await browser.screenshot('owner-custom-duration-zh');
    await button('确认创建',dialog);
    await browser.ready('return document.querySelector(".pdf-share-copy")?.value.startsWith("https://share.example.invalid/");');
    const link=await browser.exec('return document.querySelector(".pdf-share-copy").value;');
    await browser.exec(`Object.getPrototypeOf(navigator.clipboard).writeText=function(value){
        window.shareClipboard=value;return Promise.resolve();
      };`);
    await button('复制链接',filePanel);
    assert.equal(await browser.exec('return window.shareClipboard'),link);
    await text('链接已复制。',filePanel);
    await button('接收方预览',filePanel);
    await button('查看 PDF',preview);
    await browser.ready(painted);
    await button('连续阅读',dialog);
    await button('下一页',dialog);
    await browser.ready('return !!document.querySelector(arguments[0]);','dialog [data-viewer-page="2"] canvas:not([hidden])');
    await field(dialog+' select[aria-label="PDF 缩放"]','125');
    await text('125%',dialog);
    await browser.screenshot('example-pdf-zh');
    await browser.native.escape();
    await browser.ready('return !document.querySelector("dialog[open]");');
    await watchDownload();
    await button('下载 PDF',preview);
    await browser.ready('return window.downloadedShare?.name.endsWith(".pdf")&&window.downloadedShare.digest.length===64');
    await button('撤销',filePanel);
    await button('确认撤销',dialog);
    await text('已撤销',filePanel);
    await button('接收方预览',filePanel);
    await text('此分享已过期或被撤销。',preview);
    await browser.screenshot('example-revoked-zh');
    await browser.exec("localStorage.setItem('example-cv-users:locale','en')");
    await browser.native.viewport({width:390,height:820});
    await browser.native.reload();
    await text('Résumé sharing',filePanel);
    await button('Share link',filePanel+' li:nth-child(2)');
    await field(dialog+' select','calendar');
    const future=new Date(Date.now()+7*86400_000).toISOString().slice(0,16);
    await field(dialog+' input[type=datetime-local]',future);
    await text('Time zone',dialog);
    await browser.screenshot('owner-calendar-en-390');
    await button('Create share',dialog);
    await text('Share record updated.',filePanel);
    await button('Recipient preview',filePanel);
    await text('resume-sample-en.pdf',preview);
    await button('View PDF',preview);
    await browser.ready(painted);
    assert.ok((await browser.exec('return innerWidth'))<=400);
    await browser.screenshot('example-pdf-en-390');
    await browser.native.escape();
    assert.equal(calls.some(path=>path.startsWith('/api/resume-shares')||path.startsWith('/share/')),false);
    await browser.exec("void fetch('/api/account/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});");
    await login('b');
    await browser.native.navigate('/dashboard/files');
    await text('Résumé sharing',filePanel);
    assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy")'),false);
    mark('Owner demo, copy action, custom hours/calendar, viewer, revocation, expiry and account change');
    await browser.close();browser=undefined;
    await local.close();local=undefined;
    result.cleanup.sample=true;
  }

  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},makeRuntime(options){
    const fixture=pdfShareFixture({origin:options.bindings.USERS_APP_ORIGIN});
    return {ready:fixture.then(async f=>{candidate=f;return f.mf.ready;}),dispose:async()=>{await (await fixture).mf.dispose();},
      dispatchFetch:async(target,init)=>(await fixture).mf.dispatchFetch(target,init)};
  }});
  browser=await open(local.origin);
  result.version=browser.native.info;
  if(kind==='chrome'){
    await login('a');
    await browser.native.navigate('/dashboard/files');
    await text('中文简历.pdf',filePanel);
    await button('分享链接',filePanel);
    candidate.controls.lost=true;
    await button('确认创建',dialog);
    await text('结果待核对',filePanel);
    const pending=await browser.exec("return Object.entries(sessionStorage).find(([key])=>key.startsWith('ecv:pdf-share-pending:'))?.[1];");
    assert.deepEqual(Object.keys(JSON.parse(pending)).sort(),['fingerprint','key']);
    for(let i=0;i<80&&candidate.controls.lost;i++)await wait(50);
    assert.equal(candidate.records.size,1);
    await browser.native.reload();
    await button('核对原请求',filePanel);
    await text('原链接已无法恢复',filePanel);
    assert.equal(await browser.exec('return !!document.querySelector(".pdf-share-copy")'),false);
    assert.equal(candidate.records.size,1);
    await browser.screenshot('owner-confirmed-lost-reply');
    mark('Owner reload reconciles the original request without reconstructing the token');
    await button('分享链接',filePanel);
    candidate.controls.catalogFault=true;
    await button('确认创建',dialog);
    await text('分享记录已更新。',filePanel);
    await browser.ready('return document.querySelector(".pdf-share-copy")?.value.includes("/share/resume#");');
    assert.equal(candidate.records.size,2);
    mark('Committed share keeps its one-time link if catalog refresh is unavailable');
    await browser.close();
    browser=await open(local.origin);
  }
  const previousOwnerCalls=candidate.calls.owner;
  const chosen=candidate.files.find(row=>row.state==='ready'&&row.kind==='pdf-en');
  const token=createShareToken(),digest=await tokenDigest(token),now=Date.now();
  const shareId=crypto.randomUUID();
  candidate.records.set(shareId,{shareId,digest,file:chosen,siteId:chosen.siteId,createdAt:new Date(now).toISOString(),
    expiresAt:new Date(now+3600_000).toISOString(),revokedAt:null,memo:''});
  await browser.native.viewport({width:390,height:820});
  await browser.native.navigate('/share/resume#'+token);
  if(browser.page){
    const page=browser.page;
    await page.getByText('Resume.pdf',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).hash,'');
    await page.getByRole('button',{name:'English',exact:true}).click();
    await page.getByRole('button',{name:'View PDF',exact:true}).click();
    await page.locator('dialog[open] canvas:not([hidden])').first().waitFor();
    await browser.screenshot('recipient-pdf-en-390');
    await page.keyboard.press('Escape');
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download PDF',exact:true}).click()]);
    assert.equal(download.suggestedFilename(),'Resume.pdf');
    const stream=await download.createReadStream(),parts=[];
    for await(const part of stream)parts.push(part);
    assert.deepEqual(Buffer.concat(parts),Buffer.from(chosen.bytes));
    candidate.records.get(shareId).revokedAt=new Date().toISOString();
    await page.getByRole('button',{name:'Download PDF',exact:true}).click();
    await page.getByText('This link is unavailable.',{exact:false}).waitFor();
    await browser.native.navigate('/share/resume#'+token);
    await page.getByText('This share has expired or been revoked.',{exact:true}).waitFor();
    await browser.screenshot('recipient-revoked-en-390');
  }else{
    await text('Resume.pdf','.pdf-share-receiver');
    assert.equal(await browser.exec('return location.hash'),'');
    assert.equal(await browser.exec('return Boolean(document.querySelector(".dashboard,.auth-screen,iframe,embed,object"))'),false);
    await button('English','.pdf-share-receiver');
    await button('View PDF','.pdf-share-document');
    await browser.ready(painted);
    await browser.screenshot('recipient-pdf-en-390');
    await browser.native.escape();
    await browser.ready('return !document.querySelector("dialog[open]");');
    if(kind==='chrome'){
      const download=await browser.native.privateDownload('Shared résumé',undefined,'Download PDF','.pdf-share-receiver');
      assert.equal(download.name,'Resume.pdf');assert.deepEqual(download.bytes,Buffer.from(chosen.bytes));
    }else{
      await watchDownload();
      await button('Download PDF','.pdf-share-document');
      await browser.ready('return window.downloadedShare?.name==="Resume.pdf"');
      assert.equal(await browser.exec('return window.downloadedShare.digest'),chosen.sha256);
    }
    candidate.records.get(shareId).revokedAt=new Date().toISOString();
    await button('Download PDF','.pdf-share-document');
    await text('This link is unavailable.','.pdf-share-receiver');
    await browser.native.navigate('/share/resume#'+token);
    await text('This share has expired or been revoked.','.pdf-share-receiver');
    await browser.screenshot('recipient-revoked-en-390');
  }
  assert.ok(candidate.calls.native>=2);
  assert.equal(candidate.calls.owner,previousOwnerCalls);
  mark('anonymous separate page, fragment scrub, PDF view and exact download, warm revoke and closed revisit');
}finally{
  await browser?.close();
  if(local){await local.close();result.cleanup[candidate?'recipient':'sample']=true;}
  if(candidate)result.cleanup.recipient=await localSocketClosed({host:'127.0.0.1',port:Number(new URL(candidate.origin).port)});
  else if(sample&&!result.cleanup.sample)await sample.mf.dispose();
  if(driver){await stopS49Child(driver);result.cleanup.safari=await localSocketClosed({host:'127.0.0.1',port:driverPort});}
  rmSync(root,{recursive:true});
  writeFileSync(join(evidence,kind+'.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
}
