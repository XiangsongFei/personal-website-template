import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from '../../scripts/s49/native-services.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {aiFixture} from '../fixtures/ai-assistant.mjs';

const kind=process.argv[2],evidence=resolve(process.argv[3]),phase=process.argv[4]??'all';
assert.ok(['chrome','safari','firefox','webkit'].includes(kind));
assert.ok(['all','sample','receipt'].includes(phase));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s412-browser-'));
const productionOrigin='https://admin.example-cv.com';
const checks=[],recorded=[];
let browser,driver,driverPort,local,fixture;
const mark=label=>{checks.push(label);console.log('PASS',label);};
const dialog='dialog.s412-ai-dialog[open]';
const intro='.editor-introduction textarea';
async function start(production){
  return openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(row){if(row.route==='local_failure')console.error('Loopback transport error:',row.error);},recordDispatched(){},
    makeRuntime({bindings}){
      const current=aiFixture({origin:production?productionOrigin:bindings.USERS_APP_ORIGIN,production});
      return {ready:current.then(f=>{fixture=f;return f.mf.ready;}),dispose:async()=>{await (await current).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target), headers=new Headers(init.headers);
          if(production&&headers.get('origin')===url.origin)headers.set('origin',productionOrigin);
          const response=await (await current).mf.dispatchFetch((production?productionOrigin:url.origin)+url.pathname+url.search,{...init,headers});
          if(url.pathname.startsWith('/api/'))recorded.push({path:url.pathname,method:init.method,status:response.status});
          return response;
        }};
    }});
}
async function open(){
  if(kind==='chrome'||kind==='safari'){
    return openS49Browser({kind,origin:local.origin,evidence,clipboard:kind==='chrome',
      safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
  }
  const playwright=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
  const instance=await playwright[kind].launch();
  try{
    const context=await instance.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
    await context.route('**/*',route=>new URL(route.request().url()).origin===local.origin?route.continue():route.abort());
    const page=await context.newPage();
    const exec=(script,...args)=>page.evaluate("(function(){"+script+"})(..."+JSON.stringify(args)+")");
    return {exec,async ready(script,...args){
      for(let i=0;i<75;i++){
        try{if(await exec(script,...args))return;}
        catch(error){if(!/Execution context was destroyed/.test(error.message))throw error;}
        await wait(100);
      }
      throw Error('BROWSER_EXPECTATION_FAILED '+script);
    },native:{info:instance.version(),navigate:path=>page.goto(local.origin+path),
      reload:()=>page.reload(),viewport:size=>page.setViewportSize(size),pointerClick:selector=>page.locator(selector).click(),
      tab:()=>page.keyboard.press('Tab'),escape:()=>page.keyboard.press('Escape')},
      screenshot:name=>page.screenshot({path:join(evidence,kind+'-'+name+'.png')}),close:()=>instance.close()};
  }catch(error){await instance.close();throw error;}
}
async function button(label,scope='body'){
  const find=`
    const e=[...document.querySelector(arguments[1])?.querySelectorAll('button')??[]].find(b=>
      (b.getAttribute('aria-label')||b.textContent.trim())===arguments[0]&&!b.disabled&&b.getClientRects().length);
    if(!e)return false;
    for(const old of document.querySelectorAll('[data-s412-browser]'))delete old.dataset.s412Browser;
    e.dataset.s412Browser='target';
    if(!arguments[2])return true;
    e.scrollIntoView({block:'center'});
    const box=e.getBoundingClientRect(),x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
    return e.contains(document.elementFromPoint(x,y))?[x,y]:false;`;
  try{
    await browser.ready(find,label,scope,kind==='safari');
    if(kind==='safari'){
      const point=await browser.exec(find,label,scope,true);
      assert.ok(point,'Safari target moved before pointer input');
      await browser.native.clickAt(...point);
    }else await browser.native.pointerClick('[data-s412-browser=target]');
  }catch(error){throw Error('Button was not interactable: '+label+' in '+scope,{cause:error});}
}
async function includes(selector,part){
  await browser.ready('return document.querySelector(arguments[0])?.textContent.includes(arguments[1]);',selector,part);
}
async function field(selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`const element=document.querySelector(arguments[0]); if(!element)throw Error('Missing field');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set.call(element,arguments[1]);
    element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}
async function login(id){
  if(await browser.exec('return location.pathname;')!=='/login')await browser.native.navigate('/login');
  await browser.ready('return document.readyState==="complete"&&!!document.querySelector(".account-form button[type=submit]");');
  if(kind==='safari'){
    await field('input[name=email]','user-'+id+'@example.invalid');
    await field('input[name=password]',TEST_PASSWORD);
    await browser.native.pointerClick('.account-form button[type=submit]');
  }else await browser.exec(`void fetch('/api/account/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(response=>{
      window.s412LoginStatus=response.status;
      if(response.ok)location.assign('/dashboard');
    }).catch(()=>{window.s412LoginStatus='network';});`,'user-'+id+'@example.invalid',TEST_PASSWORD);
  try{await browser.ready('return location.pathname==="/dashboard";');}
  catch(error){console.error('Synthetic browser login failed:',await browser.exec('return {path:location.pathname,status:window.s412LoginStatus??null};'),recorded.map(row=>[row.path,row.status]));throw error;}
}
async function locale(value){
  await browser.exec("localStorage.setItem('example-cv-users:locale',arguments[0]);",value);
  await browser.native.navigate('/dashboard/ai');
  await browser.ready("return location.pathname==='/dashboard/ai'&&document.documentElement.lang===arguments[0]&&!!document.querySelector('.s412-ai-task');",value==='en'?'en':'zh-CN');
}
async function closeDialog(){
  await browser.native.escape();
  await browser.ready('return !document.querySelector(arguments[0]);',dialog);
}
async function result(expected){
  await browser.ready('return document.querySelector(".s412-ai-result textarea")?.value.includes(arguments[0]);',expected);
}
async function narrow(){
  await browser.native.viewport({width:390,height:850});
  await browser.ready('return innerWidth===390&&document.documentElement.scrollWidth<=innerWidth+1;');
}
try{
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],
      {cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safari-driver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  let version;
  if(phase!=='receipt'){
    local=await start(true);
    browser=await open();
    version=browser.native.info;
    await browser.native.viewport({width:1200,height:940});
    await browser.native.navigate('/dashboard/ai');
    await browser.ready('return location.pathname==="/login";');
    await login('a');
    const workbenchLink='.dashboard-sidebar a[href="/dashboard/ai"]';
    await browser.ready('return document.readyState==="complete"&&!!document.querySelector(arguments[0]);',workbenchLink);
    if(kind==='safari')await browser.native.navigate('/dashboard/ai');
    else await browser.native.pointerClick(workbenchLink);
    await includes('.s412-ai','示例模式');
    await button('查看建议','.s412-ai');await result('Figma');
    await includes('.s412-ai-comparison','原始输入');
    await browser.screenshot('workspace-zh');
    await narrow();await browser.screenshot('workspace-zh-narrow');
    await browser.native.viewport({width:1150,height:920});
    await button('内容生成','.s412-ai');await button('查看建议','.s412-ai');
    await includes('.s412-ai-result','待补充或确认');
    await button('采用到临时文本','.s412-ai');await includes('.s412-ai-result','未更改任何编辑器字段');
    await button('双向翻译','.s412-ai');await includes('.s412-ai-controls','中文 → English');
    await button('查看建议','.s412-ai');await result('I used Figma');
    const source='.s412-ai-controls label:nth-child(2) select';
    await field(source,'en');await includes('.s412-ai-controls','English → 中文');
    await button('查看建议','.s412-ai');await result('我用 Figma');
    mark('protected workspace, Chinese refine, generate, and both translations');

    await locale('en');await includes('.s412-ai','Sample mode');
    await field(source,'en');await button('Review suggestion','.s412-ai');await result('I used Figma');
    await browser.screenshot('workspace-en');
    await narrow();await browser.screenshot('workspace-en-narrow');
    await field('.s412-ai-controls label:last-child select','quota');
    await button('Review suggestion','.s412-ai');await includes('.s412-ai [role="alert"]','quota');
    mark('English workspace, narrow layout and quota state');
    await browser.native.viewport({width:1440,height:940});
    await browser.native.navigate('/dashboard/editor#introduction');
    await browser.ready('return document.querySelectorAll(arguments[0]).length===2;',intro);
    const initialEnglish=await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro);
    await field(intro+':nth-of-type(1)','Original sample Chinese');
    await browser.exec(`const field=document.querySelectorAll(arguments[0])[1];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Existing synthetic English');
      field.dispatchEvent(new Event('input',{bubbles:true}));`,intro);
    await button('Translate to English','.editor-ai');
    await includes(dialog,'Existing synthetic English');
    await browser.ready('return document.activeElement.matches("[data-dialog-focus]");');
    await button('Review suggestion',dialog);
    await result('I used Figma');
    await includes(dialog+' .s412-ai-comparison','Existing synthetic English');
    await browser.screenshot('editor-compare-en');
    if(kind!=='safari')await closeDialog();
    else await button('Close',dialog);
    await browser.ready('return !document.querySelector(arguments[0])&&document.activeElement.textContent.trim()==="Translate to English";',dialog);
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro),'Existing synthetic English');
    await button('Translate to English','.editor-ai');await button('Review suggestion',dialog);await result('I used Figma');
    await button('Apply to unsaved draft',dialog);await includes(dialog,'Applied to the unsaved draft');
    await button('Close',dialog);
    await browser.ready('return document.querySelectorAll(arguments[0])[1].value.includes("I used Figma");',intro);
    assert.notEqual(await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro),initialEnglish);
    await includes('.editor-pane','Unsaved:');
    const split=await browser.exec("return document.querySelector('.editor-columns').dataset.mode==='split';");
    if(!split)await button('Preview','.editor-view-switch');
    await browser.native.pointerClick('.editor-preview .public-nav-language');
    await includes('.editor-preview','I used Figma');
    if(!split)await button('Edit','.editor-view-switch');
    await button('Translate to English','.editor-ai');
    // Test-only event models a field edit arriving while a previously opened
    // suggestion still holds its original field snapshot.
    await browser.exec(`const field=document.querySelectorAll(arguments[0])[1];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Later synthetic draft');
      field.dispatchEvent(new Event('input',{bubbles:true}));`,intro);
    await button('Review suggestion',dialog);await result('I used Figma');
    await button('Apply to unsaved draft',dialog);await includes(dialog+' [role="alert"]','changed');
    await button('Close',dialog);
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro),'Later synthetic draft');
    mark('editor comparison, focus, cancellation, unsaved adoption, live preview and stale field protection');
    assert.equal(recorded.filter(row=>/\/api\/(ai|sites\/.*save)/.test(row.path)).length,0);
    mark('sample mode made no model or draft save requests');

  }
  if(phase==='receipt'||phase==='all'&&(kind==='chrome'||kind==='safari')){
    if(browser){
      await browser.close();browser=undefined;assert.ok(await local.close());local=undefined;
    }
    local=await start(false);browser=await open();
    version??=browser.native.info;
    await browser.native.viewport({width:1200,height:940});
    await login('a');await locale('en');
    await field('.s412-ai-controls label:nth-child(2) select','en');
    await field('.s412-ai-task > label textarea','I used Figma to put together community navigation designs.');
    await browser.native.pointerClick('.s412-ai-check input');
    fixture.controls.unknown=true;
    await button('Review suggestion','.s412-ai');
    await includes('.s412-ai [role="alert"]','unknown');
    await browser.native.reload();
    await button('Check original request','.s412-ai');
    await includes('.s412-ai [role="alert"]','cannot be recovered');
    assert.equal(fixture.events.filter(event=>event.action==='reserve').length,1);
    assert.equal(fixture.events.filter(event=>event.action==='receipt').length,1);
    await browser.native.navigate('/account');
    await button('Sign out','.account-security');
    await browser.ready('return location.pathname==="/login";');
    await login('b');await locale('en');
    assert.equal(await browser.exec("return Object.keys(sessionStorage).filter(k=>k.startsWith('ecv:ai-pending:')).length;"),0);
    assert.equal(await browser.exec('return document.querySelector(".s412-ai-task > label textarea").value;'),'');
    mark('mock HTTP receipt recovery without a new key, logout and other-account cleanup');
  }
  writeFileSync(join(evidence,kind+(phase==='all'?'':'-'+phase)+'.json'),JSON.stringify({kind,version,phase,synthetic:true,checks,requests:recorded},null,2)+'\n',{mode:0o600});
}finally{
  try{await browser?.close();}
  finally{try{if(local)assert.ok(await local.close());}
    finally{try{if(driver){
      await stopS49Child(driver);
      assert.ok(await localSocketClosed({host:'127.0.0.1',port:driverPort}));
    }}finally{rmSync(root,{recursive:true,force:true});}}}
}
