import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from '../../scripts/s49/native-services.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {aiFixture} from '../fixtures/ai-assistant.mjs';

const kind=process.argv[2],evidence=resolve(process.argv[3]),stage=process.argv[4]??'baseline';
assert.ok(['chrome','safari'].includes(kind));
assert.ok(['baseline','overview'].includes(stage));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s4-ui-final-browser-'));
const referenceOrigin='https://admin.example-cv.com';
const screens=[];
let driver,driverPort,local,browser;
async function shot(name){
  await browser.exec('return document.fonts.ready.then(()=>true);');
  await browser.screenshot(name);
  screens.push(name);
}
async function navigate(path,selector){
  await browser.native.navigate(path);
  await browser.ready(`const e=document.querySelector(arguments[0]);return e?.getClientRects().length>0&&
    getComputedStyle(e).visibility==='visible'&&document.readyState==='complete';`,selector);
}
async function login(){
  await navigate('/login','input[name=email]');
  for (const [name,value] of [['email','user-a@example.invalid'],['password',TEST_PASSWORD]]){
    await browser.exec(`const element=document.querySelector('input[name='+arguments[0]+']');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,arguments[1]);
      element.dispatchEvent(new Event('input',{bubbles:true}));`,name,value);
  }
  await browser.native.pointerClick('.account-form button[type=submit]');
  await browser.ready('return location.pathname==="/dashboard"&&!!document.querySelector(".dashboard-main h1")?.getClientRects().length;');
}
try {
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safari-driver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime(){
      const fixture=aiFixture({origin:referenceOrigin,production:true,withEditor:true});
      return {ready:fixture.then(f=>f.mf.ready),dispose:async()=>{await (await fixture).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target),headers=new Headers(init.headers);
          if(headers.get('origin')===url.origin)headers.set('origin',referenceOrigin);
          return (await fixture).mf.dispatchFetch(referenceOrigin+url.pathname+url.search,{...init,headers});
        }};
    }});
  browser=await openS49Browser({kind,origin:local.origin,evidence,safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
  await browser.native.viewport({width:1440,height:900});
  await login();
  for(const [name,path,selector] of [
    ['overview','/dashboard','.dashboard-intro h1'],
    ['website','/dashboard/website','.website-status h2'],
    ...(stage==='baseline'?[
      ['education','/dashboard/editor#education','.resume-editor'],
      ['experience','/dashboard/editor#experience','.resume-editor'],
      ['projects','/dashboard/editor#projects','.resume-editor'],
      ['skills','/dashboard/editor#skills','.resume-editor'],
      ['awards','/dashboard/editor#awards','.resume-editor'],
      ['links','/dashboard/editor#links','.resume-editor'],
      ['history','/dashboard/history','.dashboard-main h1'],
      ['ai','/dashboard/ai','.dashboard-main h1'],
      ['publication','/dashboard/editor?preview=publication','.publication-workspace'],
      ['preview','/dashboard/editor?preview=1','dialog[open]'],
    ]:[]),
  ]){
    await navigate(path,selector);
    await shot(name);
  }
  await navigate('/dashboard','.dashboard-intro h1');
  if(stage==='overview'){
    const destinations=await browser.exec(`return [...document.querySelectorAll('.dashboard-tool-shortcuts a')].map(link=>link.getAttribute('href'));`);
    assert.deepEqual(destinations,['/dashboard/files','/dashboard/shares','/dashboard/history','/dashboard/ai',
      '/dashboard/editor?preview=1','/dashboard/editor?preview=publication']);
    await browser.native.pointerClick('.dashboard-tool-shortcuts a[href="/dashboard/editor?preview=1"]');
    await browser.ready('return !!document.querySelector(".site-preview-dialog[open]");');
    await browser.native.escape();
    await navigate('/dashboard/website','.website-management h2');
    assert.equal(await browser.exec('return document.querySelectorAll(".website-address dl>div").length;'),3);
    assert.equal(await browser.exec('return document.querySelectorAll(".website-address a").length;'),0);
    await navigate('/dashboard','.dashboard-intro h1');
  }
  await browser.native.pointerClick('.ui-locale-switch button:nth-of-type(1)');
  await browser.ready('return document.querySelector(".ui-locale-switch button")?.getAttribute("aria-pressed")==="true";');
  await shot('overview-zh');
  await browser.native.viewport({width:390,height:844});
  await browser.ready('return window.innerWidth<500;');
  await shot('overview-390-zh');
  await navigate('/dashboard/website','.website-status h2');
  await shot('website-390-zh');
  if(stage==='overview'){
    assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
    const language=await browser.exec(`const button=document.querySelector('.ui-locale-switch button[aria-pressed=true]');
      const label=button.firstElementChild,{width,height}=button.getBoundingClientRect();
      return {width,height,label:label.getBoundingClientRect().height,background:getComputedStyle(button).backgroundColor};`);
    assert.ok(language.width>=44&&language.height>=44&&language.label<language.height&&language.background==='rgba(0, 0, 0, 0)',JSON.stringify(language));
    await browser.native.pointerClick('.ui-locale-switch button:nth-of-type(2)');
    await browser.ready('return document.querySelector(".website-workspace h1").textContent==="My website";');
    await shot('website-390-en');
  }
  writeFileSync(join(evidence,kind+'-screens.json'),JSON.stringify({kind,version:browser.native.info,stage,screens},null,2)+'\n',{mode:0o600});
  console.log(kind,stage,screens.join(', '));
} finally {
  try{await browser?.close();}
  finally{try{if(local)assert.ok(await local.close());}
  finally{try{if(driver){await stopS49Child(driver);
    for(let i=0;i<20&&!await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(75);
    assert.ok(await localSocketClosed({host:'127.0.0.1',port:driverPort}));
  }}finally{rmSync(root,{recursive:true,force:true});}}}
}
