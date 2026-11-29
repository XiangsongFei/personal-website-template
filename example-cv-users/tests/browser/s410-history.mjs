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
  await activate(editorLink);
  await ready('return !!document.querySelector(arguments[0])',draftField);
  await input(draftField,draftText);
  await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
  await activate('.dashboard-sidebar .dashboard-nav-item[href="/dashboard/history"]');
  await ready('return location.pathname==="/dashboard/history"&&document.querySelectorAll(".history-row").length===6');
  assert.equal(await exec('return document.querySelector(".history-note").textContent.includes("示例数据")'),true);
  await screenshot('activity-zh');
  await activate('.history-pagination button:last-child');
  await ready('return document.querySelectorAll(".history-row").length===5');
  await activate('.history-pagination button:first-child');
  await input('.history-filters input[type=search]','技能');
  await activate('.history-filters button');
  await ready('return document.querySelectorAll(".history-row").length===1&&document.querySelector(".history-row").textContent.includes("技能")');
  await activate('.history-row');
  await ready('return !!document.querySelector(".history-dialog[open]")');
  assert.equal(await exec('return document.activeElement===document.querySelector(".history-dialog header button")'),true);
  await native.escape();
  await ready('return document.activeElement===document.querySelector(".history-row")');
  await activate('.history-tabs button:nth-child(2)');
  await ready('return document.querySelectorAll(".history-row").length===2');
  await activate('.history-list > li:last-child > .history-row');
  await ready('return !!document.querySelector(".history-dialog[open]")');
  await input('.history-dialog select','current');
  await ready('return !!document.querySelector(".history-difference")');
  await screenshot('compare-zh');
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await activate('.history-version-actions button');
  const longName='求职版本测试 '.repeat(12).slice(0,74).trim();
  await input('.history-create input',longName);
  await input('.history-create textarea','合成演示备注');
  await activate('.history-create button');
  await ready('return document.querySelector(".history-row").textContent.includes(arguments[0])',longName);
  await native.viewport({width:390,height:844});
  assert.ok(await noOverflow());
  const english=await exec(`const button=[...document.querySelectorAll('.dashboard-header button')].find(item=>item.textContent.trim()==='English');
    if(!button)return false;button.click();return true;`);
  assert.equal(english,true);
  await ready('return document.querySelector(".history-workspace h1").textContent==="History"');
  await screenshot('version-en-narrow');
  await activate('.history-list > li:first-child > .history-row');
  await ready('return !!document.querySelector(".history-dialog[open]")');
  await activate('.history-dialog .history-version-actions button');
  await ready('return !!document.querySelector(".history-confirm")');
  await screenshot('restore-en-narrow');
  await activate('.history-confirm button:first-of-type');
  await ready('return !document.querySelector(".history-confirm")');
  await activate('.history-dialog .history-version-actions button');
  await ready('return document.querySelector(".history-confirm")?.textContent.includes("unsaved edits")');
  await activate('.history-confirm button:last-of-type');
  await ready('return document.querySelector(".history-dialog [role=status]")?.textContent.includes("Sample confirmed")');
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await native.viewport({width:1440,height:940});
  await activate(editorLink);
  await ready('return document.querySelector(arguments[0])?.value===arguments[1]',draftField,draftText);
  await activate('.dashboard-sidebar .dashboard-nav-item[href="/dashboard/history"]');
  await ready('return document.querySelector(".history-tabs button[aria-selected=true]")?.textContent==="Activity log"');
  await native.reload();
  await ready('return document.querySelector(".history-tabs button[aria-selected=true]")?.textContent==="Activity log"');
  await activate('.history-tabs button:nth-child(2)');
  await ready('return document.querySelectorAll(".history-row").length===2');
  await native.viewport({width:1440,height:940});
  await activate(editorLink);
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
    zoomViewport:[390,844],historyNetworkRequests:0,realWrites:0,requests:requests.length,passed:true},null,2)+'\n',{mode:0o600});
}catch(error){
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
        escape:()=>page.keyboard.press('Escape')},close:()=>browser.close()};
  }catch(error){await browser.close();throw error;}
}
