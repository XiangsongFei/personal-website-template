import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';

const rows='.editor-records > .record-list > li';
const addProject='.editor-records > button.record-add';
const run=process.env.S49_ACCEPTANCE_RUN??'r08';
const picture=run+' 城市地图.png';
const firstTitle={zh:'可访问性地图',en:'Accessibility Map'};
const renamedTitle={zh:'无障碍城市地图',en:'Accessible City Map'};
const otherTitle={zh:'另一项目',en:'Other Project'};
const avatarSlot='.media-slot[aria-label="头像"]';
const saved='return document.querySelector("dialog[open] [role=status]")?.textContent?.includes("已确认保存的私人草稿")';
const imageLoaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96)';

export async function setupJointPortrait(browser){
  const name=run+' 验收头像.png';
  await browser.click('.dashboard-nav-item[href="#profile"]');
  await browser.attach('上传头像',fixturePng,name,'image/png');
  await browser.selectFile(name,'avatar');
  await browser.ready(imageLoaded,name);
  const asset=await browser.exec('return document.querySelector(arguments[0]).dataset.assetId',avatarSlot);
  assert.ok(uuid(asset));
  return {asset};
}

async function editTitle(browser,selector,title){
  await browser.ready('return !!document.querySelector(arguments[0])',selector+' [data-edit-field="title"]');
  for(const [locale,value] of Object.entries(title))
    await browser.fill(selector+' [data-edit-field="title"][data-edit-locale="'+locale+'"]',value);
}

async function add(browser,expected,title){
  await browser.ready('const b=document.querySelector(arguments[0]);return b?.textContent.includes("添加项目")&&!b.matches(":disabled")',addProject);
  await browser.click(addProject);
  await browser.ready('return document.querySelectorAll(arguments[0]).length===arguments[1]',rows,expected);
  const entry=await browser.exec('return [...document.querySelectorAll(arguments[0])].at(-1).dataset.entryId',rows);
  assert.match(entry,/^local-/);
  assert.ok(uuid(entry.slice(6)));
  await editTitle(browser,rows+'[data-entry-id="'+entry+'"]',title);
  return entry;
}

async function save(browser){
  await browser.ready('return [...document.querySelectorAll(".dashboard button")].some(e=>e.textContent.trim()==="保存草稿"&&!e.disabled)');
  await browser.exec('([...document.querySelectorAll(".dashboard button")].find(e=>e.textContent.trim()==="保存草稿"&&!e.disabled)).click()');
  await browser.ready('return document.body.textContent.includes("已保存草稿。")');
}

async function openProject(browser,entry){
  const toggle=rows+'[data-entry-id="'+entry+'"] button.record-title';
  await browser.ready('return !!document.querySelector(arguments[0])',toggle);
  await browser.exec('const button=document.querySelector(arguments[0]);if(button.getAttribute("aria-expanded")==="false")button.click()',toggle);
  await browser.ready(imageLoaded,picture);
}

export async function editProjectsWithImage(browser,observe){
  await browser.native.navigate('/dashboard/editor#projects');
  const entry=await add(browser,1,firstTitle);
  const project=entry.slice(6);
  await save(browser);
  await observe({revision:1,projects:[project],titles:[firstTitle]});
  await browser.attach('从设备上传',fixturePng,picture,'image/png');
  await browser.selectFile(picture,'project:'+project);
  await browser.ready(imageLoaded,picture);
  await browser.native.reload();
  await openProject(browser,entry);
  await browser.ready('return document.querySelector(arguments[0]).value===arguments[1]',
    rows+' [data-edit-field="title"][data-edit-locale="zh"]',firstTitle.zh);
  const before=await observe({revision:1,projects:[project],titles:[firstTitle],image:true});
  await editTitle(browser,rows+'[data-entry-id="'+entry+'"]',renamedTitle);
  const other=await add(browser,2,otherTitle);
  await browser.exec(
    `[...document.querySelector(arguments[0]).querySelectorAll('.record-actions button')].find(b=>b.textContent==='上移').click()`,
    rows+'[data-entry-id="'+other+'"]');
  await save(browser);
  await browser.native.reload();
  await openProject(browser,entry);
  await browser.ready('return [...document.querySelectorAll(arguments[0])].map(e=>e.dataset.entryId).join(",")===arguments[1]',
    rows,other+','+entry);
  const after=await observe({revision:2,projects:[other.slice(6),project],titles:[otherTitle,renamedTitle],image:true});
  assert.deepEqual(after,before);
  await browser.screenshot(run+'-project-text-image-after-refresh');
  return {entry,other,image:after};
}

function option(browser,selector,value){
  return browser.exec(`
    const select=document.querySelector(arguments[0]);select.value=arguments[1];
    select.dispatchEvent(new Event('change',{bubbles:true}));
  `,selector,value);
}

async function show(browser,{entry,other},language,{expectAvatar=true}={}){
  await browser.ready(`
    const [entry,other,title,expectAvatar]=arguments;
    const dialog=document.querySelector('dialog[open]');
    const projects=dialog?.querySelector('[data-site-section="projects"]');
    const imaged=projects?.querySelector('[data-preview-entry="'+entry+'"]');
    const linked=imaged?.querySelector('img.private-asset-image');
    const portrait=dialog?.querySelector('[data-site-section="profile"] img.private-asset-image');
    return projects?.querySelector('article')?.dataset.previewEntry===other&&
      projects.querySelector('[data-preview-entry="'+other+'"] img.private-asset-image')===null&&
      imaged?.querySelector('h3')?.textContent===title&&linked?.complete&&linked.naturalWidth===96&&
      (expectAvatar?portrait?.complete&&portrait.naturalWidth===96:!portrait);
  `,entry,other,renamedTitle[language],expectAvatar);
}

export async function verifyJointPreviewChrome(browser,projects){
  await browser.click('.dashboard-header .dashboard-preview-button');
  await show(browser,projects,'zh');
  await browser.screenshot(run+'-current-preview');
  await option(browser,'dialog[open] select','saved');
  await browser.ready(saved);
  await show(browser,projects,'zh');
  await option(browser,'dialog[open] select[aria-label="内容语言"]','en');
  await show(browser,projects,'en');
  await browser.screenshot(run+'-saved-preview-en');
  const other=await browser.native.openTab('/dashboard/files');
  try{
    await other.click(avatarSlot+' button.media-button-subtle');
    await browser.ready('return document.body.textContent.includes("草稿或文件引用版本发生变化，请重新读取")');
    assert.equal(await browser.exec('return document.querySelectorAll("dialog[open] img.private-asset-image").length'),0);
    await browser.screenshot(run+'-saved-reference-changed');
    await other.waitFor(avatarSlot+' .media-library-trigger');
    await browser.click('.site-preview-retry');
    await browser.ready(saved);
    await show(browser,projects,'en',{expectAvatar:false});
    await browser.screenshot(run+'-saved-preview-after-removal');
  }finally{
    await other.close();
  }
}

export async function verifyJointPreviewSafari(safari,projects){
  await safari.native.navigate('/dashboard/editor?preview=1#introduction');
  await safari.ready('return !!document.querySelector("dialog[open] select")');
  await option(safari,'dialog[open] select','saved');
  await safari.ready(saved);
  await show(safari,projects,'zh');
  await safari.screenshot(run+'-saved-preview-zh');
}
