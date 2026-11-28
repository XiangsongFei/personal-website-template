import assert from 'node:assert/strict';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';

const driver=process.env.S47_SAFARI_DRIVER;
assert.match(driver,/^http:\/\/127\.0\.0\.1:\d+$/);
const socket=createServer().listen(0,'127.0.0.1');
await once(socket,'listening');
const {port}=socket.address();
await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
const origin='https://localhost:'+port;
const fixture=await introductionRuntime({port,origin,receiptRecovery:true,combinedText:true});
await fixture.mf.ready;

async function wire(path,method,body){
  const response=await fetch(driver+'/session'+path,{method,redirect:'error',signal:AbortSignal.timeout(10000),
    ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  assert.ok(response.ok,'NATIVE_SAFARI_HTTP_'+response.status);
  return (await response.json()).value;
}
let session;
try {
  const {sessionId,capabilities}=await wire('','POST',{capabilities:{alwaysMatch:{browserName:'safari',acceptInsecureCerts:true}}});
  session='/'+sessionId;
  const execute=(script,args=[])=>wire(session+'/execute/sync','POST',{script,args});
  const navigate=path=>wire(session+'/url','POST',{url:origin+path});
  const waitFor=async(script,args=[])=>{
    for(let n=0;n<80;n++){if(await execute(script,args))return;await wait(80);}
    throw Error('NATIVE_SAFARI_UI_NOT_READY');
  };
  const fill=(selector,text)=>execute(
    'const [selector,text]=arguments,input=document.querySelector(selector);input.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,text);input.dispatchEvent(new Event("input",{bubbles:true}));if(input.type==="color")input.dispatchEvent(new Event("change",{bubbles:true}));',[selector,text]);
  const select=(label,value)=>execute('const [label,value]=arguments;const field=[...document.querySelectorAll("dialog[open] select")].find(e=>e.getAttribute("aria-label")===label);field.value=value;field.dispatchEvent(new Event("change",{bubbles:true}));',[label,value]);
  const click=(selector)=>execute('document.querySelector(arguments[0]).click();',[selector]);
  const clickByText=(selector,label)=>execute('[...document.querySelectorAll(arguments[0])].find(el=>el.textContent.trim()===arguments[1]).click();',[selector,label]);
  await wire(session+'/window/rect','POST',{width:1400,height:900,x:0,y:0});
  await navigate('/login');
  await waitFor('return !!document.querySelector(".account-form button[type=submit]")');
  await fill('[name=email]','user-b@example.invalid');
  await fill('[name=password]',TEST_PASSWORD);
  await click('.account-form button[type=submit]');
  await waitFor('return location.pathname==="/dashboard"');
  await navigate('/dashboard/editor#profile');
  const name='[data-edit-field="name"][data-edit-locale="zh"]';
  await waitFor('const input=document.querySelector(arguments[0]);return input?.value===""&&!input.matches(":disabled");',[name]);
  await fill(name,'鲍勃 · Safari 当前草稿');
  await click('.dashboard-header .dashboard-preview-button');
  await waitFor('return document.querySelector("dialog[open] [data-site-section=profile] h1")?.textContent==="鲍勃 · Safari 当前草稿"');
  await waitFor('const site=document.querySelector("dialog[open] [data-full-site]");return site?.clientWidth>660&&site.clientHeight>200&&site.dataset.siteLayout==="desktop";');
  const desktop=await execute('const site=document.querySelector("dialog[open] [data-full-site]");return {width:site.clientWidth,height:site.clientHeight,mode:site.dataset.siteLayout};');
  assert.ok(desktop.width>660&&desktop.height>200&&desktop.mode==='desktop');
  await select('设备','tablet');
  await waitFor('const frame=document.querySelector(".site-preview-viewport-shell");return frame.offsetWidth===768&&frame.offsetHeight===1024;');
  await fill('input[aria-label="宽度"]','520');
  await execute('document.activeElement.blur();');
  await fill('input[aria-label="高度"]','700');
  await execute('document.activeElement.blur();');
  await waitFor('const site=document.querySelector("[data-full-site]");return site.clientWidth<=520&&site.clientHeight===700&&site.dataset.siteLayout==="mobile";');
  await click('button[aria-label="互换宽高"]');
  await waitFor('const site=document.querySelector("[data-full-site]");return site.clientWidth>=684&&site.clientHeight===520&&site.dataset.siteLayout==="desktop";');
  await select('设备','mobile');
  await select('内容语言','en');
  await select('缩放','85');
  await waitFor('const site=document.querySelector("dialog[open] [data-full-site]");return site?.dataset.siteLayout==="mobile"&&site.lang==="en"&&Math.abs(site.getBoundingClientRect().width/site.offsetWidth-.85)<.01;');
  await clickByText('dialog[open] button','网站外观');
  await clickByText('dialog .site-preview-palette','纯白');
  await waitFor('return getComputedStyle(document.querySelector("[data-full-site]")).backgroundColor==="rgb(255, 255, 255)";');
  await clickByText('dialog .site-preview-palette','自定义');
  await fill('input[type="color"][aria-label="背景色选择器"]','#1d2733');
  await fill('input[type="color"][aria-label="强调色选择器"]','#9de8cb');
  await waitFor('const site=document.querySelector("[data-full-site]");return getComputedStyle(site).backgroundColor==="rgb(29, 39, 51)"&&getComputedStyle(site.querySelector(".public-nav-home")).color==="rgb(157, 232, 203)";');
  if(process.env.S48_EVIDENCE){
    const png=await wire(session+'/screenshot','GET');
    writeFileSync(join(process.env.S48_EVIDENCE,'safari-custom.png'),Buffer.from(png,'base64'),{mode:0o600});
  }
  await clickByText('dialog .site-preview-palette','常青');
  await waitFor('return document.querySelector("dialog[open] [data-full-site]")?.dataset.previewPalette==="evergreen"');
  const mobile=await execute('const site=document.querySelector("dialog[open] [data-full-site]");return {width:site.clientWidth,height:site.clientHeight,scroll:site.scrollHeight,rootWidth:document.documentElement.scrollWidth,window:innerWidth};');
  assert.ok(mobile.width<=390&&mobile.scroll>mobile.height&&mobile.rootWidth<=mobile.window+2);
  await click('dialog[open] [data-preview-nav="contact"]');
  await waitFor('return document.querySelector("dialog[open] [data-full-site]")?.scrollTop>=100');
  if(process.env.S48_EVIDENCE){
    const png=await wire(session+'/screenshot','GET');
    writeFileSync(join(process.env.S48_EVIDENCE,'safari-mobile.png'),Buffer.from(png,'base64'),{mode:0o600});
  }
  await select('缩放','fit');
  await waitFor('const site=document.querySelector("[data-full-site]");return site.getBoundingClientRect().width/site.offsetWidth<1;');
  await select('内容语言','zh');
  await select('来源','saved');
  await waitFor('return document.querySelector("dialog[open] [data-site-section=introduction]")?.textContent==="合成乙"');
  assert.equal(await execute('return document.querySelector("dialog[open]").textContent.includes("鲍勃 · Safari 当前草稿")'),false);
  await select('来源','published');
  await waitFor('return [...document.querySelectorAll("dialog[open] [role=status]")].some(node=>node.textContent==="已发布快照读取尚未开放。")');
  assert.equal(await execute('return !!document.querySelector("dialog[open] [data-full-site]")'),false);
  await clickByText('dialog[open] button','关闭预览');
  await waitFor('return !document.querySelector("dialog[open]")&&document.querySelector(arguments[0])?.value==="鲍勃 · Safari 当前草稿"',[name]);
  assert.equal(fixture.textFixture.writes,0);
  console.log('PASS Native Safari',capabilities.browserVersion,JSON.stringify({desktop,mobile,implicitWrites:0}));
} finally {
  try{if(session)await wire(session,'DELETE');}finally{await fixture.mf.dispose();}
}
