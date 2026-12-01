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
import {emptyLinks} from '../../lib/editor/site-links.ts';

const kind=process.argv[2],evidence=resolve(process.argv[3]),stage=process.argv[4]??'baseline';
assert.ok(['chrome','safari'].includes(kind));
assert.ok(['baseline','overview','editor','tools','preview','regression'].includes(stage));
mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'s4-ui-final-browser-'));
const referenceOrigin='https://admin.example-cv.com';
const screens=[];
const firstUrl='https://example.invalid/first';
const secondUrl='https://example.invalid/second';
let driver,driverPort,local,browser,authority;
const isolated=stage==='editor';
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
async function login(account='a'){
  await navigate('/login','input[name=email]');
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
async function uiLanguage(language){
  const selector='.ui-locale-switch button:nth-of-type('+(language==='zh'?1:2)+')';
  await browser.native.pointerClick(selector);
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
  const category='select[data-edit-field="shared:category"]';
  const school='.editor-pane [data-edit-field="title"]';
  await browser.ready('return !!document.querySelector(arguments[0]);',category);
  const schooling=await browser.exec('return [...document.querySelector(arguments[0]).options].slice(1).map(o=>o.value);',category);
  assert.deepEqual(schooling,['undergraduate','graduate','doctoral','summerSchool','custom']);
  for(const choice of schooling){
    await input(category,choice);
    assert.deepEqual(await browser.exec(`return [...document.querySelectorAll(arguments[0])].map(e=>[e.value,e.getAttribute('aria-label')]);`,school),
      [['','School / Institution · 中文'],['','School / Institution · English']]);
    if(choice==='summerSchool')assert.equal(await browser.exec('return document.querySelectorAll("[data-edit-field=courseTitle]").length;'),2);
    if(choice==='custom')assert.equal(await browser.exec('return document.querySelectorAll("[data-edit-field=customCategoryLabel]").length;'),2);
  }
  await input(category,'undergraduate');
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
  await input(school+'[data-edit-locale=en]','Example International Institute for Applied Sciences and Design');
  const rectangles=await browser.exec(`return Object.fromEntries(['title','program','period','grade'].map(name=>[name,
    [...document.querySelectorAll('[data-edit-field="'+name+'"]')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width];})]));`);
  for(const name of ['title','program']){
    const [zh,en]=rectangles[name];
    assert.ok(Math.abs(zh[0]-en[0])<1&&Math.abs(zh[2]-en[2])<1&&en[1]>zh[1],JSON.stringify(rectangles));
  }
  for(const name of ['period','grade']){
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
async function checkTools(){
  await uiLanguage('en');
  await navigate('/dashboard/ai','.s412-ai');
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
  await browser.native.pointerClick('.editor-introduction .editor-ai summary');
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
  const dateTrigger='.history-filter-menu .media-menu-trigger[aria-label="Date (UTC)"]';
  await browser.ready('return !!document.querySelector(arguments[0]);',dateTrigger);
  await browser.native.pointerClick(dateTrigger);
  await buttonText('.media-action-panel button','Custom range');
  const from='.history-date-range label:first-of-type input';
  const through='.history-date-range label:last-of-type input';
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
      await browser.ready('return document.querySelector(".ui-locale-switch button[aria-pressed=true]")?.textContent===arguments[0];',language==='zh'?'中文':'English');
      const page=await browser.exec(`const content=document.querySelector(arguments[0]);
        return {key:arguments[1],viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,
          heading:content.querySelector('h1,h2')?.textContent??content.getAttribute('aria-label')??content.textContent.trim().slice(0,60)};`,selector,key);
      assert.ok(page.pageWidth<=page.viewport+1,JSON.stringify(page));
      measured.push({language,...page});
      if(['overview','website','files','shares','account','settings','preview'].includes(key))await shot(key+'-'+language+'-'+width);
    }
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
          zh:{title:'合成项目',href:firstUrl},en:{title:'Synthetic project',...(index===0?{href:secondUrl}:{})}},methods:{zh:[],en:[]}}]}},
        {siteId:id,section:'links',revision:1,content:{...emptyLinks,translations:{zh:{linkedInHref:firstUrl},
          ...(index===0?{en:{linkedInHref:secondUrl}}:{})}}},
      ]):undefined;
      const fixture=aiFixture({origin,production:!isolated,withEditor:true,textSeed});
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
  if(stage==='editor'){
    await editLayout();
  }else if(stage==='tools'){
    await checkTools();
  }else if(stage==='preview'){
    await checkPreview();
  }else if(stage==='regression'){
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
