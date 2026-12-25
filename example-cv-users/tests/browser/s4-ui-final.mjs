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
import {fixturePdf} from '../fixtures/private-assets.mjs';
import {emptyLinks} from '../../lib/editor/site-links.ts';

const kind=process.argv[2],evidence=resolve(process.argv[3]),stage=process.argv[4]??'baseline';
const artifact=process.argv[5]&&resolve(process.argv[5]);
assert.ok(['chrome','safari'].includes(kind));
assert.ok(['baseline','overview','editor','tools','preview','regression','visual-parity','hotfix-editor','hotfix-tools','hotfix-pdf','hotfix02-editor','hotfix02-tools','hotfix02-history',
  'hotfix-final-project-links'].includes(stage));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s4-ui-final-browser-'));
const referenceOrigin='https://admin.example-cv.com';
const screens=[];
const firstUrl='https://example.invalid/first';
const secondUrl='https://example.invalid/second';
const legacyIds=['ba0e9e6f-ba22-4c7e-aaeb-9f85cc77a3e0','813fa3ed-5c2f-4c7f-98b6-67494f22e9ad','ec85ffa9-92d7-4a07-8630-d1507aa8808a'];
let driver,driverPort,local,browser,authority;
const isolated=['editor','hotfix-editor','hotfix02-editor','hotfix02-history'].includes(stage);
async function shot(name){
  await browser.exec('return document.fonts.ready.then(()=>true);');
  await browser.screenshot(name);
  screens.push(name);
  if(stage==='hotfix-tools'&&name.startsWith('history-dates-')){
    const geometry=await browser.exec(`return {viewport:[innerWidth,innerHeight],scroll:[scrollX,scrollY],
      fields:[...document.querySelectorAll('.history-date input')].map(input=>{
        const {x,y,width,height}=input.getBoundingClientRect();
        return {x,y,width,height,focused:document.activeElement===input,filled:!!input.value};
      })};`);
    writeFileSync(join(evidence,kind+'-'+name+'-bounds.json'),JSON.stringify(geometry,null,2)+'\n',{mode:0o600});
  }
}
async function navigate(path,selector){
  await browser.native.navigate(path);
  await browser.ready(`const e=document.querySelector(arguments[0]);return e?.getClientRects().length>0&&
    getComputedStyle(e).visibility==='visible'&&document.readyState==='complete';`,selector);
}
async function login(account='a'){
  if(!await browser.exec('return location.pathname==="/login"&&!!document.querySelector("input[name=email]");')){
    await navigate('/login','input[name=email]');
  }
  await browser.ready('return !!document.querySelector(".account-form button[type=submit]")&&!document.querySelector(".dashboard");');
  if(kind==='safari'&&(stage.startsWith('hotfix')||stage==='visual-parity')){
    await browser.exec(`void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(response=>{
        document.documentElement.dataset.fixtureLogin=String(response.status);
        if(response.ok)location.assign('/dashboard');
      },()=>{document.documentElement.dataset.fixtureLogin='failed';});`,'user-'+account+'@example.invalid',TEST_PASSWORD);
    await browser.ready('return location.pathname==="/dashboard"||!!document.documentElement.dataset.fixtureLogin;');
    assert.equal(await browser.exec('return location.pathname==="/dashboard"?"200":document.documentElement.dataset.fixtureLogin;'),'200');
    await browser.ready('return location.pathname==="/dashboard"&&!!document.querySelector(".dashboard-main h1")?.getClientRects().length;');
    return;
  }
  for (const [name,value] of [['email','user-'+account+'@example.invalid'],['password',TEST_PASSWORD]]){
    await browser.exec(`const element=document.querySelector('input[name='+arguments[0]+']');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,arguments[1]);
      element.dispatchEvent(new Event('input',{bubbles:true}));`,name,value);
  }
  await browser.native.pointerClick('.account-form button[type=submit]');
  await browser.ready('return location.pathname==="/dashboard"&&!!document.querySelector(".dashboard-main h1")?.getClientRects().length;');
}
async function input(selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`const element=document.querySelector(arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set.call(element,arguments[1]);
    element.dispatchEvent(new Event('input',{bubbles:true}));
    if(element instanceof HTMLSelectElement) element.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}
async function category(label) {
  await visibleClick('.editor-pane .editor-record-choice .media-menu-trigger');
  await buttonText('.editor-record-choice .media-action-panel:popover-open button',label);
}
async function uiLanguage(language){
  const selector='.ui-locale-switch button:nth-of-type('+(language==='zh'?1:2)+')';
  if(stage.startsWith('hotfix')||stage==='visual-parity')await browser.ready('return !!document.querySelector(".dashboard[data-settings-ready]");');
  if(!await browser.exec('return document.querySelector(arguments[0])?.getAttribute("aria-pressed")==="true";',selector))
    await visibleClick(selector);
  await browser.ready('return document.querySelector(arguments[0])?.getAttribute("aria-pressed")==="true";',selector);
}
async function buttonText(selector,label){
  await browser.ready(`const target=[...document.querySelectorAll(arguments[0])].find(b=>
    b.textContent.trim()===arguments[1]&&b.getClientRects().length&&!b.disabled);
    if(!target)return false;
    document.querySelector('[data-ui-final-target]')?.removeAttribute('data-ui-final-target');
    target.setAttribute('data-ui-final-target','');
    return true;`,selector,label);
  await browser.native.pointerClick('[data-ui-final-target]');
}
async function visibleClick(selector){
  const hitTest=`const element=document.querySelector(arguments[0]);
    if(!element)return false;
    element.scrollIntoView({block:'nearest',inline:'nearest'});
    const r=element.getBoundingClientRect();
    const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
    return element.contains(document.elementFromPoint(x,y))?[x,y]:false;`;
  await browser.ready(hitTest,selector);
  const point=await browser.exec(hitTest,selector);
  assert.ok(point,selector);
  await browser.native.clickAt(...point);
}
async function editorSection(section,selector='.editor-pane'){
  await navigate('/dashboard/editor#'+section,selector);
  await browser.ready(`return [...document.querySelectorAll(arguments[0])].some(
    element=>element.getClientRects().length>0&&!element.matches(':disabled'));`,selector);
}
async function add(){await browser.native.pointerClick('.editor-records>.record-add');}
async function saved(count){
  for(let attempt=0;attempt<80&&authority.editor.writes<count;attempt++)await wait(50);
  assert.equal(authority.editor.writes,count);
  await browser.ready(`return document.querySelector('.editor-save')?.disabled===true&&
    document.querySelector('.editor-change-summary')?.textContent.includes('Draft saved.');`);
}
async function editLayout(){
  await browser.native.pointerClick('.ui-locale-switch button:nth-of-type(2)');
  await browser.ready('return document.querySelector(".ui-locale-switch button:nth-of-type(2)")?.getAttribute("aria-pressed")==="true";');
  await editorSection('education','.editor-records>.record-add');
  await add();
  const school='.editor-pane [data-edit-field="title"]';
  const schooling=['Undergraduate','Graduate','Doctoral','Summer School','Custom'];
  for(const choice of schooling){
    await category(choice);
    assert.deepEqual(await browser.exec(`return [...document.querySelectorAll(arguments[0])].map(e=>[e.value,e.getAttribute('aria-label')]);`,school),
      [['','School / Institution · 中文'],['','School / Institution · English']]);
    if(choice==='Summer School')assert.equal(await browser.exec('return document.querySelectorAll("[data-edit-field=courseTitle]").length;'),2);
    if(choice==='Custom')assert.equal(await browser.exec('return document.querySelectorAll("[data-edit-field=customCategoryLabel]").length;'),2);
  }
  await category('Undergraduate');
  const schoolMenu='.editor-pane [data-field="title"].editor-matrix-row .editor-ai-menu';
  await browser.exec('document.querySelector(arguments[0]).focus();',school+'[data-edit-locale=zh]');
  await visibleClick(schoolMenu+' summary');
  assert.deepEqual(await browser.exec(`return [...document.querySelectorAll(arguments[0]+' button')].map(button=>button.disabled);`,schoolMenu),[true,true]);
  await browser.native.escape();
  await input(school+'[data-edit-locale=zh]','合成测试国际设计与工程学院');
  await browser.ready('return !!document.querySelector(".editor-pane .field-review summary");');
  await browser.native.pointerClick('.editor-pane .field-review summary');
  await browser.native.pointerClick('.editor-pane details.field-review[open] button');
  assert.equal(await browser.exec('return document.querySelectorAll(".editor-pane .field-review").length;'),0);
  await input(school+'[data-edit-locale=en]','Example International Institute for Applied Sciences and Design '.repeat(4));
  const rectangles=await browser.exec(`return Object.fromEntries(['title','program','period','grade'].map(name=>[name,
    [...document.querySelectorAll('[data-edit-field="'+name+'"]')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width];})]));`);
  for(const name of ['title']){
    const [zh,en]=rectangles[name];
    assert.ok(Math.abs(zh[0]-en[0])<1&&Math.abs(zh[2]-en[2])<1&&en[1]>zh[1],JSON.stringify(rectangles));
  }
  for(const name of ['program','period','grade']){
    const [zh,en]=rectangles[name];
    assert.ok(zh[0]<en[0]&&Math.abs(zh[1]-en[1])<1,JSON.stringify(rectangles));
  }
  assert.ok(Math.abs(rectangles.title[0][0]+rectangles.title[0][2]-rectangles.period[1][0]-rectangles.period[1][2])<1);
  await shot('education-fields');
  await add();
  await browser.ready('return document.querySelectorAll(".record-list>li").length===2;');
  const ids=await browser.exec('return [...document.querySelectorAll(".record-list>li")].map(e=>e.dataset.entryId);');
  const target='.record-list>li:first-child .record-delete';
  await browser.native.pointerClick(target);
  await browser.ready('return !!document.querySelector("dialog.editor-record-delete-dialog[open]");');
  const center=await browser.exec(`const d=document.querySelector('dialog.editor-record-delete-dialog');
    const r=d.getBoundingClientRect();return {x:r.x+r.width/2-innerWidth/2,y:r.y+r.height/2-innerHeight/2,focus:document.activeElement.textContent};`);
  assert.ok(Math.abs(center.x)<2&&Math.abs(center.y)<2&&center.focus==='Cancel',JSON.stringify(center));
  await browser.native.tab();
  assert.equal(await browser.exec('return document.activeElement.closest("dialog")?.open;'),true);
  await browser.native.shiftTab();
  await browser.ready('return document.activeElement.matches(".editor-record-delete-dialog [data-dialog-focus]");');
  await shot('centered-deletion');
  await browser.native.escape();
  await browser.ready('return document.activeElement===document.querySelector(arguments[0]);',target);
  assert.equal(await browser.exec('return document.querySelectorAll(".record-list>li").length;'),2);
  await browser.native.pointerClick(target);
  await browser.ready('return !!document.querySelector("dialog.editor-record-delete-dialog[open]");');
  await browser.native.pointerClick('.editor-record-delete-dialog .media-delete-confirm');
  try{
    await browser.ready('return document.activeElement.matches(".record-title")&&document.activeElement.closest("[data-entry-id]").dataset.entryId===arguments[0];',ids[1]);
  }catch(error){
    const state=await browser.exec(`return {focus:document.activeElement.className,dialog:!!document.querySelector('dialog[open]'),
      rows:[...document.querySelectorAll('.record-list>li')].map(e=>e.dataset.entryId)};`);
    throw Error('Deletion focus did not reach the adjacent row: '+JSON.stringify(state),{cause:error});
  }
  assert.deepEqual(await browser.exec('return [...document.querySelectorAll(".record-list>li")].map(e=>e.dataset.entryId);'),ids.slice(1));
  assert.equal(authority.editor.writes,0);
  await browser.native.pointerClick('.editor-action-buttons button:first-child');
  await browser.ready('return !document.querySelector(".record-list");');
  for(const [section,keys,sample] of [
    ['experience',['organization','title'],'Example International Organization for Applied Research'],
    ['awards',['name'],'Annual Research Excellence and Community Contribution Award'],
  ]){
    await editorSection(section,'.editor-records>.record-add');
    await add();
    for(const key of keys){
      await input(`[data-edit-field="${key}"][data-edit-locale=en]`,sample);
      assert.equal(await browser.exec(`return document.querySelector(arguments[0])?.getAttribute('data-pair-layout');`,
        `[data-field="${key}"].editor-matrix-row .editor-pair-values`),'stacked');
    }
    await shot(section+'-fields');
  }
  const transitions=[];
  for(const [section,selector,unrelated] of [
    ['projects','[data-edit-field="shared:href"]','[data-edit-field="title"][data-edit-locale=en]'],
    ['links','[data-edit-field="shared:linkedInHref"]','[data-edit-field="shared:githubLabel"]'],
  ]){
    await editorSection(section,section==='links'?selector:'.record-list .record-title');
    if(section==='projects'){
      await browser.native.pointerClick('.record-list .record-title');
      const alignment=await browser.exec(`const url=document.querySelector(arguments[0]).getBoundingClientRect();
        const period=document.querySelector('[data-edit-field="period"][data-edit-locale=en]').getBoundingClientRect();
        return url.right-period.right;`,selector);
      assert.ok(Math.abs(alignment)<1);
    }
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',selector),1);
    assert.equal(await browser.exec('return document.querySelector(arguments[0]).value;',selector),'');
    assert.deepEqual(await browser.exec('return [...document.querySelectorAll(".editor-shared-url-conflict dd")].map(e=>e.firstChild.textContent);'),[firstUrl,secondUrl]);
    await shot(section+'-legacy-urls');
    await input(unrelated,'Edited title or label');
    await browser.ready('return !document.querySelector(".editor-save")?.disabled;');
    await browser.native.pointerClick('.editor-save');
    const expected=transitions.length*2+1;
    const readPair=()=>{
      const site=authority.sites.get(authority.auth.ids.A);
      const {content}=authority.editor.previewSections(site.id).find(row=>row.section===section);
      return section==='projects'?[content.entries[0].translations.zh.href,content.entries[0].translations.en.href]:
        [content.translations.zh.linkedInHref,content.translations.en.linkedInHref];
    };
    await saved(expected);
    assert.deepEqual(readPair(),[firstUrl,secondUrl]);
    await browser.native.pointerClick('.editor-shared-url-conflict dl>div:first-child button');
    await browser.ready('return document.querySelector(arguments[0])?.value===arguments[1];',selector,firstUrl);
    assert.equal(authority.editor.writes,expected);
    assert.equal(await browser.exec('return !!document.querySelector(".editor-shared-url-conflict");'),false);
    await shot(section+'-shared-url');
    await browser.native.pointerClick('.editor-save');
    await saved(expected+1);
    assert.deepEqual(readPair(),[firstUrl,firstUrl]);
    transitions.push(section);
  }
  await browser.native.viewport({width:390,height:844});
  await browser.ready('return innerWidth<500;');
  assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
  await shot('links-390');
  assert.deepEqual(transitions,['projects','links']);
  await checkSharedUrlClear();
}
async function checkSharedUrlClear(){
  await browser.native.viewport({width:1440,height:900});
  await visibleClick('.dashboard-sidebar nav a[href="/account"]');
  await browser.ready('return !!document.querySelector(".account-security");');
  await buttonText('.account-security button','Sign out');
  await browser.ready('return location.pathname==="/login";');
  await login('b');
  let expectedWrites=4;
  const preview='.editor-preview .public-preview';
  async function previewLanguage(language){
    if(await browser.exec('return document.querySelector(arguments[0])?.lang;',preview)!==language)
      await visibleClick(preview+' .public-nav-language');
    await browser.ready('return document.querySelector(arguments[0])?.lang===arguments[1];',preview,language);
  }
  for(const [section,control,destination] of [
    ['projects','.record-list .record-title','[data-preview-project-url]'],
    ['links','[data-edit-field="shared:linkedInHref"]','[data-preview-public-link=linkedin-action]'],
  ]){
    await editorSection(section,control);
    if(section==='projects')await visibleClick(control);
    const target=preview+' '+destination;
    await previewLanguage('en');
    await browser.ready('return !!document.querySelector(arguments[0]);',target);
    await buttonText('.editor-shared-url-conflict > button','Clear both URLs');
    assert.equal(authority.editor.writes,expectedWrites);
    for(const language of ['en','zh-CN']){
      await previewLanguage(language);
      await browser.ready('return !document.querySelector(arguments[0]);',target);
    }
    await visibleClick('.editor-save');
    await saved(++expectedWrites);
    for(const language of ['zh-CN','en']){
      await previewLanguage(language);
      await browser.ready('return !document.querySelector(arguments[0]);',target);
    }
    await shot(section+'-cleared-url');
  }
}
async function hotfixEditor(){
  await uiLanguage('en');
  await editorSection('education','.editor-records>.record-add');
  await add();
  await category('Undergraduate');
  const row='.editor-matrix-row[data-field=title]';
  const targets=[row+' [data-edit-locale=zh]',row+' [data-edit-locale=en]'];
  const layout=expected=>browser.ready('return document.querySelector(arguments[0]).dataset.pairLayout===arguments[1];',row+' .editor-pair-values',expected);
  await input(targets[0],'学校');
  await input(targets[1],'School');
  await layout('matrix');
  await shot('paired-short');
  await browser.exec(`const el=document.querySelector(arguments[0]);
    el.focus();el.setSelectionRange(1,1);window.hotfixField=el;
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'合'}));`,targets[0]);
  await input(targets[0],'可访问性与交互设计学院'.repeat(14));
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).dataset.pairLayout;',row+' .editor-pair-values'),'matrix');
  await browser.exec(`const el=document.querySelector(arguments[0]);
    el.setSelectionRange(2,2);
    el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'合'}));`,targets[0]);
  await layout('stacked');
  assert.equal(await browser.exec(`const el=document.querySelector(arguments[0]);
    return el===window.hotfixField&&document.activeElement===el&&el.selectionStart===2&&el.selectionEnd===2;`,targets[0]),true);
  assert.deepEqual(await browser.exec(`const row=document.querySelector(arguments[0]);
    return [...row.querySelectorAll('.editor-field-label')].map(e=>[e.textContent.trim(),getComputedStyle(e).clipPath]);`,row),[['中文','none'],['English','none']]);
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]+" .editor-matrix-headings");',row),false);
  await shot('stacked-long-chinese');
  await input(targets[0],'学校');
  await layout('matrix');
  await input(targets[1],'The International School of Applied Design and Engineering '.repeat(10));
  await layout('stacked');
  await shot('stacked-long-english');
  await input(targets[1],'School');
  await layout('matrix');
  const boundaries=await browser.exec(`const row=document.querySelector(arguments[0]),head=row.querySelector('.editor-matrix-headings');
    const labels=[...row.querySelectorAll('.editor-field-label')];
    const matrix=[...head.closest('.editor-field-matrix').children];
    const visibleHead=field=>!!field.querySelector('.editor-matrix-headings')&&getComputedStyle(field.querySelector('.editor-matrix-headings')).display!=='none';
    return {head:head?.textContent,hidden:labels.every(label=>getComputedStyle(label).clipPath==='inset(50%)'),
      headingsMatch:matrix.every((item,i)=>visibleHead(item)===(item.hasAttribute('data-matrix-paired')&&!matrix[i-1]?.hasAttribute('data-matrix-paired')))};`,row);
  assert.deepEqual(boundaries,{head:'中文English',hidden:true,headingsMatch:true});
  await browser.native.viewport({width:390,height:844});
  assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
  await shot('editor-fields-390');
  await browser.native.viewport({width:1440,height:900});
  await editorSection('projects','.record-list .record-title');
  await visibleClick('.record-list .record-title');
  await browser.ready('return document.querySelectorAll(".method-row[data-method-locale]").length===3;');
  const project='.project-methods';
  const currentLegacy=()=>browser.exec(`return [...document.querySelectorAll('.method-row[data-method-locale]')].map(e=>[e.dataset.methodId,e.dataset.methodLocale]);`);
  const legacy=legacyIds.map((id,index)=>['local-'+id,index===2?'en':'zh']);
  assert.deepEqual(await currentLegacy(),legacy);
  for(const count of [1,2]){
    await visibleClick(project+' .record-add');
    await browser.ready('return document.querySelectorAll(".method-pair").length===arguments[0]&&document.activeElement.matches(".method-pair textarea");',count);
  }
  const field=(index,lang)=>`.method-pair:nth-child(${index}) [data-edit-locale=${lang}]`;
  for(const [i,zh,en] of [[1,'定向核对','Targeted verification'],[2,'样本测量','Sample measurement']]){
    await input(field(i,'zh'),zh);await input(field(i,'en'),en);
  }
  const methods=()=>browser.exec(`return [...document.querySelectorAll('.method-pair')].map(e=>[...e.querySelectorAll('textarea')].map(t=>[t.dataset.editField,t.value]));`);
  const before=await methods();
  assert.equal(new Set(before.flat().map(([name])=>name.split(':').at(-1))).size,4);
  await visibleClick('.method-pair:first-child .record-actions > button:nth-child(2)');
  await browser.ready('return document.querySelector(".method-pair textarea")?.dataset.editField===arguments[0];',before[1][0][0]);
  assert.deepEqual(await methods(),before.toReversed());
  await shot('project-paired-and-legacy');
  await visibleClick('.method-pair:first-child .record-delete');
  await browser.ready('return !!document.querySelector(".editor-record-delete-dialog[open]");');
  await shot('project-pair-delete-confirmation');
  await buttonText('.editor-record-delete-dialog button','Cancel');
  assert.equal((await methods()).length,2);
  await visibleClick('.method-pair:first-child .record-delete');
  await buttonText('.editor-record-delete-dialog button','Confirm deletion');
  await browser.ready('return document.querySelectorAll(".method-pair").length===1;');
  assert.deepEqual(await methods(),[before[0]]);
  assert.deepEqual(await currentLegacy(),legacy);
  await visibleClick('.editor-save');
  await saved(1);
  await browser.native.reload();
  await browser.ready('return !!document.querySelector(".record-list .record-title");');
  await visibleClick('.record-list .record-title');
  assert.deepEqual(await methods(),[]);
  const persisted=await currentLegacy();
  assert.equal(persisted.length,5);
  for(const [id,language] of legacy)assert.ok(persisted.some(row=>row[0]===id&&row[1]===language));
  await shot('project-saved-no-inferred-pair');
  await editorSection('skills','.editor-records>.record-add');
  await add();
  await category('Custom');
  const skill='.editor-pair[data-field=items] [data-edit-locale=en]';
  const size=()=>browser.exec(`const e=document.querySelector(arguments[0]),css=getComputedStyle(e);
    return {height:e.clientHeight,scroll:e.scrollHeight,value:e.value,placeholder:e.placeholder,
      rows:(e.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom))/parseFloat(css.lineHeight)};`,skill);
  assert.ok((await size()).rows>=3.5);
  const text='Line one.\nLine two.\nLine three.\nLine four.';
  await input(skill,text);
  assert.equal((await size()).value,text);
  assert.ok((await size()).scroll<=(await size()).height+1);
  await shot('skills-readable-multiline');
  await input(skill,(text+'\n').repeat(22));
  assert.ok((await size()).scroll>(await size()).height+40);
  await editorSection('awards','.record-list .record-title');
  await visibleClick('.record-list .record-title');
  const year='.award-year [data-edit-field="shared:year"]';
  await browser.ready('return document.querySelector(arguments[0])?.value==="";',year);
  const loose='.award-year dd';
  assert.deepEqual(await browser.exec('return [...document.querySelectorAll(arguments[0])].map(e=>e.firstChild.textContent);',loose),['2024 · 夏','2023–24']);
  await shot('awards-legacy-years');
  await input('.editor-pair[data-field=name] [data-edit-locale=en]','Independent edit');
  await visibleClick('.editor-save');
  await saved(2);
  assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',loose),2);
  await input(year,'2026');
  await visibleClick('.editor-save');
  await saved(3);
  await browser.native.reload();
  await browser.ready('return !!document.querySelector(".record-list .record-title");');
  await visibleClick('.record-list .record-title');
  await browser.ready('return document.querySelector(arguments[0])?.value==="2026";',year);
  assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',loose),0);
  await shot('awards-unified-year');
  await editorSection('links','.editor-link-platform');
  const link=await browser.exec(`const root=document.querySelector('.editor-link-platform:has(.editor-shared-url)'),input=root.querySelector('input'),
    field=input.getBoundingClientRect(),card=root.getBoundingClientRect();return {field:field.right,card:card.right};`);
  assert.ok(Math.abs(link.field-link.card)<=1,JSON.stringify(link));
  await shot('linkedin-full-width');
}

async function hotfixMenus(){
  const settings='.s412-ai-settings',scenario='.s412-ai-scenario';
  const trigger=root=>root+' .media-menu-trigger';
  const popup=root=>root+' .media-action-panel:popover-open';
  await visibleClick(trigger(settings));
  await browser.ready('return !!document.querySelector(arguments[0]);',popup(settings));
  await visibleClick(settings+' [role=switch]');
  await browser.ready('return document.querySelector(".translation-confirm")?.getClientRects().length>0;');
  await buttonText('.translation-confirm button','Enable');
  assert.equal(await browser.exec('return document.querySelector(".translation-switch").getAttribute("aria-checked");'),'true');
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);',popup(settings)),true);
  await visibleClick(trigger(scenario));
  await browser.ready('return !!document.querySelector(arguments[0])&&!document.querySelector(arguments[1]);',popup(scenario),popup(settings));
  await input(scenario+' select','quota');
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);',popup(scenario)),true);
  await shot('ai-options-open');
  await input(scenario+' select','ready');
  await browser.exec('document.querySelector(arguments[0]).focus();',scenario+' select');
  await browser.native.escape();
  await browser.ready('return !document.querySelector(arguments[0])&&document.activeElement.matches(arguments[1]);',popup(scenario),trigger(scenario));
  await visibleClick(trigger(settings));
  await visibleClick(trigger(settings));
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);',popup(settings)),false);
  await visibleClick(trigger(settings));
  await visibleClick('.s412-ai-choices button[aria-pressed=true]');
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);',popup(settings)),false);
  await visibleClick(trigger(settings));
  await browser.exec(`const channel=new BroadcastChannel('ecv-workspace-session');
    channel.postMessage({type:'changed',source:'synthetic-account-change'});channel.close();`);
  await browser.ready('return !document.querySelector(arguments[0]);',popup(settings));
  await navigate('/dashboard/ai','.s412-ai');
  await visibleClick(trigger(settings));
  await visibleClick('.dashboard-sidebar a[href="/dashboard/history"]');
  await browser.ready('return location.pathname==="/dashboard/history"&&!document.querySelector(".s412-ai-settings");');
  await navigate('/dashboard/ai','.s412-ai');
}
async function hotfixPreviewAndShares(){
  const split='.editor-preview .public-preview';
  await navigate('/dashboard/editor#education',split);
  const measurements=[];
  const sections=['education','experience','projects','skills','awards','contact'];
  const sidebar=section=>`.dashboard-sidebar a:is([href="#${section}"],[href="/dashboard/editor#${section}"])`;
  for(const language of ['zh-CN','en']){
    await browser.ready('return document.querySelector(arguments[0])?.lang===arguments[1];',split,language);
    for(const section of sections) {
      await visibleClick(sidebar(section));
      measurements.push({path:'sidebar',section,language,...await previewCondition(split,section)});
    }
    for(const section of sections.slice(1)) {
      await previewClick(split,section);
      measurements.push({path:'preview',section,language,...await previewCondition(split,section)});
    }
    await visibleClick(split+' .public-nav-language');
  }
  await visibleClick(sidebar('projects'));
  await visibleClick('.editor-records>.record-add');
  const field='.editor-matrix-row[data-field=title] [data-edit-locale=zh]';
  await visibleClick(field);
  await input(field,'仅用于布局验收的项目');
  await browser.ready('return !!document.querySelector(".editor-preview [data-preview-edit-feedback=active]");');
  await shot('split-field-focus');
  await visibleClick('.dashboard-header .dashboard-preview-button');
  await browser.ready('return !!document.querySelector(arguments[0]);',previewPane);
  measurements.push({path:'full-opening',section:'profile',...await previewCondition(previewPane,'profile')});
  const initialLanguage=await browser.exec('return document.querySelector(arguments[0]).lang;',previewPane);
  for(const language of [initialLanguage,initialLanguage==='en'?'zh-CN':'en']){
    await browser.ready('return document.querySelector(arguments[0])?.lang===arguments[1];',previewPane,language);
    for(const section of ['experience','projects','skills','awards','contact']){
      await previewClick(previewPane,section);
      measurements.push({path:'full-navigation',section,language,...await previewCondition(previewPane,section)});
    }
    await visibleClick(previewPane+' .public-nav-language');
  }
  await shot('full-preview-alignment');
  await browser.native.escape();
  writeFileSync(join(evidence,kind+'-hotfix-geometry.json'),JSON.stringify(measurements,null,2)+'\n',{mode:0o600});
  await navigate('/dashboard/shares','.pdf-share-owner');
  const record='.pdf-share-list li';
  assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]+" details").length;',record),0);
  assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]+" time").length;',record),2);
  await buttonText('.pdf-share-filters button','Expired1');
  const styles=await browser.exec(`const selected=document.querySelector('.pdf-share-filters [aria-pressed=true]'),style=getComputedStyle(selected);
    return {background:style.backgroundColor,border:style.borderColor};`);
  assert.deepEqual(styles,{background:'rgb(234, 241, 236)',border:'rgba(0, 0, 0, 0)'});
  await shot('sharing-compact');
  await browser.native.viewport({width:390,height:844});
  await uiLanguage('zh');
  assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
  await shot('sharing-compact-390');
}
async function hotfix02Editor(){
  await uiLanguage('en');
  const project='.editor-pane [data-edit-field=title][data-edit-locale=en]';
  const title=lang=>'.editor-pane [data-edit-field=projectHeading][data-edit-locale='+lang+']';
  const overviewLink='.dashboard-sidebar nav a[href="/dashboard"]';
  const headingInPreview='.editor-preview [data-site-section=projects] h2';
  const copy='[data-copy-actions=site-text]';
  await editorSection('projects','.record-list .record-title');
  await visibleClick('.record-list .record-title');
  await browser.ready('return !!document.querySelector(arguments[0]);',project);
  const item=await browser.exec('return document.querySelector(arguments[0]).dataset.editItem;',project);
  await visibleClick(title('zh'));
  await input(title('zh'),'项目实证与应用');
  await visibleClick(title('en'));
  await input(title('en'),'Selected applied research projects');
  await browser.ready('return document.querySelector(".editor-change-summary [data-dirty=true]")?.textContent==="Unsaved: Website copy";');
  assert.ok(await browser.exec(`return document.querySelector('.editor-save').disabled&&
    !document.querySelector('.dashboard-sidebar a[href="#projects"] [data-unsaved-dot]');`));
  await input(project,'Edited test project');
  await browser.ready('return document.querySelector(arguments[0])?.textContent===arguments[1];',headingInPreview,'Selected applied research projects');
  await browser.ready('return document.querySelector(".dashboard-breadcrumb")?.textContent.includes("Selected applied research projects");');
  await shot('custom-title-and-project-draft');
  await visibleClick(overviewLink);
  const shortcut='.dashboard-shortcuts a[href="/dashboard/editor#projects"]';
  await browser.ready('return document.querySelector(arguments[0]+" h3")?.textContent===arguments[1];',shortcut,'Selected applied research projects');
  await uiLanguage('zh');
  await browser.ready('return document.querySelector(arguments[0]+" h3")?.textContent===arguments[1];',shortcut,'项目实证与应用');
  await shot('overview-custom-shortcut-zh');
  await browser.native.viewport({width:390,height:844});
  await visibleClick('.dashboard-menu-toggle');
  await browser.ready('return document.querySelector(".dashboard-mobile-navigation .dashboard-custom-label")?.textContent==="项目实证与应用";');
  assert.ok(await browser.exec('return document.documentElement.scrollWidth<=innerWidth+1;'));
  await shot('mobile-custom-navigation');
  await browser.native.escape();
  await browser.native.viewport({width:1440,height:900});
  await uiLanguage('en');
  await visibleClick(shortcut);
  await visibleClick(copy+' button:first-child');
  await browser.ready('return document.querySelector(arguments[0])?.value==="";',title('en'));
  await browser.ready('return document.querySelector(".editor-change-summary [data-dirty=true]")?.textContent.includes("Projects");');
  assert.equal(authority.editor.writes,0);
  if(!await browser.exec('return !!document.querySelector(arguments[0]);',project))await visibleClick('.record-list .record-title');
  assert.deepEqual(await browser.exec('const e=document.querySelector(arguments[0]);return [e.value,e.dataset.editItem];',project),['Edited test project',item]);
  await visibleClick(title('en'));
  await input(title('en'),'Persisted project heading');
  await buttonText(copy+' button','Save all website copy');
  await browser.ready('return document.querySelector(arguments[0]+" [role=status]")?.textContent==="Draft saved.";',copy);
  assert.equal(authority.editor.writes,1);
  await browser.ready('return document.querySelector(".editor-change-summary [data-dirty=true]")?.textContent.includes("Persisted project heading");');
  const site=[...authority.sites.values()][0];
  function translation(record,key){return record.content.translations.en[key];}
  const current=()=>authority.editor.previewSections(site.id);
  assert.equal(translation(current().find(row=>row.section==='site-text'),'projectHeading'),'Persisted project heading');
  assert.equal(current().find(row=>row.section==='projects').content.entries[0].translations.en.title,'Synthetic project');

  const projectZh=project.replace('=en','=zh');
  await visibleClick(projectZh);
  await browser.ready('return document.querySelector(".editor-preview [data-site-section=projects] [data-preview-entry] [data-preview-value=title]")?.textContent==="合成项目";');
  await browser.exec('document.querySelector(arguments[0]).focus();',project);
  await input(project,'Programmatic fixture edit');
  assert.equal(await browser.exec('return document.querySelector(".editor-preview [data-site-section=projects] [data-preview-entry] [data-preview-value=title]")?.textContent;'),'合成项目');
  await visibleClick(project);
  await browser.ready('return document.querySelector(".editor-preview [data-site-section=projects] [data-preview-entry] [data-preview-value=title]")?.textContent==="Programmatic fixture edit";');
  await shot('localized-preview-record');
  await add();
  const second='.editor-pane .record-list > li:nth-child(2) [data-edit-field=title][data-edit-locale=en]';
  await visibleClick(second);
  await input(second,'Second record by UUID');
  const secondId=await browser.exec('return document.querySelector(arguments[0]).dataset.editItem;',second);
  assert.notEqual(secondId,item);
  await browser.ready(`const record=[...document.querySelectorAll('.editor-preview [data-site-section=projects] [data-preview-entry]')].find(e=>e.dataset.previewEntry===arguments[0]);
    const text=record?.querySelector('[data-preview-value=title] [data-preview-edit-feedback=active]');
    return text?.textContent==='Second record by UUID';`,secondId);
  await shot('preview-second-project-identity');
  await input(title('en'),'');
  await browser.ready('return document.querySelector(".editor-heading h1")?.textContent==="Projects";');
  await visibleClick(copy+' button:first-child');
  await browser.ready('return document.querySelector(".editor-heading h1")?.textContent==="Persisted project heading";');
  assert.equal(authority.editor.writes,1);

  await navigate('/dashboard','.dashboard-overview-intro');
  await browser.ready('return document.querySelector(arguments[0]+" h3")?.textContent==="Persisted project heading";',shortcut);
  await editorSection('contact','[data-edit-field=contactStatusHeading]');
  const field='[data-edit-field=contactStatusHeading][data-edit-locale=en]';
  await visibleClick(field);
  await input(field,'Working arrangements');
  await buttonText('[data-copy-actions=profile] button','Save all profile fields');
  await browser.ready('return document.querySelector("[data-copy-actions=profile] [role=status]")?.textContent==="Draft saved.";');
  assert.equal(authority.editor.writes,2);
  assert.equal(translation(current().find(row=>row.section==='profile'),'contactStatusHeading'),'Working arrangements');
  assert.ok(await browser.exec('return !document.querySelector(".editor-pane [data-edit-field=contactFocusHeading]")?.disabled;'));
  const status='section[aria-labelledby=editor-contact-status]';
  await visibleClick(status+' .record-add');
  await visibleClick(status+' .editor-record-choice .media-menu-trigger');
  assert.equal(await browser.exec('return document.querySelectorAll(".media-action-panel:popover-open button svg").length;'),3);
  await buttonText('.media-action-panel:popover-open button','Open');
  const statusTitle=status+' [data-edit-field=title][data-edit-locale=en]';
  await visibleClick(statusTitle);
  await input(statusTitle,'Open to civic technology');
  await browser.ready('return document.querySelector(arguments[0]+" .record-title")?.textContent.includes("Open to civic technology");',status);
  await visibleClick(status+' .editor-record-choice .media-menu-trigger');
  await shot('contact-status-icon-menu');
  await browser.native.escape();
  await shot('contact-copy-owner');
  await editorSection('links','[data-edit-field="shared:linkedInHref"]');
  assert.equal(await browser.exec(`return document.querySelectorAll('.editor-pane [data-edit-field="shared:linkedInHref"]').length;`),1);
  assert.equal(await browser.exec('return document.querySelectorAll(".editor-pane [data-edit-field=linkedInLabel]").length;'),2);
  await shot('linkedin-fields');
  await editorSection('profile','[data-edit-field=updatedAtLabel]');
  assert.equal(await browser.exec('return document.querySelectorAll(".editor-pane [data-edit-field=contactStatusHeading]").length;'),0);
  const previewLanguage=()=>browser.exec('return document.querySelector(".editor-preview [data-preview-palette]").lang;');
  await visibleClick('[data-edit-field=updatedAtLabel][data-edit-locale=en]');
  await browser.ready('return document.querySelector(".editor-preview [data-preview-palette]").lang==="en";');
  await visibleClick('[data-edit-field="shared:footerName"]');
  assert.equal(await previewLanguage(),'en');
  await shot('profile-footer-copy');
  await editorSection('site-text','[data-edit-field=portfolioLabel]');
  assert.equal(await browser.exec('return document.querySelectorAll(".editor-pane [data-edit-field=projectHeading], .editor-pane [data-edit-field=updatedAtLabel]").length;'),0);
  await editorSection('education','.editor-records>.record-add');
  await add();
  const row='.editor-matrix-row[data-field=title]';
  const language=code=>row+' [data-edit-locale='+code+']';
  const icon=row+' .editor-ai-menu > summary';
  await browser.ready('return !!document.querySelector(arguments[0]);',icon);
  const opacity=()=>browser.exec('return getComputedStyle(document.querySelector(arguments[0])).opacity;',icon);
  await browser.native.hover(row);
  assert.equal(await opacity(),'0');
  await visibleClick(language('zh'));
  await input(language('zh'),'学院');
  await visibleClick(language('en'));
  await input(language('en'),'Academy');
  await browser.ready('return getComputedStyle(document.querySelector(arguments[0])).opacity==="1";',icon);
  const measures=()=>browser.exec(`return [...document.querySelectorAll(arguments[0]+' textarea')].map(e=>{
    const box=e.getBoundingClientRect(),style=getComputedStyle(e);
    return {top:box.top,bottom:box.bottom,height:box.height,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,
      line:parseFloat(style.lineHeight),endPadding:parseFloat(style.paddingBottom)};
  });`,row);
  const inline=await measures();
  assert.equal(inline.length,2);
  assert.ok(Math.abs(inline[0].top-inline[1].top)<=1&&Math.abs(inline[0].bottom-inline[1].bottom)<=1,JSON.stringify(inline));
  await shot('aligned-bilingual-fields');
  await input(language('zh'),'较长的中文院校名称与交互设计研究方向'.repeat(16));
  await browser.ready('return document.querySelector(arguments[0]+" .editor-pair-values").dataset.pairLayout==="stacked";',row);
  const stackedChinese=await measures();
  assert.ok(stackedChinese[0].height>stackedChinese[1].height+stackedChinese[0].line,JSON.stringify(stackedChinese));
  await input(language('zh'),'学院');
  await input(language('en'),'International Center for Civic Interaction and Accessible Design '.repeat(10));
  await browser.ready('return document.querySelector(arguments[0]+" .editor-pair-values").dataset.pairLayout==="stacked";',row);
  const stackedEnglish=await measures();
  assert.ok(stackedEnglish[1].height>stackedEnglish[0].height+stackedEnglish[1].line,JSON.stringify(stackedEnglish));
  assert.equal(stackedEnglish[1].endPadding,stackedEnglish[0].endPadding);
  await shot('stacked-english-height');
  writeFileSync(join(evidence,kind+'-bilingual-bounds.json'),JSON.stringify({inline,stackedChinese,stackedEnglish},null,2)+'\n',{mode:0o600});
  await browser.native.viewport({width:390,height:844});
  await visibleClick(language('en'));
  await visibleClick(icon);
  assert.ok(await browser.exec('return !!document.querySelector(arguments[0])?.parentElement.open;',icon));
  await shot('editor-390-active-ai');
  assert.equal(authority.events.length,0);
}

const historyScenario={expired:false,denied:false,delay:false,calls:[]};
function historyFixture(auth){
  return async request=>{
    const actor=auth.principal(request);
    if(!actor||historyScenario.denied)return Response.json({code:'42501'},{status:403});
    const {view_key:view,args}=await request.json();
    const publication=args.section==='publication';
    const alice=actor.id===auth.ids.A;
    const section=publication?'publication':alice?'projects':'skills';
    const cursor=args.cursor;
    historyScenario.calls.push({alice,view,section,cursor,search:args.search});
    if(cursor&&historyScenario.expired)return Response.json({code:'22023'},{status:400});
    if(cursor&&historyScenario.delay)await wait(600);
    const offset=cursor?Number(cursor):0;
    const count=alice&&!args.search?15:1;
    return Response.json({
      items:Array.from({length:Math.min(6,Math.max(count-offset,0))},(_,i)=>{
        const number=count-offset-i;
        const at=new Date(Date.UTC(2026,10,number+1)).toISOString();
        const id=section+':'+number;
        if(view==='versions')return {id,at,section,number,kind:publication?'published':'revision'};
        return {id:publication?'publication-event:'+number:id,at,section,revision:number,
          ...(publication?{action:'publish',versionId:id}:{action:'save'})};
      }),
      next:count>offset+6?String(offset+6):null,
    });
  };
}

async function hotfix02History(){
  await uiLanguage('en');
  await navigate('/dashboard/history','.history-workspace');
  const nav='nav.history-pagination';
  const next=nav+' button:nth-of-type(2)';
  const prev=nav+' button:nth-of-type(1)';
  const advance=()=>visibleClick(next+':not(:disabled)');
  async function page(n){
    try{await browser.ready('return document.querySelector(arguments[0]+" [role=status]")?.textContent==="Page "+arguments[1];',nav,n);}
    catch(error){
      const view=await browser.exec('return [location.pathname+location.search,document.querySelector(arguments[0])?.textContent,document.querySelector(".history-status")?.textContent];',nav);
      throw Error('History page '+n+' did not render: '+JSON.stringify(view),{cause:error});
    }
  }
  const loaded=()=>browser.ready('return !!document.querySelector(".history-workspace [role=tabpanel] ol li");');
  const disabled=selector=>browser.exec('return !!document.querySelector(arguments[0])?.disabled;',selector);
  await page(1);
  assert.ok(await disabled(prev));
  await advance();
  await page(2);
  await advance();
  await page(3);
  await loaded();
  assert.ok(await disabled(next));
  await shot('history-page-three');
  await visibleClick(prev);
  await page(2);
  await advance();
  await page(3);
  await buttonText(nav+' button','First page');
  await page(1);
  historyScenario.expired=true;
  await advance();
  await browser.ready('return document.querySelector(".history-workspace").textContent.includes("The previous page position expired.");');
  await page(1);
  historyScenario.expired=false;
  historyScenario.delay=true;
  await advance();
  await page(2);
  await input('.history-search input','new query');
  await buttonText('.history-filter-actions button','Apply filters');
  await page(1);
  await loaded();
  await wait(650);
  assert.ok(await disabled(next));
  historyScenario.delay=false;
  await buttonText('.history-filter-actions button','Reset');
  await buttonText('.history-tabs button','Version history');
  await page(1);
  await advance();
  await page(2);
  await loaded();
  await visibleClick(prev);
  await page(1);
  await shot('history-versions-pager');
  await navigate('/dashboard/history?history=publication&tab=activity','.history-publication-scope');
  await page(1);
  await advance();
  await page(2);
  await buttonText('.history-tabs button','Version history');
  await page(1);
  await advance();
  await page(2);
  await loaded();
  await shot('publication-history-pager');
  historyScenario.denied=true;
  await advance();
  await browser.ready('return document.querySelector(".history-workspace").textContent.includes("This session cannot access the history.");');
  assert.ok(await browser.exec('return !document.querySelector("nav.history-pagination")&&!document.querySelector(".history-workspace ol li");'));
  historyScenario.denied=false;
  await navigate('/account','.account-security');
  await buttonText('.account-security button','Sign out');
  await browser.ready('return location.pathname==="/login";');
  await login('b');
  await navigate('/dashboard/history','.history-workspace');
  await page(1);
  const contents=await browser.exec('return document.querySelector(".history-workspace ol")?.textContent;');
  assert.match(contents,/Skills/);
  assert.doesNotMatch(contents,/Projects/);
  assert.ok(await disabled(next));
  await shot('history-owner-switch');
  assert.ok(historyScenario.calls.some(item=>item.cursor==='12'&&item.view==='activity'));
  assert.ok(historyScenario.calls.some(item=>item.section==='publication'&&item.view==='versions'&&item.cursor==='6'));
  assert.ok(historyScenario.calls.some(item=>item.search==='new query'&&!item.cursor));
  assert.ok(historyScenario.calls.some(item=>!item.alice&&!item.cursor));
}

async function hotfix02Tools(){
  await uiLanguage('en');
  await navigate('/dashboard/history','.history-workspace');
  const nav='nav.history-pagination';
  const next=nav+' button:nth-of-type(2)';
  const prev=nav+' button:nth-of-type(1)';
  const page=n=>browser.ready('return document.querySelector(arguments[0]+" [role=status]")?.textContent==="Page "+arguments[1];',nav,n);
  await page(1);
  await visibleClick(next);
  await page(2);
  await visibleClick(prev);
  await page(1);
  await visibleClick(next);
  await page(2);
  await shot('history-pagination-page-two');
  await buttonText('.history-filter-actions button','Apply filters');
  await page(1);
  await buttonText('.history-tabs button','Version history');
  await page(1);
  await buttonText('.history-tabs button','Change log');
  const row='.history-row';
  await visibleClick(row);
  await browser.ready('return !!document.querySelector(".history-dialog[open]");');
  await browser.native.escape();
  await browser.ready('return document.activeElement.matches(arguments[0]);',row);
  const outline=selector=>browser.exec('return getComputedStyle(document.querySelector(arguments[0])).outlineColor;',selector);
  await visibleClick(row);
  await visibleClick('.history-dialog > header button');
  await browser.ready('return document.activeElement.matches(arguments[0]);',row);
  assert.equal(await outline(row),'rgba(0, 0, 0, 0)');
  await visibleClick(row);
  await browser.native.escape();
  await browser.ready('return document.activeElement.matches(arguments[0])&&document.activeElement.matches(":focus-visible");',row);
  assert.notEqual(await outline(row),'rgba(0, 0, 0, 0)');
  await browser.native.tab();
  await browser.ready('return document.activeElement.matches(":focus-visible");');
  await browser.native.shiftTab();
  await browser.ready('return document.activeElement.matches(":focus-visible");');
  await shot('history-keyboard-focus');

  await navigate('/dashboard/files','.media-directory');
  await browser.attach('Add PDF file',await fixturePdf(false,'Synthetic local PDF'),'local-hotfix-check.pdf','application/pdf');
  await browser.ready('return document.querySelector(".media-file-list")?.textContent.includes("local-hotfix-check.pdf");');
  assert.deepEqual(await browser.exec(`const pdf=[...document.querySelectorAll('.media-file-list li')].find(e=>e.textContent.includes('local-hotfix-check.pdf'));
    return {sample:!!document.querySelector('#share-sample-files'),first:pdf.querySelector('button')?.textContent.trim(),
      disabled:!!pdf.querySelector('button[aria-describedby=local-pdf-share-state]:disabled'),links:pdf.querySelectorAll('a[href*="/dashboard/shares"]').length};`),
    {sample:false,first:'Share',disabled:true,links:0});
  await shot('local-pdf-closed-share');
  await navigate('/dashboard/shares','.pdf-share-owner');
  await buttonText('.pdf-share-owner button','New share');
  await browser.ready('return [...document.querySelector("#share-file")?.options??[]].some(option=>option.textContent.includes("resume-sample-en.pdf"));');
  await shot('standalone-share-samples');

  await navigate('/dashboard/ai','.s412-ai');
  await buttonText('.s412-ai-choices button','Generate');
  await browser.ready('return !!document.querySelector(".s412-ai-extra summary");');
  await browser.native.pointerClick('.s412-ai-extra summary');
  assert.equal(await browser.exec('return document.querySelectorAll(".s412-ai-extra-fields textarea").length;'),4);
  await buttonText('.s412-ai-actions button','Review suggestion');
  await browser.ready('return !!document.querySelector(".s412-ai-result textarea")?.value;');
  assert.equal(await browser.exec('return !!document.querySelector(".s412-ai-change-notes");'),false);
  await shot('ai-standalone-facts-and-result');
}
async function hotfixPdf(){
  await uiLanguage('zh');
  await navigate('/dashboard/files','.media-workspace');
  const section='section[data-media-slot="pdf-zh"]';
  await browser.ready('return !!document.querySelector(arguments[0]+" input[type=file]:not([disabled])");',section);
  const pair=await browser.exec(`const field=document.querySelector(arguments[0]+' input[type=file]');
    if(!field)return null;
    field.setAttribute('data-hotfix-pdf','');
    field.previousElementSibling.setAttribute('data-hotfix-chooser','');
    return ['button[data-hotfix-chooser]','input[data-hotfix-pdf]'];`,section);
  assert.ok(pair,'Local PDF chooser is missing');
  assert.ok(process.env.S4_HOTFIX_LOCAL_PDF,'No approved diagnostic file path');
  await browser.native.fileFromDisk(...pair,process.env.S4_HOTFIX_LOCAL_PDF);
  await browser.ready('return !!document.querySelector(arguments[0]+\' button[aria-label^="查看 PDF"]\');',section);
  await visibleClick(section+' button[aria-label^="查看 PDF"]');
  await browser.ready('return document.querySelector(".local-pdf-page")?.textContent==="1 / 2" && !!document.querySelector(".local-pdf-dialog canvas")?.width;');
  assert.equal(authority.editor.writes,0);
  assert.equal(authority.events.length,0);
  console.log(JSON.stringify({result:'PASS',browser:browser.native.info,source:'approved local diagnostic copy',pages:2,fileWrites:0,aiRequests:0,screenshots:0}));
}
async function hotfixOverview(){
  for(const [width,language] of [[1440,'en'],[390,'zh']]){
    await browser.native.viewport({width,height:900});
    await navigate('/dashboard','.dashboard-overview-intro');
    await uiLanguage(language);
    const overview=await browser.exec(`const status=document.querySelector('.dashboard-overview-status');
      const box=status.getBoundingClientRect(), row=status.querySelector('section').getBoundingClientRect();
      return {count:status.children.length,full:Math.abs(box.width-row.width)<=1,
        edit:!!document.querySelector('.dashboard-overview-intro a[href="/dashboard/editor#profile"]'),
        tools:document.querySelectorAll('.dashboard-tool-shortcuts a').length,
        overflow:document.documentElement.scrollWidth>innerWidth};`);
    assert.deepEqual(overview,{count:1,full:true,edit:true,tools:6,overflow:false});
    await shot('overview-'+width+'-'+language);
    await navigate('/dashboard/website','.website-management');
    const website=await browser.exec(`const controls=[...document.querySelectorAll('.website-management .dashboard-action-secondary')];
      return {count:controls.length,styles:controls.map(item=>{const s=getComputedStyle(item);return [s.backgroundColor,s.borderTopColor];}),
        rules:[...document.querySelectorAll('.website-address dl>div')].map(item=>getComputedStyle(item).borderBottomWidth)};`);
    assert.equal(website.count,3);
    assert.equal(website.styles[0][0],'rgb(255, 255, 255)');
    assert.deepEqual(website.styles,Array.from({length:3},()=>website.styles[0]));
    assert.ok(website.rules.every(value=>value==='0px'));
    await shot('website-'+width+'-'+language);
  }
  await browser.native.viewport({width:1440,height:900});
}
async function checkTools(){
  await uiLanguage('en');
  await navigate('/dashboard/ai','.s412-ai');
  if(stage==='hotfix-tools')await hotfixMenus();
  const left='.s412-ai-main-field textarea';
  const right='.s412-ai-result textarea';
  const alignment=`const [a,b]=[arguments[0],arguments[1]].map(s=>document.querySelector(s).getBoundingClientRect());
    return {top:a.top-b.top,height:a.height-b.height};`;
  for(const mode of ['Refine','Generate','Translate']){
    await buttonText('.s412-ai-choices button',mode);
    await browser.ready('return !!document.querySelector(".s412-ai-empty p");');
    const empty=await browser.exec(alignment,left,'.s412-ai-empty p');
    assert.ok(Math.abs(empty.top)<1&&Math.abs(empty.height)<1,JSON.stringify({mode,empty}));
    if(mode==='Generate'){
      await browser.native.pointerClick('.s412-ai-extra summary');
      assert.equal(await browser.exec('return document.querySelectorAll(".s412-ai-extra-fields textarea").length;'),4);
      assert.ok(Math.abs((await browser.exec(alignment,left,'.s412-ai-empty p')).top)<1);
      await shot('ai-generate-facts');
      await browser.native.pointerClick('.s412-ai-extra summary');
    }
    await buttonText('.s412-ai-actions button','Review suggestion');
    await browser.ready('return !!document.querySelector(".s412-ai-result textarea")?.value;');
    const ready=await browser.exec(alignment,left,right);
    assert.ok(Math.abs(ready.top)<1&&Math.abs(ready.height)<1,JSON.stringify({mode,ready}));
    if(stage==='hotfix-tools'){
      const actions=await browser.exec(alignment,'.s412-ai-submit button','.s412-ai-result-actions button');
      assert.ok(Math.abs(actions.top)<1,JSON.stringify({mode,actions}));
      assert.equal(await browser.exec('return document.querySelector(".s412-ai-change-notes")?.open??false;'),false);
    }
    await shot('ai-'+mode.toLowerCase());
  }
  await browser.native.viewport({width:390,height:844});
  await browser.ready('return innerWidth<500;');
  assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
  assert.ok((await browser.exec(alignment,left,right)).top<0);
  await shot('ai-390');
  await browser.native.viewport({width:1440,height:900});
  await editorSection('introduction','.editor-introduction .editor-ai summary');
  const intro='.editor-introduction textarea[data-edit-locale=en]';
  await input(intro,'Existing English text for review. '.repeat(85));
  await visibleClick(intro);
  await visibleClick('.editor-introduction .editor-ai summary');
  await buttonText('.editor-ai-options button','Translate to English');
  const dialog='.s412-ai-dialog[open]';
  await browser.ready('return !!document.querySelector(".s412-ai-task[data-editor-stage=input]");');
  assert.equal(await browser.exec('return !!document.querySelector(".s412-ai-result");'),false);
  await shot('ai-dialog-input');
  await buttonText(dialog+' button','Review suggestion');
  await browser.ready('return !!document.querySelector(".s412-ai-task[data-editor-stage=result]");');
  assert.equal(await browser.exec('return !!document.querySelector(".s412-ai-dialog .s412-ai-inputs");'),false);
  assert.equal(await browser.exec('return document.querySelector(".s412-ai-comparison").textContent.includes("Existing English text");'),true);
  await shot('ai-dialog-result');
  await browser.native.viewport({width:390,height:480});
  await browser.ready('return innerWidth<500;');
  const scrolled=await browser.exec(`const box=document.querySelector('.s412-ai-dialog');
    const body=box.querySelector('.s412-ai-body'),heading=box.querySelector('header'),footer=box.querySelector('footer');
    const before=[heading.getBoundingClientRect().top,footer.getBoundingClientRect().bottom];
    body.scrollTop=body.scrollHeight;
    return {before,after:[heading.getBoundingClientRect().top,footer.getBoundingClientRect().bottom],scroll:body.scrollTop,height:innerHeight};`);
  assert.deepEqual(scrolled.before,scrolled.after);
  assert.ok(scrolled.scroll>0&&scrolled.before[0]>=0&&scrolled.before[1]<=scrolled.height,JSON.stringify(scrolled));
  await shot('ai-dialog-result-390');
  await buttonText(dialog+' button','Back to input');
  await browser.ready('return !!document.querySelector(".s412-ai-task[data-editor-stage=input]");');
  await browser.native.escape();
  await browser.ready('return document.activeElement.matches(".editor-introduction .editor-ai summary");');
  await browser.native.viewport({width:1440,height:900});
  await navigate('/dashboard/history','.history-filters');
  const dateTrigger='.history-filter-menu .media-menu-trigger[aria-label="Date (Beijing time)"]';
  await browser.ready('return !!document.querySelector(arguments[0]);',dateTrigger);
  await browser.native.pointerClick(dateTrigger);
  await buttonText('.media-action-panel button','Custom range');
  const from='.history-date-range label:first-of-type input';
  const through='.history-date-range label:last-of-type input';
  if(stage==='hotfix-tools'){
    await shot('history-dates-empty');
    await visibleClick(from);
    await shot('history-dates-empty-focused');
  }
  await input(from,'2026-06-19');
  await input(through,'2026-06-18');
  await browser.ready('return document.querySelector(".history-filter-actions button[type=submit]")?.disabled===true;');
  await input(through,'2026-06-19');
  await browser.ready('return document.querySelector(".history-filter-actions button[type=submit]")?.disabled===false;');
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
    await browser.native.viewport(viewport);
    const fields=await browser.exec(alignment,from,through);
    assert.deepEqual(fields,{top:0,height:0});
    assert.equal(await browser.exec('return document.documentElement.scrollWidth<=innerWidth;'),true);
    await shot('history-dates-'+viewport.width);
    if(stage==='hotfix-tools'&&viewport.width===1440){
      await visibleClick(through);
      await shot('history-dates-value-focused');
    }
  }
  await browser.native.viewport({width:1440,height:900});
  await navigate('/dashboard/editor?preview=publication','.publication-workspace');
  for(const mode of ['unpublished','published','pending-update','withdrawn']){
    await browser.native.pointerClick('[data-publication-scenario="'+mode+'"]');
    await browser.ready('return document.querySelector(arguments[0]).getAttribute("aria-pressed")==="true";','[data-publication-scenario="'+mode+'"]');
    const style=await browser.exec(`const item=document.querySelector('.publication-scenario[aria-pressed="true"]');
      return {background:getComputedStyle(item).backgroundColor,groupBorder:getComputedStyle(item.parentElement).borderTopWidth,
        itemBorder:getComputedStyle(item).borderTopColor};`);
    assert.deepEqual(style,{background:'rgb(234, 241, 236)',groupBorder:'0px',itemBorder:'rgba(0, 0, 0, 0)'});
    await shot('publication-'+mode);
  }
  assert.equal(authority.editor.writes,0);
  assert.equal(authority.events.length,0);
}

const previewPane='.site-preview-dialog .public-preview[data-full-site]';
const previewGeometry=`
  const pane=document.querySelector(arguments[0]);
  const nav=pane.querySelector('.public-nav-divider').getBoundingClientRect();
  const scale=pane.getBoundingClientRect().width/pane.offsetWidth;
  const canvasScale=Number(getComputedStyle(pane).getPropertyValue('--public-canvas-scale'))||1;
  const visible=[...pane.querySelectorAll('.public-section:not([hidden]),.public-contact')];
  const dividers=visible.map(section=>{
    const r=section.getBoundingClientRect();
    return {section:section.dataset.siteSection,left:(r.left-nav.left)/(scale*canvasScale),
      right:(r.right-nav.right)/(scale*canvasScale)};
  });
  const section=arguments[1]&&pane.querySelector('[data-site-section="'+arguments[1]+'"]');
  const distance=section?(section.getBoundingClientRect().top-nav.top)/scale:null;
  return {scale,canvasScale,layout:pane.dataset.siteLayout,dividers,distance,scroll:pane.scrollTop,
    width:pane.offsetWidth,height:pane.offsetHeight,language:pane.lang};
