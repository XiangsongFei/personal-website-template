import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from '../../scripts/s49/native-services.mjs';
import {aiFixture} from '../fixtures/ai-assistant.mjs';
import {inlineExample} from '../../lib/ai/mock.ts';
import fieldInventory from './j3-editor-fields.json' with {type:'json'};
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';

const [kind,evidencePath,artifact,profile='closed',expectation='working']=process.argv.slice(2);
assert.ok(['chrome','safari'].includes(kind));
assert.ok(['closed','mock'].includes(profile));
assert.ok(['working','regression','coverage'].includes(expectation));
const evidence=resolve(evidencePath);
mkdirSync(evidence,{recursive:true,mode:0o700});
if(artifact)process.chdir(resolve(artifact));
const root=mkdtempSync(join(tmpdir(),'j3-editor-ui-'));
const referenceOrigin='https://admin.example-cv.com';
let driver,browser,local,origin,authority;
const routes=[];
const checks=[];
try{
  let driverPort;
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safari-driver.log')});
    for(let n=0;n<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});n++)await wait(100);
  }
  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},recordHttp(){},recordDispatched(){},
    makeRuntime({bindings}){
      origin=profile==='closed'?referenceOrigin:bindings.USERS_APP_ORIGIN;
      const fixture=aiFixture({origin,production:profile==='closed',withEditor:profile==='mock'});
      return {ready:fixture.then(f=>{authority=f;return f.mf.ready;}),dispose:async()=>{await (await fixture).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target),headers=new Headers(init.headers);
          if(headers.get('origin')===url.origin)headers.set('origin',origin);
          const res=await (await fixture).mf.dispatchFetch(origin+url.pathname+url.search,{...init,headers});
          if(url.pathname.startsWith('/api/'))routes.push({method:init.method,path:url.pathname,status:res.status});
          return res;
        }};
    }});
  browser=await openS49Browser({kind,origin:local.origin,evidence,clipboard:kind==='chrome',safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
  await browser.native.viewport({width:1440,height:900});
  await browser.native.navigate('/login');
  await browser.ready('return !!document.querySelector("input[name=email]");');
  // Fixtures supply a real browser session without exercising the login form.
  await browser.exec(`void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:'user-a@example.invalid',password:arguments[0]})})
    .then(async response=>{if(response.ok)location.assign('/dashboard');else document.body.dataset.login=String(response.status);});`,TEST_PASSWORD);
  await browser.ready('return location.pathname==="/dashboard" || !!document.body.dataset.login;');
  assert.equal(await browser.exec('return location.pathname;'),'/dashboard');

  async function click(selector){
    await browser.ready(`const e=document.querySelector(arguments[0]);
      if(!e?.getClientRects().length || e.matches(':disabled'))return false;
      e.scrollIntoView({block:'center',inline:'nearest'});
      const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
      return e.contains(document.elementFromPoint(x,y));`,selector);
    const point=await browser.exec(`const r=document.querySelector(arguments[0]).getBoundingClientRect();
      return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)];`,selector);
    await browser.native.clickAt(...point);
  }
  async function clickText(container,text){
    await browser.ready(`const button=[...document.querySelectorAll(arguments[0]+' button')].find(el=>
      el.textContent.trim()===arguments[1]&&el.getClientRects().length&&!el.disabled);
      if(!button)return false;
      document.querySelector('[data-j3-click]')?.removeAttribute('data-j3-click');
      button.dataset.j3Click='';
      return true;`,container,text);
    await click('[data-j3-click]');
  }
  async function startSection(section){
    await browser.native.navigate('/dashboard/editor#'+section);
    await browser.ready('return location.hash==="#"+arguments[0]&&!!document.querySelector(".editor-pane .editor-save");',section);
  }
  const fields=[
    ['profile','name'],['introduction','introduction'],['education','title'],['experience','organization'],
    ['projects','title'],['skills','items'],['awards','name'],['contact','availability'],
    ['links','shared:github'],['site-text','portfolioLabel'],
  ];
  async function exerciseRenderedFields(section,inventoryKey=section){
    const renderedControls=`[...document.querySelectorAll('.editor-pane :is(input,textarea)[data-edit-field]')]
      .filter(e=>e.getClientRects().length&&!e.matches(':disabled')&&!e.readOnly&&e.type!=='file')`;
    const controls=await browser.exec(`return ${renderedControls}
      .map((e,index)=>({field:e.dataset.editField,locale:e.dataset.editLocale,index}));`);
    const inventory=controls.map(({field,locale})=>locale+':'+(field.startsWith('method:')?'method':field)).sort();
    assert.deepEqual(inventory,fieldInventory[inventoryKey],inventoryKey);
    for(const checklist of controls){
      const fieldLabel=inventoryKey+'/'+checklist.field+'/'+checklist.locale;
      // The representative flow tests pointer focus separately. Select the
      // exact mounted control here and require a native input event for it.
      await browser.ready(`const target=(${renderedControls})[arguments[0]];
        if(target?.dataset.editField!==arguments[1]||target?.dataset.editLocale!==arguments[2])return false;
        target.focus({preventScroll:true});
        if(document.activeElement!==target)return false;
        window.j3CoverageTarget=target;
        window.j3CoverageInput=null;
        target.addEventListener('input',event=>{window.j3CoverageInput=event.isTrusted;},{once:true});
        return true;`,checklist.index,checklist.field,checklist.locale);
      await browser.native.pressKey('Meta+a');
      await browser.native.typeKeys('Q');
      const value=await browser.exec(`const target=window.j3CoverageTarget;
        return [target?.value,document.activeElement===target,target?.isConnected,window.j3CoverageInput];`);
      assert.deepEqual(value,['Q',true,true,true],fieldLabel);
    }
    return controls.map(({field,locale})=>({field,locale}));
  }
  for(const [section,field] of fields){
    const checkpoint={section,field};
    checks.push(checkpoint);
    await startSection(section);
    const selector=language=>'.editor-pane :is(input,textarea)[data-edit-field="'+field+'"]'+(field.startsWith('shared:')?'':'[data-edit-locale="'+language+'"]');
    if(!await browser.exec('return !!document.querySelector(arguments[0]);',selector('en'))){
      if(await browser.exec('return !!document.querySelector(".editor-records>.record-add");'))await click('.editor-records>.record-add');
      else if(await browser.exec('return !!document.querySelector(".record-list .record-title");'))await click('.record-list .record-title');
    }
    await browser.ready('return !!document.querySelector(arguments[0]);',selector('en'));
    const active=selector('en');
    if(expectation==='coverage'){
      if(section==='contact')for(const panel of ['focus','status'])
        await click('section[aria-labelledby=editor-contact-'+panel+'] .record-add');
      if(section==='projects'){
        await click('.project-methods .record-add');
        await browser.ready('return document.activeElement?.dataset?.editField?.startsWith("method:zh:")===true;');
      }
      if(section==='education'){
        await click('.editor-pane .editor-record-choice button');
        await click('.editor-pane [data-record-option=summerSchool]');
        checkpoint.summerSchool=await exerciseRenderedFields(section,'education:summerSchool');
        await click('.editor-pane .editor-record-choice button');
        await click('.editor-pane [data-record-option=custom]');
      }
      checkpoint.coverage=await exerciseRenderedFields(section);
      continue;
    }
    await browser.ready('const e=document.querySelector(arguments[0]);return e?.getClientRects().length>0&&!e.matches(":disabled");',active);
    await browser.exec(`const selector=arguments[0];
      window.j3Original=document.querySelector(selector);
      window.j3Events=[];
      if(!window.j3Recorder){
        window.j3Recorder=true;
        for(const event of ['focusin','focusout','keydown','beforeinput','input','compositionstart','compositionupdate','compositionend','paste']){
          document.addEventListener(event,e=>{
            if(!e.target?.dataset?.editField)return;
            window.j3Events.push({type:e.type,trusted:e.isTrusted,key:e.key,inputType:e.inputType,isComposing:!!e.isComposing,
              field:e.target.dataset.editField,locale:e.target.dataset.editLocale,value:e.target.value});
          },true);
        }
      }`,active);
    const inspect=()=>browser.exec(`const e=document.querySelector(arguments[0]);
      return {value:e?.value,focused:e===document.activeElement,same:e===window.j3Original,
        disabled:e?.matches(':disabled'),readOnly:e?.readOnly,kind:e?.tagName,
        selection:[e?.selectionStart,e?.selectionEnd],
        dirty:document.querySelector('.editor-change-summary [data-dirty]')?.getAttribute('data-dirty'),
        controls:document.querySelector('.editor-save')?.disabled};`,active);
    await click(active);
    const clicked=await inspect();
    await browser.native.pressKey('Meta+a');
    await browser.native.typeKeys('Probe');
    const typed=await inspect();
    const preview=await browser.exec('return document.querySelector(".editor-preview")?.textContent.includes("Probe");');
    await browser.native.pressKey('ArrowLeft');
    await browser.native.pressKey('Backspace');
    const edited=await inspect();
    const events=await browser.exec('return window.j3Events;');
    Object.assign(checkpoint,{clicked,typed,edited,preview,events});
    assert.equal(clicked.focused,true,section);
    assert.equal(clicked.disabled,false,section);
    assert.equal(clicked.readOnly,false,section);
    assert.equal(typed.same,true,section);
    assert.ok(events.some(row=>row.type==='input'&&row.trusted),section);
    if(expectation==='regression'){
      assert.equal(typed.value,'',section);
      continue;
    }
    assert.equal(typed.value,'Probe',section);
    assert.equal(edited.value,'Proe',section);
    assert.equal(typed.dirty,'true',section);
    if(profile==='closed')assert.equal(typed.controls,true,section);
    if(section!=='links')assert.equal(preview,true,section);
    if(!field.startsWith('shared:')){
      await click(selector('zh'));
      await browser.native.pressKey('Meta+a');
      await browser.native.typeKeys('ZH');
      const values=await browser.exec('return [document.querySelector(arguments[0]).value,document.querySelector(arguments[1]).value];',selector('zh'),active);
      assert.deepEqual(values,['ZH','Proe'],section);
      checkpoint.locales=values;
    }
    await browser.screenshot(section);
    const undo=await browser.exec('const e=document.querySelector(".editor-pane > .editor-actions .editor-action-buttons button");return !!e&&!e.disabled;');
    if(undo){
      await click('.editor-pane > .editor-actions .editor-action-buttons button');
      await browser.ready('return !document.querySelector(".editor-change-summary [data-dirty=true]");');
      checkpoint.undo=true;
    }
  }
  if(expectation==='working'&&profile==='closed'){
    await startSection('introduction');
    const select=language=>'.editor-introduction [data-edit-locale='+language+']';
    const en=select('en'),zh=select('zh');
    const val=selector=>browser.exec('return document.querySelector(arguments[0]).value;',selector);
    await click(en);await browser.native.typeKeys('First');await browser.native.pressKey('Enter');await browser.native.typeKeys('Second');
    assert.equal(await val(en),'First\nSecond');
    await browser.native.pressKey('Meta+a');
    assert.deepEqual(await browser.exec('const e=document.activeElement;return [e.selectionStart,e.selectionEnd];'),[0,12]);
    await browser.native.typeKeys('Replacement');
    assert.equal(await val(en),'Replacement');
    if(kind==='chrome'){
      const pasted=await browser.exec("return navigator.clipboard.writeText('Pasted fixture').then(()=>true,()=>false);");
      assert.equal(pasted,true);
      await browser.exec("window.j3Paste=false;document.addEventListener('paste',e=>{window.j3Paste=e.isTrusted;},{once:true});");
      await browser.native.pressKey('Meta+a');await browser.native.pressKey('Meta+v');
      assert.equal(await val(en),'Pasted fixture');
      assert.equal(await browser.exec('return window.j3Paste;'),true);
    }
    checks.push({section:'keyboard',multiline:true,selectReplace:true,paste:kind==='chrome'?'browser-clipboard':'NOT_RUN'});
    await browser.exec(`window.j3Composition=[];
      for(const type of ['compositionstart','compositionupdate','compositionend'])
        document.addEventListener(type,e=>window.j3Composition.push({type,data:e.data,trusted:e.isTrusted}));`);
    await click(zh);
    if(browser.native.composeText){
      await browser.native.composeText('zhong','中文');
      assert.equal(await val(zh),'中文');
      const events=await browser.exec('return window.j3Composition;');
      assert.ok(events.some(row=>row.type==='compositionstart'&&row.trusted));
      checks.push({section:'composition',kind:'Chrome DevTools IME emulation',events,
        committedValue:await val(zh),physicalInputMethod:'NOT_RUN'});
    }
    await click('.editor-pane > .editor-actions .editor-action-buttons button');
    await browser.native.navigate('/dashboard/ai');
    await browser.ready('return !!document.querySelector(".s412-ai-settings .media-menu-trigger");');
    if(!await browser.exec('return document.querySelector(".ui-locale-switch button:nth-of-type(2)")?.getAttribute("aria-pressed")==="true";'))
      await click('.ui-locale-switch button:nth-of-type(2)');
    await browser.ready('return document.querySelector(".ui-locale-switch button:nth-of-type(2)")?.getAttribute("aria-pressed")==="true";');
    await click('.s412-ai-settings .media-menu-trigger');
    await click('[role=switch]');
    await clickText('.translation-confirm','Enable');
    await browser.ready('return document.querySelector(".translation-settings [role=switch]")?.getAttribute("aria-checked")==="true";');
    await startSection('introduction');
    const sample=inlineExample('introduction','en');
    await click(en);await browser.native.typeKeys(sample);
    await browser.ready('return !!document.querySelector(".inline-translation-chip");');
    assert.equal(await val(zh),'');
    await browser.native.typeKeys(' x');
    assert.equal(await val(en),sample+' x');
    assert.equal(await val(zh),'');
    assert.equal(await browser.exec('return document.querySelectorAll(".inline-translation-chip").length;'),0);
    assert.equal(authority.events.length,0);
    checks.push({section:'translation',offAndEnabled:true,afterSuggestionStillEditable:true,externalCalls:0});
    await browser.screenshot('translation-edited');
  }
}catch(error){
  checks.push({error:String(error),stack:error.stack?.split('\n').slice(0,5)});
  process.exitCode=1;
}finally{
  if(browser)await browser.close();
  if(driver)await stopS49Child(driver);
  const closed=local?await local.close():true;
  if(closed)rmSync(root,{recursive:true});
  else process.exitCode=1;
  writeFileSync(join(evidence,kind+'.json'),JSON.stringify({kind,browser:browser?.native.info,profile,expectation,checks,routes,
    mockAIEvents:authority?.events.length??0,closed},null,2)+'\n',{mode:0o600,flag:'wx'});
}
