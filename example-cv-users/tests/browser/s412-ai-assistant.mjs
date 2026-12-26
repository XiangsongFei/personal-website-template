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
import {translationFields} from '../../lib/ai/translation-fields.ts';
import {inlineExample} from '../../lib/ai/mock.ts';

const kind=process.argv[2],evidence=resolve(process.argv[3]),phase=process.argv[4]??'all';
assert.ok(['chrome','safari','firefox','webkit'].includes(kind));
assert.ok(['all','sample','receipt','inline-sample','inline-name','inline-mock','inline-identity','full-scope'].includes(phase));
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
      const current=aiFixture({origin:production?productionOrigin:bindings.USERS_APP_ORIGIN,production,withEditor:phase==='inline-mock'||phase==='inline-identity'});
      return {ready:current.then(f=>{fixture=f;return f.mf.ready;}),dispose:async()=>{await (await current).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target), headers=new Headers(init.headers);
          if(production&&headers.get('origin')===url.origin)headers.set('origin',productionOrigin);
          const response=await (await current).mf.dispatchFetch((production?productionOrigin:url.origin)+url.pathname+url.search,{...init,headers});
          if(url.pathname.startsWith('/api/')||init.method==='HEAD')recorded.push({path:url.pathname,method:init.method,status:response.status});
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
async function logout(){
  await browser.native.navigate('/account');
  const signOut='.account-security .account-settings-row:last-child button';
  await browser.ready('return location.pathname==="/account"&&["Sign out","退出登录"].includes(document.querySelector(arguments[0])?.textContent.trim());',signOut);
  await browser.native.pointerClick(signOut);
  await browser.ready('return location.pathname==="/login";');
}
async function uiLanguage(value){
  const language=value==='en'?'en':'zh-CN';
  const control='.ui-locale-switch button:'+(value==='en'?'last-child':'first-child');
  const selected='return document.documentElement.lang===arguments[0]&&document.querySelector(arguments[1])?.getAttribute("aria-pressed")==="true";';
  await browser.ready('return !!document.querySelector(arguments[0])&&!!document.querySelector(".dashboard[data-settings-ready]");',control);
  if(await browser.exec(selected,language,control))return;
  for(let retry=0;retry<(kind==='safari'?3:1);retry++){
    await browser.native.pointerClick(control);
    for(let check=0;check<8;check++){
      if(await browser.exec(selected,language,control))return;
      await wait(50);
    }
  }
  await browser.ready(selected,language,control);
}
async function locale(value){
  if(await browser.exec('return location.pathname;')!=='/dashboard/ai')await browser.native.navigate('/dashboard/ai');
  await browser.ready("return location.pathname==='/dashboard/ai'&&!!document.querySelector('.s412-ai-task');");
  await uiLanguage(value);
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
const introZh='.editor-introduction textarea[data-edit-locale="zh"]';
const introEn='.editor-introduction textarea[data-edit-locale="en"]';
const projectZh='.editor-matrix-row[data-field=title] textarea[data-edit-locale="zh"]';
const projectEn='.editor-matrix-row[data-field=title] textarea[data-edit-locale="en"]';
const translationNotice='.inline-translation-notice';
const chinese='我用 Figma 整理社区导航设计方案。';
const english='I used Figma to put together community navigation designs.';
const aiRequests=()=>recorded.filter(row=>row.path==='/api/ai/suggest');
const writes=()=>recorded.filter(row=>row.method==='POST'&&(/\/api\/sites\//.test(row.path)||/publication/.test(row.path)));
async function ghost(selector,expected){
  await browser.ready(`const control=document.querySelector(arguments[0]);
    return control?.hasAttribute('data-translation-ghost')&&control.placeholder===arguments[1]&&control.value==='';`,selector,expected);
}
async function noGhost(){
  assert.equal(await browser.exec("return document.querySelectorAll('[data-translation-ghost]').length;"),0);
}
async function getField(selector){
  return browser.exec('return document.querySelector(arguments[0])?.value;',selector);
}
async function focus(selector){
  await browser.exec('document.querySelector(arguments[0]).focus();',selector);
  await browser.ready('return document.activeElement.matches(arguments[0]);',selector);
}
async function configureTranslation(zh,enabled=true){
  const returnTo=await browser.exec('return location.pathname+location.hash;');
  await settings(enabled);
  if(returnTo!=='/dashboard/ai'){
    await browser.native.navigate(returnTo);
    await uiLanguage(zh?'zh':'en');
  }
}
async function openProject(){
  await editorSection('projects');
  await uiLanguage('en');
  await browser.ready('return !!document.querySelector(".record-title");');
  if(await getField(projectZh)==null)await clickVisible('.record-title');
  await browser.ready('return !!document.querySelector(arguments[0]);',projectZh);
}
async function keyboardEvent(selector,key,shiftKey=false,isComposing=false){
  return browser.exec(`const [selector,key,shiftKey,isComposing]=arguments;
    return document.querySelector(selector).dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,shiftKey,isComposing}));`,
  selector,key,shiftKey,isComposing);
}
async function composition(selector,eventName,data=''){
  await browser.exec(`document.querySelector(arguments[0]).dispatchEvent(new CompositionEvent(arguments[1],{bubbles:true,data:arguments[2]}));`,
    selector,eventName,data);
}
async function editorSection(section){
  await browser.native.navigate('/dashboard/editor#'+section);
  const selector=section==='introduction'?introZh:projectZh;
  if(section==='introduction')await browser.ready('return !!document.querySelector(arguments[0]);',selector);
}
async function inlineSample(){
  await editorSection('introduction');
  assert.equal(await browser.exec('return !!document.querySelector(".translation-settings");'),false);
  const initialPlaceholder=await browser.exec('return document.querySelector(arguments[0]).placeholder;',introEn);
  await field(introZh,chinese);await wait(1600);await noGhost();
  await field(introZh,'');await configureTranslation(true);
  await noGhost();
  await field(introZh,'我用 Figma');await wait(200);await field(introZh,chinese);
  await wait(550);await noGhost();
  await ghost(introEn,english);
  await browser.screenshot('inline-zh-en-ghost');
  assert.equal(await getField(introEn),'');
  assert.equal(await browser.exec('return document.querySelector(".editor-preview").textContent.includes(arguments[0]);',english),false);
  assert.equal(await keyboardEvent(introZh,'Tab',true),true);
  assert.equal(await keyboardEvent(introZh,'Tab',false,true),true);
  await focus(introZh);await browser.native.tab();
  await browser.ready('return document.querySelector(arguments[0]).value===arguments[1];',introEn,english);
  if(kind!=='safari')await browser.ready('return document.activeElement.matches(arguments[0])||document.activeElement.matches(".editor-introduction button");',introEn);
  await wait(1600);await noGhost();
  assert.equal(writes().length,0);
  mark('disabled by default, debounce, ghost excluded from value/preview/writes, native Tab adopts without translating back');

  await field(introZh,'');await field(introEn,'I used Figma');await field(introEn,english);
  await ghost(introZh,chinese);
  await focus(introEn);await browser.native.escape();
  await noGhost();
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).placeholder;',introEn),initialPlaceholder);
  await wait(1600);await noGhost();
  await field(introEn,'temporary change');await field(introEn,english);
  await ghost(introZh,chinese);
  await narrow();await browser.screenshot('inline-en-zh-narrow');
  await clickVisible('.editor-introduction .inline-translation-chip');
  if(await browser.exec('return !!document.querySelector(arguments[0]);',dialog))await clickVisible(dialog+' .media-button-primary');
  await browser.ready('return document.querySelector(arguments[0]).value===arguments[1];',introZh,chinese);
  mark('reverse ghost, Escape, restored guide, and click adoption at 390px');

  await browser.native.viewport({width:1440,height:940});
  await uiLanguage('zh');
  await field(introEn,'Existing English baseline');
  await field(introZh,'中间输入');await field(introZh,chinese);
  await includes('.inline-translation-chip','译文');
  assert.equal(await getField(introEn),'Existing English baseline');
  await focus(introZh);await browser.native.tab();
  await includes(dialog,'Existing English baseline');await includes(dialog,english);
  await browser.screenshot('inline-existing-confirmation-zh');
  await button('取消',dialog);
  assert.equal(await getField(introEn),'Existing English baseline');
  await field(introZh,'再编辑');await field(introZh,chinese);
  await includes('.inline-translation-chip','译文');
  await field(introEn,'Changed after suggestion');
  assert.equal(await browser.exec('return !!document.querySelector(".inline-translation-chip");'),false);
  await field(introZh,'再检查');await field(introZh,chinese);
  await includes('.inline-translation-chip','译文');
  await button('查看译文建议 · 合成示例','.editor-introduction');
  await button('确认替换',dialog);
  assert.equal(await getField(introEn),english);
  mark('existing value remains intact until explicit confirmation; prior target edits invalidate the suggestion');

  await field(introEn,'');await field(introZh,'');
  await composition(introZh,'compositionstart');
  await field(introZh,chinese);await wait(1700);await noGhost();
  await composition(introZh,'compositionend',chinese);
  await ghost(introEn,english);
  await field(introZh,'不同中文内容');
  await noGhost();
  await field(introZh,'');await configureTranslation(true,false);
  await field(introZh,chinese);await wait(1700);await noGhost();
  assert.equal(writes().length,0);
  assert.equal(aiRequests().length,0);
  mark('IME waits for composition end, source edit and switch-off discard suggestions, zero network/save/publication requests');

  await editorSection('introduction');await field(introZh,'');await configureTranslation(false);
  await field(introZh,chinese);await ghost(introEn,english);
  await narrow();await browser.screenshot('inline-en-ui-narrow');
  await browser.native.viewport({width:1440,height:940});
  await browser.native.navigate('/dashboard/editor#projects');
  await uiLanguage('en');
  await button('＋ Add project','.editor-pane');
  await field(projectZh,'社区地图');await ghost(projectEn,'Community Map');
  await button('Apply translation · Synthetic example','.editor-matrix-row[data-field=title]');
  await browser.ready('return document.querySelector(arguments[0])?.value==="Community Map";',projectEn);
  assert.equal(writes().length,0);
  mark('English UI, project title sample and no implicit writes');
}

async function inlineName(){
  await configureTranslation(false);
  await browser.native.navigate('/dashboard/editor#profile');
  await uiLanguage('en');
  const source='.editor-pane [data-edit-field="name"][data-edit-locale="zh"]';
  const target='.editor-pane [data-edit-field="name"][data-edit-locale="en"]';
  await field(target,'');
  const name=inlineExample('profile','zh','name');
  await field(source,name);
  await ghost(target,'Northfield Community Lab');
  await focus(source);await browser.native.tab();
  await includes(dialog,'Synthetic name, unverified.');
  assert.equal(await getField(target),'');
  await button('Cancel',dialog);
  await field(source,'临时名称');await field(source,name);
  await ghost(target,'Northfield Community Lab');
  await button('Review translation · Synthetic example','.editor-pane');
  await includes(dialog,'Synthetic name, unverified.');
  assert.equal(await getField(target),'');
  await browser.screenshot('inline-name-verification');
  await button('Apply translation',dialog);
  await browser.ready('return document.querySelector(arguments[0])?.value==="Northfield Community Lab";',target);
  assert.equal(writes().length,0);
  assert.equal(aiRequests().length,0);
  mark('name verification is required before first or cached example adoption, with no AI or save requests');
}

async function compactEditorActions(){
  await browser.native.navigate('/dashboard/editor#profile');
  await uiLanguage('en');
  const fieldSelector='.editor-pane [data-edit-field="name"][data-edit-locale="zh"]';
  const shortcut='.editor-pane [data-field="name"] .editor-ai-menu summary';
  const opacity='return getComputedStyle(document.querySelector(arguments[0])).opacity;';
  const bounds='const {x,y,width,height}=document.querySelector(arguments[0]).getBoundingClientRect();return {x,y,width,height};';
  await browser.ready(`const control=document.querySelector(arguments[0]);
    return control?.getClientRects().length&&getComputedStyle(control).visibility==='visible'&&
      !document.querySelector('dialog[open]');`,shortcut);
  await browser.exec('window.scrollTo(0,0);');
  await browser.native.hover('.dashboard-header');
  await browser.exec('document.activeElement.blur();');
  const original=await browser.exec(bounds,fieldSelector);
  assert.equal(await browser.exec(opacity,shortcut),'0');
  await browser.screenshot('editor-ordinary');
  await browser.native.hover(fieldSelector);
  assert.equal(await browser.exec(opacity,shortcut),'0');
  assert.deepEqual(await browser.exec(bounds,fieldSelector),original);
  await browser.native.hover('.dashboard-header');
  await focus(fieldSelector);
  assert.equal(await browser.exec(opacity,shortcut),'1');
  assert.deepEqual(await browser.exec(bounds,fieldSelector),original);
  await browser.screenshot('editor-focused');
  await clickVisible(shortcut);
  await includes('.editor-pane [data-field="name"] .editor-ai-menu[open]','Translate to English');
  assert.deepEqual(await browser.exec(bounds,fieldSelector),original);
  await focus(shortcut);
  await browser.native.escape();
  await browser.ready('return document.querySelector(arguments[0])===document.activeElement&&!document.querySelector(arguments[0]).parentElement.open;',shortcut);
  await narrow();
  await browser.native.pointerClick(fieldSelector);
  assert.equal(await browser.exec(opacity,shortcut),'1');
  await clickVisible(shortcut);
  await includes('.editor-pane [data-field="name"] .editor-ai-menu[open]','Translate to English');
  await browser.screenshot('editor-shortcut-narrow');
  mark('editor shortcut stays hidden on hover and appears on focus without layout shifts, works at 390px, and restores focus on Escape');
}

const undoButton='.editor-action-buttons button:has(+ .editor-save)';
async function undoIfDirty(){
  if(await browser.exec('return document.querySelector(arguments[0])?.disabled===false;',undoButton))
    await clickVisible(undoButton);
}
async function inlineMock(){
  await settings(true);await openProject();
  assert.equal(await getField(projectZh),'初始项目');
  await wait(1600);assert.equal(aiRequests().length,0);
  await composition(projectZh,'compositionstart');
  await field(projectZh,'社区地图');await wait(1600);
  assert.equal(aiRequests().length,0);
  await composition(projectZh,'compositionend','社区地图');
  await ghost(projectEn,'Community Map');
  assert.equal(aiRequests().length,1);
  assert.equal(fixture.events.filter(row=>row.action==='finish').length,1);
  const beforeSave=fixture.editor.previewSections(fixture.sites.get(fixture.auth.ids.A).id).find(row=>row.section==='projects');
  assert.equal(beforeSave.content.entries[0].translations.en.title,'');
  assert.equal(fixture.editor.writes,0);
  // Source Tab moves focus. Only Tab in the target may adopt a suggestion.
  await focus(projectZh);await browser.native.tab();
  assert.equal(await getField(projectEn),'');
  assert.equal(fixture.editor.writes,0);
  await focus(projectEn);await browser.native.tab();
  await browser.ready('return document.querySelector(arguments[0]).value==="Community Map";',projectEn);
  assert.equal(fixture.editor.writes,0);
  // An explicit user save uses the unchanged S4.7 endpoint after adoption.
  await browser.ready('return document.querySelector("button.editor-save")?.disabled===false;');
  const saveControl='button.editor-save';
  await browser.exec(`window.s412SaveTrace=[];
    for(const type of ['pointerdown','pointerup','click'])
      document.addEventListener(type,event=>{if(event.target.closest('button.editor-save'))window.s412SaveTrace.push({type,disabled:event.target.closest('button').disabled,trusted:event.isTrusted});},true);`);
  await clickVisible(saveControl);
  for(let attempt=0;attempt<40&&fixture.editor.writes!==1;attempt++)await wait(100);
  if(fixture.editor.writes!==1){
    const trace=await browser.exec(`return {events:window.s412SaveTrace,
      buttonText:document.querySelector('button.editor-save')?.textContent,
      status:[...document.querySelectorAll('.editor-pane [role=status]')].map(e=>e.textContent)};`);
    console.error('S412 save observation',trace,writes());
  }
  assert.equal(fixture.editor.writes,1);
  await includes('.editor-pane','Draft saved.');
  assert.equal(fixture.editor.previewSections(beforeSave.siteId).find(row=>row.section==='projects').content.entries[0].translations.en.title,'Community Map');
  mark('Mock uses the real editor RPC and explicit save; no write before Tab or before Save');

  fixture.controls.unknown=true;
  await field(projectEn,'temporary value');await field(projectEn,'Community Map');
  await includes(translationNotice,'Check the request in AI assistant');
  const sent=aiRequests().length;
  await field(projectZh,'temporary change');await field(projectZh,'社区地图');
  await wait(1900);assert.equal(aiRequests().length,sent);
  fixture.controls.unknown=false;
  // Undo only the local edits before leaving the editor. The original
  // request remains available in the same authenticated browser session.
  await undoIfDirty();
  await browser.native.reload();
  await locale('en');
  await button('Check original request','.s412-ai');
  await includes('.s412-ai [role="alert"]','cannot be recovered');
  await openProject();
  assert.equal(aiRequests().length,sent);
  assert.equal(recorded.filter(row=>row.path==='/api/ai/suggest/receipt').length,1);
  mark('UNKNOWN no resubmission, refresh and scoped same-key reconciliation');

  fixture.controls.quota=true;
  await field(projectEn,'temporary value');await field(projectEn,'Community Map');
  await includes(translationNotice,'limit reached');
  const limited=aiRequests().length;
  await field(projectEn,'still editable');await field(projectZh,'社区地图');
  await wait(1800);assert.equal(aiRequests().length,limited);
  fixture.controls.quota=false;fixture.controls.eligible=false;
  await undoIfDirty();
  await settings(false);await settings(true);await openProject();
  await field(projectEn,'translation test');await field(projectEn,'Community Map');
  await includes(translationNotice,'access is unavailable');
  fixture.controls.eligible=true;
  await undoIfDirty();
  mark('quota and qualification stop automatic requests; ordinary fields stay editable');

  await settings(false);await settings(true);await openProject();
  const previewGate=Promise.withResolvers();
  const beforeQueue=fixture.events.filter(row=>row.action==='reserve').length;
  fixture.controls.holdFinish=previewGate.promise;
  try{
    await field(projectEn,'temporary English');await field(projectEn,'Community Map');
    for(let attempt=0;attempt<70&&fixture.events.filter(row=>row.action==='reserve').length===beforeQueue;attempt++)await wait(50);
    assert.equal(fixture.events.filter(row=>row.action==='reserve').length,beforeQueue+1);
    await field(projectZh,'临时标题');await field(projectZh,'社区地图');
    await wait(1650);
    assert.equal(fixture.events.filter(row=>row.action==='reserve').length,beforeQueue+1);
  }finally{
    fixture.controls.holdFinish=null;
    previewGate.resolve();
  }
  await includes('.inline-translation-chip','View');
  assert.equal(fixture.events.filter(row=>row.action==='reserve').length,beforeQueue+2);
  mark('only the newest edit dispatches after the previous in-flight request has settled');

  // Reusing the same source and target is a cache hit, not an in-flight
  // request. Check that contract, then start a fresh translation session.
  const cachedCount=aiRequests().length;
  await field(projectZh,'another title');await field(projectZh,'社区地图');
  await includes('.inline-translation-chip','View');
  assert.equal(aiRequests().length,cachedCount);
  await settings(false);await settings(true);await openProject();
  const finish=Promise.withResolvers();fixture.controls.holdFinish=finish.promise;
  const previousFinishes=fixture.events.filter(row=>row.action==='finish').length;
  await field(projectZh,'another title');await field(projectZh,'社区地图');
  for(let attempt=0;attempt<80;attempt++){
    // Requests are recorded at response completion. Check the private binding
    // entry directly before unmounting the record that requested translation.
    if(fixture.events.filter(row=>row.action==='finish').length>previousFinishes)break;
    await wait(50);
  }
  try{
    assert.ok(fixture.events.filter(row=>row.action==='finish').length>previousFinishes);
    await clickVisible('.record-actions .record-delete');
    await button('Confirm deletion','.record-confirm');
  }finally{
    finish.resolve();
    fixture.controls.holdFinish=null;
  }
  await wait(1000);await noGhost();
  assert.ok((await getField(projectZh))==null);
  await clickVisible(undoButton);
  await browser.ready('return !!document.querySelector(".editor-change-summary [data-dirty=false]");');
  await browser.native.navigate('/dashboard/editor#introduction');
  await noGhost();
  assert.equal(fixture.editor.writes,1);
  mark('delete during request and section changes discard late suggestions; no extra writes');
}

async function inlineIdentity(){
  await settings(true);await openProject();
  fixture.controls.unknown=true;
  await field(projectZh,'社区地图');
  await includes(translationNotice,'Check the request in AI assistant');
  await clickVisible(undoButton);
  await browser.ready('return !!document.querySelector(".editor-change-summary [data-dirty=false]");');
  assert.equal(await browser.exec("return Object.keys(sessionStorage).filter(k=>k.startsWith('ecv:ai-pending:')).length;"),1);
  await logout();
  await login('b');await browser.native.navigate('/dashboard/editor#projects');
  await noGhost();
  await locale('en');
  await browser.ready('return document.querySelector(".translation-settings [role=switch]")?.getAttribute("aria-checked")==="false";');
  assert.equal(await browser.exec("return Object.keys(sessionStorage).filter(k=>k.startsWith('ecv:ai-pending:')).length;"),0);
  assert.equal(fixture.editor.writes,0);
  mark('logout and another synthetic owner clear the old pending key and suggestions');
}

const fullFields=[];
async function settings(enabled){
  await locale('en');
  const selector='.translation-settings [role=switch]';
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  const selected=await browser.exec('return document.querySelector(arguments[0]).getAttribute("aria-checked")==="true";',selector);
  if(selected!==enabled){
    if(!await browser.exec('return !!document.querySelector(".s412-ai-settings .media-action-panel:popover-open");'))await clickVisible('.s412-ai-settings .media-menu-trigger');
    await button('Smart translation','.translation-settings');
    if(enabled)await button('Enable','.translation-confirm');
    await browser.ready('return document.querySelector(arguments[0]).getAttribute("aria-checked")===String(arguments[1]);',selector,enabled);
  }
}
async function selectFullSection(section){
  const hash='#'+section;
  await browser.native.navigate('/dashboard/editor'+hash);
  await browser.ready('return location.hash===arguments[0]&&!!document.querySelector(".resume-editor");',hash);
  await uiLanguage('en');
}
function fieldLocator(section,fieldName,language){
  const [group,name]=section==='contact'&&fieldName.includes('.')?fieldName.split('.'):[null,fieldName];
  const key=section==='introduction'?'introduction':name;
  return `[data-edit-field="${key}"][data-edit-locale="${language}"]`+(group?`[data-edit-item^="${group}:"]`:'');
}
async function fullField(section,name){
  const rule=translationFields[section][name];
  const zh=fieldLocator(section,name,'zh'),en=fieldLocator(section,name,'en');
  const a=inlineExample(section,'zh',rule.format),b=inlineExample(section,'en',rule.format);
  const original=await getField(zh);
  try{
    await field(en,'');await field(zh,'');await field(zh,a);
    await ghost(en,b);
    if(section==='introduction'){
      await browser.screenshot('full-02-ghost');
      await focus(zh);await browser.native.tab();
      await browser.ready('return document.querySelector(arguments[0]).value===arguments[1];',en,b);
      await browser.screenshot('full-03-adopted');
      await field(en,'Existing content');await field(zh,'');await field(zh,a);
      await browser.ready('return !!document.querySelector(".inline-translation-chip");');
      await focus(zh);await browser.native.tab();
      await includes(dialog,'Existing content');
      await browser.screenshot('full-04-replacement');
      await button('Cancel',dialog);
      assert.equal(await getField(en),'Existing content');
      await field(en,'');await field(zh,'');await field(zh,a);await ghost(en,b);
      await narrow();
      await browser.exec('document.querySelector(arguments[0]).scrollIntoView({block:"center"});',en);
      await browser.screenshot('full-05-narrow');
      await browser.native.viewport({width:1440,height:940});
    }
    await field(zh,'');await field(en,'');await field(en,b);
    await ghost(zh,a);
    if(section==='introduction'){
      await focus(en);await browser.native.escape();await noGhost();
    }
    fullFields.push({section,field:name,directions:['zh-en','en-zh']});
  }catch(error){throw Error('Field not verified: '+section+'/'+name,{cause:error});}
  finally{
    if((await getField(en))!=null)await field(en,'');
    if((await getField(zh))!=null)await field(zh,original??'');
  }
}
async function clickVisible(selector){
  if(kind!=='safari')return browser.native.pointerClick(selector);
  const locate=`const e=document.querySelector(arguments[0]);if(!e||!e.getClientRects().length)return false;
    e.scrollIntoView({block:'center',inline:'nearest'});
    const box=e.getBoundingClientRect(),x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
    return e.contains(document.elementFromPoint(x,y))?[x,y]:false;`;
  await browser.ready(locate,selector);
  await browser.native.clickAt(...await browser.exec(locate,selector));
}
async function fullScope(){
  await settings(true);
  const extended=kind==='chrome'||kind==='safari';
  const sections=extended?Object.keys(translationFields):['introduction','profile','site-text'];
  for(const section of sections){
    await selectFullSection(section);
    if(section==='introduction'){
      assert.equal(await browser.exec('return document.querySelectorAll(".translation-settings,.inline-translation-toolbar,.inline-translation-examples").length;'),0);
      await browser.ready('return !!document.querySelector(".editor-introduction .editor-ai-menu summary");');
      await browser.screenshot('full-01-empty');
      await clickVisible(fieldLocator(section,'description','zh'));
      await clickVisible('.editor-introduction .editor-ai-menu summary');
      await includes('.editor-introduction .editor-ai-menu[open]','Translate to English');
      await clickVisible('.editor-introduction .editor-ai-menu summary');
    }
    const addLabels={education:'Add education',experience:'Add experience',projects:'Add project',skills:'Add skill group',awards:'Add award'};
    if(Object.hasOwn(addLabels,section)){
      const label=addLabels[section];
      await button('＋ '+label,'.editor-pane');
      await browser.ready('return !!document.querySelector(".editor-pane .record-title[aria-expanded=true]");');
    }
    if(section==='contact'){
      for(const part of ['focus','status'])await clickVisible('section[aria-labelledby=editor-contact-'+part+'] .record-add');
    }
    const category=async label=>{
      await clickVisible('.editor-pane .editor-record-choice .media-menu-trigger');
      await button(label,'.editor-record-choice .media-action-panel:popover-open');
    };
    if(section==='education')await category('Summer School');
    if(section==='skills')await category('Custom');
    for(const name of Object.keys(translationFields[section])){
      if(section==='education'&&name==='customCategoryLabel')await category('Custom');
      const placement=section==='profile'&&['contactFocusHeading','contactStatusHeading'].includes(name)?'contact':
        section==='site-text'?({
          educationLabel:'education',experienceLabel:'experience',projectHeading:'projects',skillsLabel:'skills',
          honorsLabel:'awards',kaggleLabel:'projects',updatedAtLabel:'profile',
        })[name]??section:section;
      if(placement!==section)await selectFullSection(placement);
      try{await fullField(section,name);}
      finally{if(placement!==section)await selectFullSection(section);}
    }
    console.log('PASS both directions',section);
  }
  assert.equal(aiRequests().length,0);
  assert.equal(writes().length,0);
  await uiLanguage('zh');
  await browser.screenshot('full-06-zh');
  mark('both directions for '+fullFields.length+' fields; no AI or business writes in the local sample');
}

try{
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],
      {cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safari-driver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  let version;
  if(phase==='sample'||phase==='all'){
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
    await includes('.s412-ai','示例体验 · 不发送私人资料，不产生 AI 费用。');
    await includes('.s412-ai','真实 AI 尚未开放');
    assert.equal(await browser.exec('return getComputedStyle(document.querySelector(".s412-ai-columns")).gridTemplateColumns.split(" ").length;'),2);
    await button('查看建议','.s412-ai');await result('Figma');
    assert.equal(await browser.exec('return document.querySelectorAll(".s412-ai-original,.s412-ai-result textarea").length;'),1);
    await browser.screenshot('workspace-zh');
    await narrow();await browser.screenshot('workspace-zh-narrow');
    assert.equal(await browser.exec('return getComputedStyle(document.querySelector(".s412-ai-columns")).gridTemplateColumns.split(" ").length;'),1);
    await browser.native.viewport({width:1150,height:920});
    await button('内容生成','.s412-ai');
    assert.equal(await browser.exec('return [...document.querySelectorAll(".s412-ai-facts textarea")].filter(e=>e.getClientRects().length).length;'),1);
    await browser.screenshot('workspace-generation');
    await clickVisible('.s412-ai-extra summary');
    assert.equal(await browser.exec('return [...document.querySelectorAll(".s412-ai-facts textarea")].filter(e=>e.getClientRects().length).length;'),5);
    await browser.screenshot('workspace-generation-optional');
    await clickVisible('.s412-ai-extra summary');
    await button('查看建议','.s412-ai');
    await includes('.s412-ai-result','待补充或确认');
    assert.equal(await browser.exec('return document.querySelector(".s412-ai-result").textContent.includes("采用到临时文本");'),false);
    await button('重新生成','.s412-ai');
    await includes('.s412-ai-result','待补充或确认');
    await button('清空结果','.s412-ai');
    await includes('.s412-ai-empty','结果会显示在这里');
    await button('双向翻译','.s412-ai');
    await browser.ready('return document.querySelector(".s412-ai-controls select:last-child")!==null;');
    await button('查看建议','.s412-ai');await result('I used Figma');
    const source='.s412-ai-controls label:nth-child(2) select';
    await browser.screenshot('workspace-translation');
    await field(source,'en');
    assert.equal(await browser.exec('return !!document.querySelector(".s412-ai-result");'),false);
    await button('查看建议','.s412-ai');await result('我用 Figma');
    mark('protected workspace, Chinese refine, generate, and both translations');

    await locale('en');await includes('.s412-ai','Sample mode');
    await button('Refine','.s412-ai');
    await field(source,'en');await button('Review suggestion','.s412-ai');await result('I used Figma');
    await button('Copy suggestion','.s412-ai-result');
    await includes('.s412-ai-result [role="status"]','Copied');
    await browser.screenshot('workspace-en');
    await narrow();await browser.screenshot('workspace-en-narrow');
    await clickVisible('.s412-ai-scenario .media-menu-trigger');
    await field('.s412-ai-scenario select','quota');
    await clickVisible('.s412-ai-scenario .media-menu-trigger');
    await button('Review suggestion','.s412-ai');await includes('.s412-ai [role="alert"]','quota');
    await clickVisible('.s412-ai-scenario .media-menu-trigger');
    await field('.s412-ai-scenario select','unavailable');
    await clickVisible('.s412-ai-scenario .media-menu-trigger');
    await button('Review suggestion','.s412-ai');await includes('.s412-ai [role="alert"]','unavailable');
    mark('English workspace, narrow layout and quota state');
    await browser.native.viewport({width:1440,height:940});
    await browser.native.navigate('/dashboard/editor#introduction');
    await uiLanguage('en');
    await browser.ready('return document.querySelectorAll(arguments[0]).length===2;',intro);
    const initialEnglish=await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro);
    await browser.ready('return !!document.querySelector(".editor-introduction .editor-ai-menu summary");');
    await field(introZh,'Original sample Chinese');
    await field(introEn,'Existing synthetic English');
    await includes('.editor-pane','Unsaved:');
    await clickVisible(introZh);
    await clickVisible('.editor-introduction .editor-ai-menu summary');await button('Translate to English','.editor-introduction .editor-ai');
    try{await includes(dialog,'Existing synthetic English');}
    catch(error){
      const state=await browser.exec('return {modal:document.querySelector(arguments[0])?.textContent??null,open:document.querySelector(".editor-introduction details")?.open,zh:document.querySelector(arguments[1])?.value,en:document.querySelector(arguments[2])?.value};',dialog,introZh,introEn);
      throw Error('Manual translation did not open the current comparison: '+JSON.stringify(state),{cause:error});
    }
    await browser.ready('return document.activeElement.matches("[data-dialog-focus]");');
    await button('Review suggestion',dialog);
    await result('I used Figma');
    await includes(dialog+' .s412-ai-comparison','Existing synthetic English');
    await browser.screenshot('editor-compare-en');
    if(kind!=='safari')await closeDialog();
    else await button('Close',dialog);
    await browser.ready('return !document.querySelector(arguments[0])&&document.activeElement.matches(".editor-introduction .editor-ai-menu summary");',dialog);
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro),'Existing synthetic English');
    await clickVisible('.editor-introduction .editor-ai-menu summary');await button('Translate to English','.editor-introduction .editor-ai');await button('Review suggestion',dialog);await result('I used Figma');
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
    await clickVisible(introZh);
    await clickVisible('.editor-introduction .editor-ai-menu summary');await button('Translate to English','.editor-introduction .editor-ai');
    // Test-only event models a field edit arriving while a previously opened
    // suggestion still holds its original field snapshot.
    await browser.exec(`const field=document.querySelectorAll(arguments[0])[1];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Later synthetic draft');
      field.dispatchEvent(new Event('input',{bubbles:true}));`,intro);
    await button('Review suggestion',dialog);await result('I used Figma');
    await button('Apply to unsaved draft',dialog);await includes(dialog+' [role="alert"]','changed');
    await button('Close',dialog);
    await browser.ready('return !document.querySelector(arguments[0]);',dialog);
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0])[1].value;',intro),'Later synthetic draft');
    mark('editor comparison, focus, cancellation, unsaved adoption, live preview and stale field protection');
    if(kind==='chrome'||kind==='safari')await compactEditorActions();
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
    await button('Generate','.s412-ai');
    await field('.s412-ai-facts > label textarea','I maintained the map.');
    await clickVisible('.s412-ai-extra summary');
    await field('.s412-ai-extra-fields label:nth-child(2) textarea','Research Assistant');
    await field('.s412-ai-extra-fields label:nth-child(3) textarea','QGIS');
    await clickVisible('.s412-ai-extra summary');
    await includes('.s412-ai-extra summary','2 filled');
    await includes('.s412-ai-fact-summary','Research Assistant');
    await includes('.s412-ai-fact-summary','QGIS');
    assert.equal(fixture.events.length,0);
    await browser.screenshot('mock-facts-retained');
    await button('Refine','.s412-ai');
    await field('.s412-ai-controls label:nth-child(2) select','en');
    await field('.s412-ai-main-field textarea','I used Figma to put together community navigation designs.');
    await browser.native.pointerClick('.s412-ai-check input');
    fixture.controls.unknown=true;
    await button('Review suggestion','.s412-ai');
    await includes('.s412-ai [role="alert"]','unknown');
    await browser.native.reload();
    await uiLanguage('en');
    await button('Check original request','.s412-ai');
    await includes('.s412-ai [role="alert"]','cannot be recovered');
    assert.equal(fixture.events.filter(event=>event.action==='reserve').length,1);
    assert.equal(fixture.events.filter(event=>event.action==='receipt').length,1);
    await logout();
    await login('b');await locale('en');
    assert.equal(await browser.exec("return Object.keys(sessionStorage).filter(k=>k.startsWith('ecv:ai-pending:')).length;"),0);
    assert.equal(await browser.exec('return document.querySelector(".s412-ai-main-field textarea").value;'),'');
    mark('mock HTTP receipt recovery without a new key, logout and other-account cleanup');
  }
  if(phase.startsWith('inline-')){
    local=await start(phase==='inline-sample'||phase==='inline-name');browser=await open();
    version=browser.native.info;
    await browser.native.viewport({width:1440,height:940});
    await browser.native.navigate('/login');
    await login('a');
    if(phase==='inline-sample')await inlineSample();
    else if(phase==='inline-name')await inlineName();
    else if(phase==='inline-mock')await inlineMock();
    else await inlineIdentity();
  }
  if(phase==='full-scope'){
    local=await start(true);browser=await open();version=browser.native.info;
    await browser.native.viewport({width:1440,height:940});
    await browser.native.navigate('/login');await login('a');await fullScope();
  }
  writeFileSync(join(evidence,kind+(phase==='all'?'':'-'+phase)+'.json'),JSON.stringify({kind,version,phase,synthetic:true,checks,fullFields,requests:recorded,admission:fixture?.events.map(row=>row.action)},null,2)+'\n',{mode:0o600});
}catch(error){
  console.error('Browser acceptance failed:',error.message);
  if(phase==='full-scope')writeFileSync(join(evidence,kind+'-partial.json'),JSON.stringify({kind,phase,checks,fullFields,requests:recorded,error:error.message},null,2)+'\n',{mode:0o600});
  throw error;
}finally{
  try{await browser?.close();}
  finally{try{if(local)assert.ok(await local.close());}
    finally{try{if(driver){
      await stopS49Child(driver);
      for(let i=0;i<20&&!await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(75);
      assert.ok(await localSocketClosed({host:'127.0.0.1',port:driverPort}));
    }}finally{rmSync(root,{recursive:true,force:true});}}}
}
