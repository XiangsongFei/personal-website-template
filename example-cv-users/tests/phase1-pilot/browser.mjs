// Import from an independently admitted local Playwright run. No server,
// credential input, cookie export, request rewriting or default invocation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {introductionPath,parseIntroduction,parseSaveReceipt} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,parseTextSnapshot,textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';
import {parseSavedPreview,savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {ownerSetupPath} from '../../lib/site/owner-setup-contract.ts';
import {draftRecoveryPath} from '../../lib/editor/draft-recovery.ts';
import {ownerQualificationActivityPath} from '../../lib/business/owner-qualification-contract.mjs';

const origin='https://127.0.0.1:18443';
const fields={introduction:'introduction',profile:'name',education:'title',experience:'title',
  projects:'title',skills:'items',awards:'name',contact:'availability',links:'linkedInLabel','site-text':'nav:experience'};
const repeated=new Set(['education','experience','projects','skills','awards']);
const locales=['zh','en'];
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
const pair=read=>Object.fromEntries(locales.map(lang=>[lang,hash(read(lang))]));

function values(key,snapshot){
  if(key==='introduction')return pair(lang=>snapshot.record.translations[lang]);
  const content=snapshot.content;
  if(key==='site-text')return pair(lang=>content.navigation[lang].experience);
  if(repeated.has(key))assert.equal(content.entries.length,1);
  const record=repeated.has(key)?content.entries[0]:content;
  return pair(lang=>record.translations[lang][fields[key]]);
}

// Both hashes come from the observed reply, never the input marker.
export async function receipt(key,body,posted){
  assert.equal(body.state,'saved');
  const intro=key==='introduction';
  const saved=intro?parseIntroduction(body.draft):parseTextSnapshot(body.snapshot,key);
  assert.ok(saved);
  assert.equal(saved.siteId,posted.siteId);
  assert.equal(body.requestId,intro?posted.command.request_id:posted.requestId);
  if(intro){
    const digest=hash(JSON.stringify({operation:'save_text_draft',...posted.command}));
    assert.ok(await parseSaveReceipt(body,{body:posted,digest}));
    assert.equal(body.changed,true);
  }else{
    const command=textCommand(posted);
    assert.equal(command.section,key);
    assert.equal(command.expectedRevision,0);
    assert.equal(await textCommandDigest(command),body.digest);
  }
  assert.equal(saved.revision,1);
  return {site:hash(saved.siteId),row:{...values(key,saved),revision:saved.revision,receipt:hash(body.requestId)}};
}

export function preview(body){
  assert.equal(body.state,'ready');
  const snapshot=parseSavedPreview(body.snapshot);
  assert.ok(snapshot);
  const result={introduction:values('introduction',snapshot.introduction)};
  for(const row of snapshot.sections)result[row.section]=values(row.section,row);
  return {site:hash(snapshot.siteId),values:result};
}

// Attach to a fresh context before interactive password login. The operator
// retains the browser; a failure must stop the run, never resubmit the write.
export function privatePilot(page){
  let activationPosts=0;
  const violations=[];
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.origin!==origin)violations.push('foreign-origin');
    if(url.pathname.startsWith(ownerSetupPath)&&r.method()==='POST')activationPosts++;
    if([ownerQualificationActivityPath,draftRecoveryPath].includes(url.pathname))violations.push('optional-service');
  });
  function check(){
    assert.equal(new URL(page.url()).origin,origin);
    assert.deepEqual(violations,[]);
    assert.equal(activationPosts,0);
  }
  async function visit(path){
    check();
    await page.goto(origin+path);
    check();
    assert.equal(new URL(page.url()).pathname,path.split('#')[0].split('?')[0]);
  }
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=(key,lang)=>page.locator('[data-edit-field="'+fields[key]+'"][data-edit-locale="'+lang+'"]');
  const reply=(method,path)=>page.waitForResponse(r=>r.url()===origin+path&&r.request().method()===method);
  async function screen(key){
    await visit('/dashboard');
    const response=reply('GET',key==='introduction'?introductionPath:resumeTextPath+'/'+key);
    await visit('/dashboard/editor#'+key);
    const read=await response;
    assert.equal(read.status(),200);
    const data=await read.json();
    const row=key==='introduction'?parseIntroduction(data):parseTextSnapshot(data,key);
    assert.ok(row);
    return row;
  }
  async function privateStatus(){
    await visit('/dashboard/website');
    await page.getByText('网站激活暂未开放。你仍可编辑和预览简历。',{exact:true}).waitFor();
    assert.equal(await button('激活网站').count(),0);
    check();
    return {activationPosts};
  }
  async function write(markers,record){
    assert.equal(typeof record,'function');
    for(const key of Object.keys(fields))for(const lang of locales)assert.ok(markers[key][lang]?.trim());
    await privateStatus();
    let site;
    for(const key of Object.keys(fields)){
      const row=await screen(key);
      assert.equal(row.revision,0,'fresh workspace only');
      site??=hash(row.siteId);
      assert.equal(hash(row.siteId),site);
      if(repeated.has(key))await page.locator('.editor-pane .editor-records > .record-add').first().click();
      for(const lang of locales)await field(key,lang).fill(markers[key][lang]);
      check();
      const response=reply('POST',key==='introduction'?introductionPath:resumeTextPath+'/save');
      await button('保存草稿').click();
      const saved=await response;
      assert.equal(saved.status(),200);
      const result=await receipt(key,await saved.json(),saved.request().postDataJSON());
      assert.equal(result.site,site);
      for(const lang of locales)assert.equal(result.row[lang],hash(markers[key][lang]));
      await record(key,result);
      await page.getByRole('status').filter({hasText:key==='introduction'?'已保存个人介绍。':'已保存草稿。'}).first().waitFor();
      check();
    }
  }
  async function read(){
    await page.reload();
    await privateStatus();
    const result={};
    let site;
    for(const key of Object.keys(fields)){
      const row=await screen(key);
      site??=hash(row.siteId);
      assert.equal(hash(row.siteId),site);
      if(repeated.has(key)){
        const toggle=page.locator('.editor-pane .record-title').first();
        await toggle.waitFor();
        if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
      }
      const actual={};
      for(const lang of locales){
        const input=field(key,lang);
        await input.waitFor();
        await page.waitForFunction(([field,lang])=>!!document.querySelector(
          '[data-edit-field="'+field+'"][data-edit-locale="'+lang+'"]')?.value,[fields[key],lang]);
        actual[lang]=hash(await input.inputValue());
      }
      assert.deepEqual(actual,values(key,row));
      result[key]=actual;
    }
    check();
    return {site,values:result};
  }
  async function savedPreview(){
    await visit('/dashboard/editor?preview=1');
    const dialog=page.getByRole('dialog');
    const response=reply('GET',savedPreviewPath);
    await dialog.getByRole('combobox',{name:'来源'}).selectOption('saved');
    const saved=await response;
    assert.equal(saved.status(),200);
    await dialog.getByText('已确认保存的私人草稿',{exact:true}).waitFor();
    const body=await saved.json();
    const snapshot=preview(body);
    for(const lang of locales){
      await dialog.getByRole('combobox',{name:'内容语言'}).selectOption(lang);
      const {sections,introduction}=body.snapshot;
      const name=sections.find(section=>section.section==='profile').content.translations[lang].name;
      await dialog.getByText(name,{exact:true}).first().waitFor();
      await dialog.getByText(introduction.record.translations[lang],{exact:true}).first().waitFor();
    }
    check();
    return snapshot;
  }
  async function expiry(note){
    const prior=await screen('introduction');
    assert.equal(prior.revision,1);
    const input=field('introduction','zh');
    await input.waitFor();
    await page.waitForFunction(value=>document.querySelector('[data-edit-field="introduction"][data-edit-locale="zh"]')?.value===value,prior.record.translations.zh);
    await input.fill(note);
    const start=performance.now();
    await wait(301000);
    check();
    const response=reply('POST',introductionPath);
    await button('保存草稿').click();
    const denied=await response;
    const status=page.getByRole('status');
    await status.filter({hasText:'保存未确认。请先复制修改'}).first().waitFor();
    check();
    return {waitMs:Math.floor(performance.now()-start),saveStatus:denied.status(),
      editsInPage:(await input.inputValue())===note,successNotice:(await status.filter({hasText:'已保存个人介绍'}).count())>0};
  }
  return {privateStatus,write,read,savedPreview,expiry};
}

// The human driver performs password and mail steps, using independent contexts.
// The observer records the corresponding owner and session from the database.
export async function exerciseAccount({page,signIn,markers,note,record}){
  const pilot=privatePilot(page);
  const observe=async (step,operation)=>record(step,await operation());
  const login=async()=>{
    await page.goto(origin+'/login');
    await signIn(page);
    await pilot.privateStatus();
  };
  const logout=async()=>{
    await page.goto(origin+'/account');
    assert.equal(new URL(page.url()).origin,origin);
    await page.getByRole('button',{name:'退出登录',exact:true}).click();
    await page.waitForURL(origin+'/login');
  };
  await login();
  await pilot.write(markers,(key,row)=>record('save-'+key,row));
  await observe('reload',pilot.read);
  await logout();
  await login();
  await observe('relogin',pilot.read);
  await observe('savedPreview',pilot.savedPreview);
  await observe('expiry',()=>pilot.expiry(note));
  await logout();
  await login();
  await observe('afterExpiryLogin',pilot.read);
  await logout();
}
