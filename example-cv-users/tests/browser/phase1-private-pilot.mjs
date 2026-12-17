// --saved-shortcut-only exercises the Dashboard → confirmed saved draft entry.
// --alpha-save-only covers unsent saves, original receipt lookup and a cold login.
// Run after npm run build. Point S47_PLAYWRIGHT_MODULE to Playwright's ESM entry.
// node tests/browser/phase1-private-pilot.mjs <empty screenshot directory> [--sections] [--expiry]
// Use --denial-only for permission feedback, or --save-feedback-only for edits
// made while an earlier save receipt is on its way back to the editor.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readdirSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {stagingCandidateFixture} from '../fixtures/staging-candidate.mjs';
import {STAGING_CANDIDATE as target} from '../../lib/staging-candidate.ts';
import {ownerSetupPath} from '../../lib/site/owner-setup-contract.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {introductionPath} from '../../lib/editor/introduction-dto.ts';
import {draftRecoveryPath,draftRecoveryRecord} from '../../lib/editor/draft-recovery.ts';
import {ownerQualificationActivityPath} from '../../lib/business/owner-qualification-contract.mjs';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';

const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
const output=process.argv[2];
assert.deepEqual(readdirSync(output),[]);
const f=await stagingCandidateFixture({creationEnabled:false});
const failures=[],unexpected=[],previewReads=[];
const users=[
  {id:'A',profile:['林知夏','Alice Lin'],introduction:['我喜欢把复杂的资料整理成清晰易读的页面。','I turn complex information into clear, readable pages.']},
  {id:'B',profile:['周远航','Bob Zhou'],introduction:['我用插画和文字记录城市里的日常生活。','I document daily city life through illustration and writing.']},
];
let browser;
async function open(user){
  let holdReceipt,dropReplyFor;
  const calls=[];
  const context=await browser.newContext({serviceWorkers:'block',locale:'zh-CN',viewport:{width:1440,height:960}});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method();
    if(url.origin!==target.origin){
      unexpected.push([method,url.origin]);
      return route.abort();
    }
    if((url.pathname.startsWith(ownerSetupPath)&&method==='POST')||
       [ownerQualificationActivityPath,draftRecoveryPath].includes(url.pathname))unexpected.push([method,url.pathname]);
    try{
      const body=request.postDataBuffer();
      const observed=process.argv.includes('--alpha-save-only') && method==='POST' &&
        [introductionPath,introductionPath+'/operation',resumeTextPath+'/save',resumeTextPath+'/operation',
          resumeTextPath+'/introduction-receipt'].includes(url.pathname);
      if(observed)calls.push({path:url.pathname,value:request.postDataJSON()});
      const response=await f.mf.dispatchFetch(request.url(),{
        method,headers:await request.allHeaders(),redirect:'manual',...(body?{body}:{}),
      });
      if(observed&&dropReplyFor===url.pathname){
        assert.equal(response.status,200);
        await response.arrayBuffer();
        dropReplyFor=undefined;
        return route.abort('failed');
      }
      if(method==='POST'&&holdReceipt?.path===url.pathname){
        const {arrived,release}=holdReceipt;
        holdReceipt=undefined;
        arrived.resolve(response.status);
        await release.promise;
      }
      const headers=Object.fromEntries(response.headers);
      if(response.headers.has('set-cookie'))headers['set-cookie']=response.headers.getSetCookie().join('\n');
      if(url.pathname===savedPreviewPath)previewReads.push([method,response.status]);
      await route.fulfill({status:response.status,headers,body:Buffer.from(await response.arrayBuffer())});
    }catch(error){
      failures.push(error.message);
      await route.abort();
    }
  });
  const page=await context.newPage();
  page.on('pageerror',error=>failures.push(error.message));
  page.setDefaultTimeout(12000);
  const go=path=>page.goto(target.origin+path);
  const button=name=>page.getByRole('button',{name,exact:true});
  const selector=(key,locale)=>'[data-edit-field="'+key+'"][data-edit-locale="'+locale+'"]';
  const field=(key,locale)=>page.locator(selector(key,locale));
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:join(output,user.id+'-'+name+'.png'),animations:'disabled'});
  };
  const uid=f.auth.ids[user.id];
  const draft=()=>f.drafts.get(uid);
  let site;
  function unchanged(){
    assert.ok(site);
    assert.equal(f.sites.get(uid),site);
    assert.equal(draft().site_id,site);
    assert.equal(draft().publication.state,'unpublished');
    assert.equal(draft().publication.snapshot_id,null);
    assert.equal(f.setups.size,0);
    assert.equal(f.events.activations,0);
  }
  async function login(){
    const issued=f.events.applied;
    await go('/login');
    await page.locator('input[name=email]').fill('user-'+user.id.toLowerCase()+'@example.invalid');
    await page.locator('input[name=password]').fill(TEST_PASSWORD);
    await button('登录').click();
    await page.waitForURL(target.origin+'/dashboard');
    assert.equal(f.events.applied,issued+1);
    site??=f.sites.get(uid);
    unchanged();
    await go('/dashboard/website');
    await page.getByText('网站激活暂未开放。你仍可编辑和预览简历。',{exact:true}).waitFor();
    assert.equal(await button('激活网站').count(),0);
  }
  async function logout(){
    await go('/account');
    await button('退出登录').click();
    await page.waitForURL(target.origin+'/login');
  }
  async function select(section){
    await page.locator('.dashboard-sidebar a[href="#'+section+'"]').click();
    await field(section==='profile'?'name':section,'zh').waitFor();
  }
  async function fill(section,values){
    for(const [i,locale] of ['zh','en'].entries())await field(section==='profile'?'name':section,locale).fill(values[i]);
  }
  async function check(section,values=user[section]){
    for(const [i,locale] of ['zh','en'].entries()){
      const key=section==='profile'?'name':section;
      const el=field(key,locale);
      await page.waitForFunction(([selector,expected])=>document.querySelector(selector)?.value===expected,
        [selector(key,locale),values[i]]);
      assert.equal(await el.inputValue(),values[i]);
    }
  }
  async function save(section,denied=false){
    const path=section==='introduction'?introductionPath:resumeTextPath+'/save';
    const reply=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST');
    await button('保存草稿').click();
    const response=await reply;
    assert.equal(response.status(),denied?403:200,section+' save');
    if(denied)console.log('Denied save',section,response.status());
    const text=denied?'当前权限无法访问此草稿。保存未确认。请先复制修改，再重新登录核对。':section==='introduction'?'已保存个人介绍。':'已保存草稿。';
    await page.getByRole('status').filter({hasText:text}).first().waitFor();
    if(denied)assert.equal(await page.getByRole('status').filter({hasText:/已保存草稿|已保存个人介绍|已过期|已到期/}).count(),0);
    unchanged();
    return response;
  }
  async function readBoth(){
    await check('introduction');
    await select('profile');
    await check('profile');
    unchanged();
  }
  async function demonstrate(){
    await login();
    await shot('01-private');
    await go('/dashboard/editor#profile');
    for(const section of ['profile','introduction']){
      if(section==='introduction')await select(section);
      await check(section,['','']);
      await fill(section,user[section]);
      await save(section);
      await shot(section==='profile'?'02-profile':'03-introduction');
    }
    await page.reload();
    await readBoth();
    await logout();
    await login();
    await go('/dashboard/editor#introduction');
    await readBoth();
    const before=previewReads.length;
    await go('/dashboard/editor?preview=1');
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('combobox',{name:'来源'}).selectOption('saved');
    await dialog.getByText('已确认保存的私人草稿',{exact:true}).waitFor();
    const other=users.find(u=>u!==user);
    for(const [i,locale] of ['zh','en'].entries()){
      await dialog.getByRole('combobox',{name:'内容语言'}).selectOption(locale);
      for(const key of ['profile','introduction']){
        await dialog.getByText(user[key][i],{exact:true}).first().waitFor();
        assert.equal(await dialog.getByText(other[key][i],{exact:true}).count(),0);
      }
      await shot('04-saved-'+locale);
    }
    assert.deepEqual(previewReads.slice(before),[['GET',200],['HEAD',200]]);
    unchanged();
    console.log('PASS',user.id,'private, bilingual saves, reload, password re-login and saved preview');
  }
  // The historical CRUD suite exercises the modules separately. Here all
  // sections share a private site that has never had a public slug.
  async function sections(){
    const samples=[
      ['education','title','视觉设计','Visual design'],
      ['experience','title','编辑助理','Editorial assistant'],
      ['projects','title','社区导览','Community guide'],
      ['skills','items','信息排版','Typography'],
      ['awards','name','设计奖','Design award'],
      ['contact','availability','欢迎合作','Open to collaboration'],
      ['links','linkedInLabel','职业档案','Professional profile'],
      ['site-text','nav:experience','工作足迹','Work history'],
    ];
    const snapshots=new Map();
    for(const [section,key,zh,en] of samples){
      await go('/dashboard');
      await go('/dashboard/editor#'+section);
      const editor=page.locator('.editor-pane');
      const repeatable=!['contact','links','site-text'].includes(section);
      if(repeatable){
        await editor.locator('.editor-records > .record-add').first().click();
      }
      await fill(key,[zh,en]);
      const response=await save(section);
      const {state,snapshot}=await response.json();
      assert.equal(state,'saved');
      assert.equal(snapshot.siteId,site);
      assert.equal(snapshot.section,section);
      assert.equal(snapshot.revision,1);
      snapshots.set(section,snapshot);
      await page.reload();
      if(repeatable){
        const toggle=editor.locator('.record-title').first();
        await toggle.waitFor();
        if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
      }
      await check(key,[zh,en]);
      console.log('PASS private save and reload',section);
    }
    await logout();
    await login();
    await go('/dashboard/editor?preview=1');
    const dialog=page.getByRole('dialog');
    const reply=page.waitForResponse(r=>new URL(r.url()).pathname===savedPreviewPath&&r.request().method()==='GET');
    await dialog.getByRole('combobox',{name:'来源'}).selectOption('saved');
    const {state,snapshot}=await (await reply).json();
    assert.equal(state,'ready');
    assert.equal(snapshot.siteId,site);
    assert.deepEqual(snapshot.sections.map(s=>s.section).sort(),['profile',...snapshots.keys()].sort());
    for(const item of snapshot.sections){
      if(item.section!=='profile')assert.deepEqual(item,snapshots.get(item.section));
    }
    await dialog.getByText('已确认保存的私人草稿',{exact:true}).waitFor();
    for(const [i,locale] of ['zh','en'].entries()){
      await dialog.getByRole('combobox',{name:'内容语言'}).selectOption(locale);
      for(const key of ['profile','introduction']){
        await dialog.getByText(user[key][i],{exact:true}).first().waitFor();
      }
      await shot('05-all-sections-'+locale);
    }
    unchanged();
    console.log('PASS private sections after password re-login and saved preview read');
  }
  async function expiry(){
    await go('/dashboard/editor#introduction');
    await check('introduction');
    const edits=['未提交的私人笔记','Unsaved private note'];
    const saved=structuredClone(draft()),writes=f.text.writes;
    const start=performance.now();
    await fill('introduction',edits);
    await select('profile');
    await fill('profile',edits);
    console.log('Waiting for five-minute fixture grant expiry with both editors dirty');
    await wait(301000);
    const elapsed=performance.now()-start;
    assert.ok(elapsed>300000);
    console.log('Observed editor elapsed ms',Math.floor(elapsed));
    for(const section of ['profile','introduction']){
      if(section==='introduction')await select(section);
      await save(section,true);
      await check(section,edits);
      await shot('06-expired-'+section);
    }
    assert.ok(f.events.expired.length>=2);
    console.log('Fixture grant denied',f.events.expired);
    assert.equal(f.text.writes,writes);
    assert.deepEqual(draft(),saved);
    assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),draftRecoveryRecord),null);
    assert.equal(await page.evaluate(async()=> (await fetch('/account',{redirect:'manual'})).status),200);
    page.on('dialog',dialog=>dialog.accept());
    await logout();
    await login();
    await go('/dashboard/editor#introduction');
    await readBoth();
    await shot('07-after-login');
    console.log('PASS business grant expired, Auth active, both saves denied, edits retained in page only, prior saves preserved');
  }
  async function denialOnly(){
    await login();
    await go('/dashboard/editor#introduction');
    await check('introduction',['','']);
    const edits=['先保留未提交的修改','Keep a copy of these edits'];
    await fill('introduction',edits);
    await select('profile');
    await fill('profile',edits);
    // Deny just the text fixture while the grant is still current.
    f.text.controls.denied.add(uid);
    await save('profile',true);
    assert.deepEqual(f.events.expired,[]);
    await check('profile',edits);
    await shot('profile-denied');
    console.log('PASS non-expiry refusal with unsaved profile');
    await select('introduction');
    await check('introduction',edits);
    await wait(301000);
    await save('introduction',true);
    assert.ok(f.events.expired.length>0);
    await check('introduction',edits);
    await shot('introduction-expired');
    assert.equal(f.text.writes,0);
    assert.equal(draft().draft_revision,0);
    assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),draftRecoveryRecord),null);
    console.log('PASS expired business grant with unsaved introduction');
    page.on('dialog',dialog=>dialog.accept());
    await logout();
    await login();
    await go('/dashboard/editor#profile');
    const status=page.getByRole('status');
    await status.filter({hasText:'当前权限无法访问此草稿。'}).first().waitFor();
    assert.equal(await status.filter({hasText:/保存未确认|复制修改|已过期|已到期/}).count(),0);
    await shot('read-denied');
    console.log('PASS read denial without edits does not imply a save attempt');
  }
  async function saveFeedback(){
    await login();
    await go('/dashboard/editor#introduction');
    const notices=[];
    for(const section of ['introduction','profile']){
      if(section==='profile')await select(section);
      await check(section,['','']);
      const first=user[section],later=[first[0],first[1]+' (edited)'];
      await fill(section,first);
      const arrived=Promise.withResolvers(),release=Promise.withResolvers();
      const path=section==='introduction'?introductionPath:resumeTextPath+'/save';
      holdReceipt={path,arrived,release};
      try{
        await button('保存草稿').click();
        assert.equal(await Promise.race([arrived.promise,wait(8000,0,{ref:false})]),200);
        await field(section==='profile'?'name':section,'en').fill(later[1]);
      }finally{release.resolve();}
      await page.waitForFunction(()=>document.querySelector('.editor-save:enabled'));
      await check(section,later);
      const summary=page.locator('.editor-change-summary');
      await summary.locator('[data-dirty=true]').waitFor();
      const zh=await summary.innerText();
      await shot(section+'-later-edit');
      await page.locator('.ui-locale-switch').getByRole('button',{name:'English'}).click();
      await summary.getByText(/^Unsaved:/).waitFor();
      const en=await summary.innerText();
      notices.push({section,zh,en});
      await shot(section+'-later-edit-en');
      await page.locator('.ui-locale-switch').getByRole('button',{name:'中文'}).click();
      await save(section);
      await summary.locator('[data-dirty=false]').waitFor();
      assert.doesNotMatch(await summary.innerText(),/后续修改尚未保存/);
      // Changing another resource on the same page must not relabel the saved content.
      if(section==='profile'){
        await field('updatedAtLabel','zh').fill('资料更新');
        await summary.locator('[data-dirty=true]').waitFor();
        assert.match(await summary.innerText(),/正文：已保存草稿。/);
        assert.doesNotMatch(await summary.innerText(),/后续修改尚未保存/);
      }else{
        await field('introduction','zh').fill(first[0]+'新修改');
        await summary.getByText('已保存个人介绍，后续修改尚未保存。',{exact:true}).waitFor();
      }
      await button('撤销修改').click();
      await summary.locator('[data-dirty=false]').waitFor();
      await check(section,later);
      await page.reload();
      await check(section,later);
      unchanged();
    }
    console.log('Save feedback',notices);
    for(const {section,zh,en} of notices){
      const intro=section==='introduction';
      assert.ok(zh.includes((intro?'已保存个人介绍':'已保存草稿')+'，后续修改尚未保存。'),zh);
      assert.doesNotMatch(zh,/已保存个人介绍。|已保存草稿。/);
      assert.ok(en.includes((intro?'Introduction saved':'Draft saved')+'. Later edits are still unsaved.'),en);
    }
  }
  async function alphaSave(){
    await login();
    await go('/dashboard/editor#introduction');
    const summary=page.locator('.editor-change-summary');
    const feedback=[];
    for(const section of ['introduction','profile']){
      if(section==='profile')await select(section);
      await check(section,['','']);
      const intro=section==='introduction';
      const path=intro?introductionPath:resumeTextPath+'/save';
      const query=intro?introductionPath+'/operation':resumeTextPath+'/operation';
      const writes=()=>intro?draft().operations.length:f.text.writes;
      const prior=writes();
      const first=[user[section][0]+'（初稿）',user[section][1]+' (draft)'];
      await fill(section,first);
      const before=calls.length;
      // Simulate browser storage failing before dispatch. Never touch account storage.
      await page.evaluate(()=>{
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if(key.startsWith('ecv:pending-text:v1:'))throw new DOMException('Full','QuotaExceededError');
          return set.call(this,key,value);
        };
        window.restoreMarkerStorage=()=>{Storage.prototype.setItem=set;};
      });
      await button('保存草稿').click();
      await summary.getByRole('status').filter({hasText:'浏览器无法记录保存请求'}).first().waitFor();
      const blocked=await summary.innerText();
      await shot(section+'-not-sent');
      await page.locator('.ui-locale-switch').getByRole('button',{name:'English'}).click();
      await summary.getByText(/^Unsaved:/).waitFor();
      const blockedEn=await summary.innerText();
      await page.locator('.ui-locale-switch').getByRole('button',{name:'中文'}).click();
      await page.evaluate(()=>window.restoreMarkerStorage());
      assert.equal(calls.length,before);
      assert.equal(writes(),prior);
      await check(section,first);
      await button('撤销修改').click();
      await summary.locator('[data-dirty=false]').waitFor();
      assert.doesNotMatch(await summary.innerText(),/浏览器无法记录保存请求/);
      await fill(section,first);
      await page.waitForFunction(()=>document.querySelector('.editor-save:enabled'));
      assert.doesNotMatch(await summary.innerText(),/浏览器无法记录保存请求/);
      // Discard only the response of this synthetic save, after the Worker committed it.
      dropReplyFor=path;
      await button('保存草稿').click();
      await button('核对保存结果').waitFor();
      await page.waitForFunction(()=>document.querySelector('.editor-save:enabled'));
      assert.equal(dropReplyFor,undefined);
      assert.equal(writes(),prior+1);
      assert.match(await summary.innerText(),/保存结果待核对/);
      await fill(section,user[section]);
      await button('核对保存结果').click();
      await summary.getByRole('status').filter({hasText:/已保存|回执已确认/}).first().waitFor();
      await summary.locator('[data-dirty=true]').waitFor();
      await check(section);
      const checked=await summary.innerText();
      await shot(section+'-original');
      await page.locator('.ui-locale-switch').getByRole('button',{name:'English'}).click();
      await summary.getByText(/^Unsaved:/).waitFor();
      const checkedEn=await summary.innerText();
      await page.locator('.ui-locale-switch').getByRole('button',{name:'中文'}).click();
      assert.deepEqual(calls.slice(before).map(c=>c.path),[path,query]);
      const [sent,lookup]=calls.slice(before);
      if(intro) assert.deepEqual(lookup.value,sent.value);
      else {
        assert.deepEqual(Object.keys(lookup.value).sort(),['digest','expectedRevision','requestId','section','siteId']);
        assert.equal(lookup.value.requestId,sent.value.requestId);
      }
      assert.equal(writes(),prior+1);
      await save(section);
      await summary.locator('[data-dirty=false]').waitFor();
      assert.doesNotMatch(await summary.innerText(),/原保存回执|尚未保存/);
      assert.equal(writes(),prior+2);
      assert.deepEqual(calls.slice(before).map(c=>c.path),[path,query,path]);
      await page.reload();
      await check(section);
      await shot(section+'-reload');
      feedback.push({section,blocked,blockedEn,checked,checkedEn});
    }
    console.log('Alpha feedback',feedback);
    const originalSite=site;
    await logout();
    await context.close();
    assert.deepEqual(calls.map(c=>c.path),[
      introductionPath,introductionPath+'/operation',introductionPath,
      resumeTextPath+'/save',resumeTextPath+'/operation',resumeTextPath+'/save',
    ]);
    const cold=await open(user);
    await cold.coldRead(originalSite);
    for(const result of feedback){
      assert.match(result.blocked,/浏览器无法记录保存请求/);
      assert.match(result.blocked,/未发送/);
      assert.match(result.blockedEn,/browser couldn’t record the save request/);
      assert.match(result.blockedEn,/changes weren’t sent/);
      assert.doesNotMatch(result.blocked,/内容无效|已保存草稿|已保存个人介绍/);
      assert.match(result.checked,/原保存回执已确认/);
      assert.match(result.checked,/后续修改尚未保存/);
      assert.match(result.checkedEn,/original save receipt is confirmed/i);
      assert.match(result.checkedEn,/Later edits are still unsaved/);
    }
    console.log('PASS Alpha 0.2 synthetic: 2 pre-dispatch stops, 2 lost responses, 2 lookups, 4 saved revisions, reload and fresh context');
  }
  async function coldRead(originalSite){
    await login();
    assert.equal(site,originalSite);
    assert.equal(draft().draft_revision,2);
    assert.equal(f.text.writes,2);
    await go('/dashboard/editor#introduction');
    await check('introduction');
    await shot('cold-introduction');
    await select('profile');
    await check('profile');
    await shot('cold-profile');
    assert.equal(calls.length,0);
    unchanged();
  }
  async function savedShortcut(){
    await login();
    await go('/dashboard/editor#introduction');
    await field('introduction','zh').waitFor();
    await fill('introduction',user.introduction);
    await save('introduction');
    await go('/dashboard');
    const link=page.locator('a[href="/dashboard/editor?preview=saved"]');
    await link.waitFor();
    assert.equal(await page.locator('a[href="/dashboard/editor?preview=1"]').count(),1);
    assert.equal(previewReads.length,0);
    await link.click();
    const dialog=page.locator('dialog.site-preview-dialog[open]');
    await dialog.getByText('已确认保存的私人草稿',{exact:true}).waitFor();
    assert.equal(await dialog.getByRole('combobox',{name:'来源'}).inputValue(),'saved');
    for(const [i,locale] of ['zh','en'].entries()){
      await dialog.getByRole('combobox',{name:'内容语言'}).selectOption(locale);
      await dialog.getByText(user.introduction[i],{exact:true}).first().waitFor();
      await shot('saved-shortcut-'+locale);
    }
    assert.deepEqual(previewReads,[['GET',200],['HEAD',200]]);
    unchanged();
    console.log('PASS Dashboard shortcut, saved source, two languages, GET plus HEAD');
  }
  return {savedShortcut,alphaSave,coldRead,demonstrate,sections,expiry,unchanged,readBoth,go,denialOnly,saveFeedback};
}
try{
  browser=await chromium.launch({executablePath:process.env.S47_CHROMIUM_PATH,
    args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
  const focused=process.argv.includes('--denial-only');
  if(process.argv.includes('--saved-shortcut-only')){
    assert.deepEqual(process.argv.slice(3),['--saved-shortcut-only']);
    await (await open(users[0])).savedShortcut();
    assert.equal(f.events.workspaces,1);
  }else if(process.argv.includes('--alpha-save-only')){
    assert.deepEqual(process.argv.slice(3),['--alpha-save-only']);
    await (await open(users[0])).alphaSave();
    assert.equal(f.events.workspaces,1);
  }else if(process.argv.includes('--save-feedback-only')){
    assert.deepEqual(process.argv.slice(3),['--save-feedback-only']);
    await (await open(users[0])).saveFeedback();
    assert.equal(f.events.workspaces,1);
  }else if(focused){
    assert.deepEqual(process.argv.slice(3),['--denial-only']);
    await (await open(users[0])).denialOnly();
    assert.equal(f.events.workspaces,1);
  }else{
    const sessions=[];
    for(const user of users){
      const session=await open(user);
      sessions.push(session);
      await session.demonstrate();
    }
    assert.equal(new Set(f.sites.values()).size,2);
    assert.equal(f.text.writes,2);
    for(const account of sessions){
      await account.go('/dashboard/editor#introduction');
      await account.readBoth();
    }
    if(process.argv.includes('--sections')){
      const other=f.text.previewSections(f.sites.get(f.auth.ids.B));
      await sessions[0].sections();
      assert.deepEqual(f.text.previewSections(f.sites.get(f.auth.ids.B)),other);
    }
    if(process.argv.includes('--expiry'))await sessions[0].expiry();
    for(const account of sessions)account.unchanged();
    assert.equal(f.events.workspaces,2);
  }
  assert.ok(f.events.setupActions.length>0&&f.events.setupActions.every(a=>a==='status'));
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(f.events.external,[]);
  assert.deepEqual(f.errors,[]);
  assert.deepEqual(failures,[]);
  console.log('PASS no creation/activation or renewal, unpublished',{
    workspaces:f.events.workspaces,statusReads:f.events.setupActions.length,activations:f.events.activations,
    unexpectedRequests:unexpected.length,
  });
}finally{
  await browser?.close();
  await f.mf.dispose();
}