`;
async function previewClick(pane,section){
  const selector=pane+' [data-preview-nav="'+section+'"]';
  await browser.exec('document.querySelector(arguments[0]).scrollIntoView({block:"nearest",inline:"nearest"});',selector);
  await browser.native.pointerClick(selector);
}
async function previewCondition(pane,section){
  try{
    await browser.ready('const m=(function(){'+previewGeometry+'}).apply(null,arguments);'+
      'return arguments[1]==="profile"?m.scroll===0:Math.abs(m.distance)<=1.01;',pane,section);
  }catch(error){
    throw Error(section+' did not align: '+JSON.stringify(await browser.exec(previewGeometry,pane,section)),{cause:error});
  }
  const measured=await browser.exec(previewGeometry,pane,section);
  for(const rule of measured.dividers){
    assert.ok(Math.abs(rule.left)<=1.01&&Math.abs(rule.right)<=1.01,JSON.stringify({section,rule,measured}));
  }
  return measured;
}
async function checkPreview(){
  await uiLanguage('en');
  // The editor's own follow behavior remains distinct from a website button click.
  const split='.editor-preview .public-preview';
  await navigate('/dashboard/editor#education',split);
  await browser.ready('return document.querySelector(arguments[0])?.scrollTop>0;',split);
  const editorRules=await browser.exec(previewGeometry,split);
  assert.ok(editorRules.dividers.every(rule=>Math.abs(rule.left)<=1.01&&Math.abs(rule.right)<=1.01),JSON.stringify(editorRules));
  await shot('split-education');
  await navigate('/dashboard/editor?preview=1',previewPane);
  const dialog='.site-preview-dialog[open]';
  assert.deepEqual(await browser.exec(`return [arguments[0],'.site-preview-frame'].map(
    selector=>getComputedStyle(document.querySelector(selector)).boxShadow);`,dialog),['none','none']);
  const choose=(label,value)=>input(dialog+' select[aria-label="'+label+'"]',value);
  const records=[];
  const scenarios=[
    {name:'desktop-zh-100',device:'desktop',zoom:'100',lang:'zh',outer:[1440,900]},
    {name:'desktop-en-85',device:'desktop',zoom:'85',lang:'en',outer:[1440,900]},
    {name:'desktop-fit',device:'desktop',zoom:'fit',lang:'zh',outer:[1140,700]},
    {name:'laptop-zh-85',device:'laptop',zoom:'85',lang:'zh',outer:[1370,900]},
    {name:'tablet-en-fit',device:'tablet',zoom:'fit',lang:'en',outer:[1370,900]},
    {name:'tablet-landscape-zh-85',device:'tablet',zoom:'85',lang:'zh',outer:[1370,900],swap:true},
    {name:'phone-zh-100',device:'mobile',zoom:'100',lang:'zh',outer:[800,900]},
    {name:'phone-en-85',device:'mobile',zoom:'85',lang:'en',outer:[390,844]},
    {name:'custom-en-fit',device:'desktop',zoom:'fit',lang:'en',outer:[1200,800],custom:[694,718]},
  ];
  for(const scenario of scenarios){
    await browser.native.viewport({width:scenario.outer[0],height:scenario.outer[1]});
    await choose('Device',scenario.device);
    if(scenario.swap)await browser.native.pointerClick('.site-preview-swap');
    if(scenario.custom){
      for(const [name,value] of [['Width',scenario.custom[0]],['Height',scenario.custom[1]]]){
        const selector=dialog+' input[aria-label="'+name+'"]';
        await browser.exec('document.querySelector(arguments[0]).focus();',selector);
        await input(selector,String(value));
        await browser.exec('document.querySelector(arguments[0]).blur();',selector);
      }
    }
    await choose('Zoom',scenario.zoom);
    await choose('Content language',scenario.lang);
    await browser.ready('return document.querySelector(arguments[0])?.lang===arguments[1];',previewPane,scenario.lang==='zh'?'zh-CN':'en');
    if(scenario.name==='desktop-fit'){
      // Safari's requested window height includes browser chrome; use actual scale.
      const {scale}=await browser.exec(previewGeometry,previewPane);
      const height=scenario.outer[1]+Math.round((.57-scale)*900);
      await browser.native.viewport({width:scenario.outer[0],height});
      await browser.ready('const m=(function(){'+previewGeometry+'}).apply(null,arguments);return m.scale>.54&&m.scale<.60;',previewPane);
    }
    const keys=await browser.exec('return [...document.querySelectorAll(arguments[0]+" [data-preview-nav]")].map(element=>element.dataset.previewNav);',previewPane);
    assert.deepEqual(keys,['profile','experience','projects','skills','awards','contact']);
    for(const key of keys){
      await previewClick(previewPane,key);
      const measured=await previewCondition(previewPane,key);
      records.push({scenario:scenario.name,key,...measured});
      if(scenario.name==='desktop-zh-100'||scenario.name==='phone-en-85'||key==='projects')
        await shot(scenario.name+'-'+key);
    }
  }
  const desktopFit=records.find(row=>row.scenario==='desktop-fit').scale;
  assert.ok(desktopFit>.54&&desktopFit<.60,String(desktopFit));
  await browser.exec(`const pane=document.querySelector(arguments[0]);
    for(const key of ['experience','awards','projects'])pane.querySelector('[data-preview-nav="'+key+'"]').click();`,previewPane);
  await previewCondition(previewPane,'projects');
  await browser.native.pointerClick(previewPane+' .public-nav-language');
  await browser.ready('return document.querySelector(arguments[0])?.lang==="zh-CN";',previewPane);
  await previewCondition(previewPane,'projects');
  await browser.native.pointerClick('.site-preview-appearance-toggle');
  const option=(value)=>browser.native.pointerClick('.site-preview-settings label:has(input[value="'+value+'"]) > span');
  await option('reading');
  await browser.ready('return document.querySelector(arguments[0]).dataset.previewFont==="reading";',previewPane);
  await option('evergreen');
  await option('compact');
  await browser.native.pointerClick('.site-preview-visibility label:has(input[value="awards"])');
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]+" [data-preview-nav=awards]");',previewPane),false);
  await browser.native.pointerClick('.site-preview-example');
  await previewClick(previewPane,'contact');
  records.push({scenario:'empty-hidden-contact',key:'contact',...await previewCondition(previewPane,'contact')});
  await browser.native.pointerClick('.site-preview-picker:has(.site-preview-type-sample) label:has(input[value=custom]) > span');
  await choose('Chinese text','kai');
  await choose('English text','times');
  await choose('Name and headings','serif');
  const fonts=`const pane=document.querySelector(arguments[0]);return {body:getComputedStyle(pane).fontFamily,
    title:getComputedStyle(pane.querySelector('h1')).fontFamily};`;
  assert.match((await browser.exec(fonts,previewPane)).body,/Kaiti SC/);
  await shot('custom-fonts-zh');
  await choose('Content language','en');
  const english=await browser.exec(fonts,previewPane);
  assert.match(english.body,/Times New Roman/);
  assert.match(english.title,/Georgia/);
  await shot('custom-fonts-en');
  await browser.native.escape();
  await browser.ready('return !document.querySelector(".site-preview-dialog[open]");');
  await browser.native.pointerClick('.dashboard-sidebar nav a[href="/dashboard"]');
  await browser.ready('return location.pathname==="/dashboard"&&!!document.querySelector(".dashboard-overview-intro");');
  await browser.native.pointerClick('.dashboard-sidebar a[href="/dashboard/editor?preview=appearance"]');
  await browser.ready('return !!document.querySelector(".site-preview-dialog[data-preview-panel=appearance][open]");');
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).value;',dialog+' select[aria-label="English text"]'),'times');
  await buttonText('.site-preview-custom-fonts button','Restore default fonts');
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).dataset.previewFont;',previewPane),'default');
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).dataset.previewPalette;',previewPane),'evergreen');
  await buttonText('.site-preview-settings > button','Restore default appearance');
  assert.deepEqual(await browser.exec(`const p=document.querySelector(arguments[0]);return [p.dataset.previewFont,p.dataset.previewPalette,
    p.dataset.previewLayout,!!p.querySelector('[data-preview-nav=awards]')];`,previewPane),['default','default','default',true]);
  await shot('restore-appearance');
  await browser.native.escape();
  assert.equal(authority.events.length,0);
  assert.equal(authority.editor.writes,0);
  writeFileSync(join(evidence,kind+'-geometry.json'),JSON.stringify({editorRules,records,english},null,2)+'\n',{mode:0o600});
}

async function checkFinalWorkspace(){
  const screensByRoute=[
    ['overview','/dashboard','.dashboard-overview-intro h1'],
    ['website','/dashboard/website','.website-management h2'],
    ...['profile','introduction','education','experience','projects','skills','awards','contact','links','site-text']
      .map(module=>[module,'/dashboard/editor#'+module,'.editor-pane']),
    ['files','/dashboard/files','.dashboard-main h1'],
    ['shares','/dashboard/shares','.dashboard-main h1'],
    ['history','/dashboard/history','.history-workspace h1'],
    ['ai','/dashboard/ai','.s412-ai-heading h1'],
    ['publication','/dashboard/editor?preview=publication','.publication-workspace-heading h1'],
    ['settings','/dashboard/editor?preview=appearance','.site-preview-dialog[data-preview-panel=appearance][open]'],
    ['preview','/dashboard/editor?preview=1',previewPane],
    ['account','/account','.account-security'],
    ['password','/change-password','.account-form'],
  ];
  const measured=[];
  for(const [language,width,height] of [['zh',1440,900],['en',390,844]]){
    await browser.native.viewport({width,height});
    await navigate('/dashboard','.dashboard-overview-intro h1');
    await uiLanguage(language);
    for(const [key,path,selector] of screensByRoute){
      await navigate(path,selector);
      if(stage==='visual-parity'&&key==='files'){
        await browser.ready('return !!document.querySelector(".media-directory")&&!document.querySelector(".media-workspace [role=status]");');
      }
      if(stage==='visual-parity'&&selector==='.editor-pane'){
        await browser.ready('return document.querySelector(".editor-pane")?.dataset.mode===arguments[0];',width===1440?'split':'edit');
        if(['profile','projects','site-text'].includes(key)){
          await browser.ready('return !!document.querySelector(".editor-pane .media-session > .media-local-note:not([role=status])");');
        }
      }
      await browser.ready('return document.querySelector(".ui-locale-switch button[aria-pressed=true]")?.textContent===arguments[0];',language==='zh'?'中文':'English');
      const page=await browser.exec(`const content=document.querySelector(arguments[0]);
        const style=el=>{if(!el)return null;const r=el.getBoundingClientRect(), c=getComputedStyle(el);
          return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),
            size:c.fontSize,font:c.fontFamily,color:c.color,padding:c.padding,gap:c.gap};};
        const heading=content.matches('h1,h2')?content:content.querySelector('h1,h2');
        const privacy=[...document.querySelectorAll('.dashboard-sidebar nav a,.dashboard-sidebar nav [aria-disabled]')]
          .find(el=>/求职与隐私|Career & privacy/.test(el.textContent));
        return {key:arguments[1],viewport:innerWidth,dpr:devicePixelRatio,pageWidth:document.documentElement.scrollWidth,
          title:heading?.textContent??content.getAttribute('aria-label'),content:style(content),heading:style(heading),
          sidebar:style(document.querySelector('.dashboard-sidebar')),header:style(document.querySelector('.dashboard-header')),
          privacy:privacy&&{tag:privacy.tagName,href:privacy.getAttribute('href'),disabled:privacy.getAttribute('aria-disabled')}};`,selector,key);
      assert.ok(page.pageWidth<=page.viewport+1,JSON.stringify(page));
      measured.push({language,...page});
      if(stage==='visual-parity'||['overview','website','files','shares','account','settings','preview'].includes(key))await shot(key+'-'+language+'-'+width);
    }
  }
  if(stage==='visual-parity'){
    writeFileSync(join(evidence,kind+'-routes.json'),JSON.stringify(measured,null,2)+'\n',{mode:0o600});
    return;
  }
  await navigate('/dashboard','.dashboard-overview-intro h1');
  await browser.native.pointerClick('.dashboard-menu-toggle');
  await browser.ready('return !document.querySelector(".dashboard-mobile-navigation")?.hidden;');
  await browser.native.tab();
  await browser.native.escape();
  await browser.ready('return document.querySelector(".dashboard-mobile-navigation")?.hidden&&document.activeElement.matches(".dashboard-menu-toggle");');
  await shot('mobile-navigation');

  await browser.native.viewport({width:1280,height:820});
  await editorSection('profile','[data-edit-field="name"][data-edit-locale=zh]');
  const name='[data-edit-field="name"][data-edit-locale=zh]';
  await input(name,'仅用于验收的甲账号草稿');
  await uiLanguage('zh');
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).value;',name),'仅用于验收的甲账号草稿');
  await browser.native.pointerClick('.dashboard-sidebar nav a[href="/dashboard"]');
  await browser.ready('return document.querySelector(".dashboard-overview-status")?.textContent.includes("有未保存的修改");');
  await browser.exec('history.back();');
  await browser.ready('return location.hash==="#profile"&&document.querySelector(arguments[0])?.value===arguments[1];',name,'仅用于验收的甲账号草稿');
  await browser.exec('history.forward();');
  await browser.ready('return location.pathname==="/dashboard"&&!!document.querySelector(".dashboard-overview-intro");');
  await visibleClick('.dashboard-sidebar a[href="/dashboard/editor?preview=appearance"]');
  await browser.ready('return !!document.querySelector(".site-preview-dialog[open]");');
  await browser.native.pointerClick('.site-preview-picker:has(.site-preview-type-sample) label:has(input[value=custom]) > span');
  await browser.native.escape();
  await browser.ready('return !document.querySelector(".site-preview-dialog[open]");');
  await visibleClick('.dashboard-sidebar nav a[href="/account"]');
  await browser.ready('return !!document.querySelector(".account-security");');
  await buttonText('.account-security button','退出登录');
  await browser.ready('return location.pathname==="/login";');
  await login('b');
  await editorSection('profile',name);
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).value;',name),'');
  await browser.native.pointerClick('.dashboard-header .dashboard-preview-button');
  await browser.ready('return !!document.querySelector(arguments[0]);',previewPane);
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).dataset.previewFont;',previewPane),'default');
  await browser.native.escape();
  assert.equal(authority.editor.writes,0);
  assert.equal(authority.events.length,0);
  writeFileSync(join(evidence,kind+'-routes.json'),JSON.stringify(measured,null,2)+'\n',{mode:0o600});
}
async function finalProjectLinks(){
  const rows='.editor-pane .record-list > li';
  const first=rows+':first-child';
  const second=rows+':nth-child(2)';
  const field=(key,lang)=>'[data-edit-field="'+key+'"][data-edit-locale="'+lang+'"]';
  const linkText=lang=>'.editor-pane '+field('kaggleLabel',lang);
  const url=field('shared:href','shared');
  const absent=()=>browser.exec('return document.querySelectorAll(arguments[0]).length===0;',linkText('zh'));
  const value=(selector,expected)=>browser.ready('return document.querySelector(arguments[0])?.value===arguments[1];',selector,expected);
  const zh='完整项目资料',en='Project details';
  const write=async(selector,content)=>{
    await visibleClick(selector);
    await browser.native.typeKeys(content);
    await value(selector,content);
  };
  const liveLinks=async(language,label,count)=>{
    await visibleClick(linkText(language));
    await browser.ready(`
      const preview=document.querySelector('.editor-preview .public-preview');
      const links=[...preview.querySelectorAll('[data-preview-project-url] [data-preview-value=kaggleLabel]')];
      return preview.lang===arguments[0]&&links.length===arguments[2]&&links.every(link=>link.textContent===arguments[1]);`,
      language==='zh'?'zh-CN':'en',label,count);
  };
  const layout=async()=>{
    const geometry=await browser.exec(`
      const a=document.querySelector(arguments[0]);
      const get=(key,lang)=>a.querySelector('[data-edit-field="'+key+'"][data-edit-locale="'+lang+'"]');
      const rect=e=>{const {x,y,width}=e.getBoundingClientRect();return {x,y,width};};
      const link=get('shared:href','shared'), zh=get('kaggleLabel','zh'), en=get('kaggleLabel','en');
      return {label:link.labels[0]?.textContent, hiddenLabel:link.labels[0]?.closest('.dashboard-visually-hidden')!==null,
        visibleLabels:link.closest('.editor-shared-url-matrix').querySelectorAll('.editor-matrix-label').length,
        zh:rect(zh),en:rect(en),pZh:rect(get('period','zh')),pEn:rect(get('period','en')),
        ordered: Boolean(link.compareDocumentPosition(zh)&Node.DOCUMENT_POSITION_FOLLOWING) &&
          Boolean(zh.compareDocumentPosition(get('description','zh'))&Node.DOCUMENT_POSITION_FOLLOWING),
        overflow:document.documentElement.scrollWidth>innerWidth};`,first);
    assert.ok(geometry.label&&geometry.hiddenLabel&&geometry.visibleLabels===1&&geometry.ordered&&!geometry.overflow,JSON.stringify(geometry));
    assert.ok(geometry.zh.x<geometry.en.x&&Math.abs(geometry.zh.y-geometry.en.y)<1.1,JSON.stringify(geometry));
    for(const [pair,period] of [[geometry.zh,geometry.pZh],[geometry.en,geometry.pEn]]){
      assert.ok(Math.abs(pair.x-period.x)<1.1&&Math.abs(pair.width-period.width)<1.1&&pair.y>period.y,JSON.stringify(geometry));
    }
  };
  await uiLanguage('zh');
  await editorSection('projects','.editor-records>.record-add');
  assert.equal(await absent(),true);
  await add();
  await write(first+' '+url,firstUrl);
  await write(linkText('zh'),zh);
  await write(linkText('en'),en);
  await liveLinks('zh',zh,1);
  await liveLinks('en',en,1);
  await layout();
  await shot('project-links-zh-desktop');
  await uiLanguage('en');
  await browser.native.viewport({width:390,height:844});
  await layout();
  await visibleClick(linkText('en'));
  await shot('project-links-en-mobile');
  await browser.native.viewport({width:1440,height:900});
  await add();
  await write(second+' '+url,secondUrl);
  assert.equal(await absent(),true);
  const moved=await browser.exec('return document.querySelector(arguments[0]).dataset.entryId;',second);
  await visibleClick(second+' .record-actions button:first-child');
  assert.equal(await browser.exec('return document.querySelector(arguments[0]).dataset.entryId;',first),moved);
  await value(linkText('zh'),zh);
  await value(linkText('en'),en);
  await value(first+' '+url,secondUrl);
  await liveLinks('zh',zh,2);
  await liveLinks('en',en,2);
  for(let remaining=1;remaining>=0;remaining--){
    await visibleClick(first+' .record-delete');
    const confirm='dialog.editor-record-delete-dialog[open] .media-delete-confirm';
    await browser.ready('return !!document.querySelector(arguments[0]);',confirm);
    await browser.native.pointerClick(confirm);
    await browser.ready('return document.querySelectorAll(arguments[0]).length===arguments[1];',rows,remaining);
  }
  assert.equal(await absent(),true);
  await add();
  await value(linkText('zh'),zh);
  await value(linkText('en'),en);
  await buttonText('.editor-actions button','Undo changes');
  assert.equal(await absent(),true);
  await add();
  await value(linkText('zh'),'');
  await value(linkText('en'),'');
  assert.equal(await browser.exec('return document.querySelector(".editor-save").disabled;'),true);
  assert.equal(authority.editor.writes,0);
  assert.equal(authority.events.length,0);
}
try {
  if(kind==='safari'){
    driverPort=await freeLocalPort();
    driver=startS49Child('/usr/bin/safaridriver',['--port',String(driverPort)],{cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(evidence,'safari-driver-'+process.pid+'.log')});
    for(let i=0;i<60&&await localSocketClosed({host:'127.0.0.1',port:driverPort});i++)await wait(100);
  }
  local=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime({bindings}){
      const origin=isolated?bindings.USERS_APP_ORIGIN:referenceOrigin;
      const textSeed=isolated?sites=>[...sites.values()].flatMap(({id,record},index)=>[
        {siteId:id,section:'projects',revision:1,content:{entries:[{id:record,position:0,translations:{
          zh:{title:'合成项目',href:firstUrl},en:{title:'Synthetic project',...(index===0?{href:secondUrl}:{})}},methods:stage==='hotfix-editor'?{zh:[{id:legacyIds[0],position:0,value:'早期方法甲'},{id:legacyIds[1],position:1,value:'早期方法乙'}],en:[{id:legacyIds[2],position:0,value:'Independent legacy method'}]}:{zh:[],en:[]}}]}},
        ...(stage==='hotfix-editor'?[{siteId:id,section:'awards',revision:1,content:{entries:[{id:crypto.randomUUID(),position:0,translations:{zh:{name:'合成奖项',year:'2024 · 夏'},en:{name:'Sample Award',year:'2023–24'}}}]}}]:[]),
        {siteId:id,section:'links',revision:1,content:{...emptyLinks,translations:{zh:{linkedInHref:firstUrl},
          ...(index===0?{en:{linkedInHref:secondUrl}}:{})}}},
      ]):undefined;
      const fixture=aiFixture({origin,production:!isolated,withEditor:true,textSeed,history:stage==='hotfix02-history'?historyFixture:undefined,artifact});
      return {ready:fixture.then(f=>{authority=f;return f.mf.ready;}),dispose:async()=>{await (await fixture).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target),headers=new Headers(init.headers);
          if(headers.get('origin')===url.origin)headers.set('origin',origin);
          return (await fixture).mf.dispatchFetch(origin+url.pathname+url.search,{...init,headers});
        }};
    }});
  browser=await openS49Browser({kind,origin:local.origin,evidence,safariDriver:driverPort?'http://127.0.0.1:'+driverPort:undefined});
  await browser.native.viewport({width:1440,height:900});
  await login();
  if(stage==='hotfix02-history'){
    await hotfix02History();
  }else if(stage==='hotfix-final-project-links'){
    await finalProjectLinks();
  }else if(stage==='hotfix02-editor'){
    await hotfix02Editor();
  }else if(stage==='hotfix02-tools'){
    await hotfix02Tools();
  }else if(stage==='hotfix-pdf'){
    await hotfixPdf();
  }else if(stage==='hotfix-editor'){
    await hotfixEditor();
  }else if(stage==='editor'){
    await editLayout();
  }else if(stage==='hotfix-tools'){
    await hotfixOverview();
    await checkTools();
    await hotfixPreviewAndShares();
  }else if(stage==='tools'){
    await checkTools();
  }else if(stage==='preview'){
    await checkPreview();
  }else if(stage==='regression'||stage==='visual-parity'){
    await checkFinalWorkspace();
  }else{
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
