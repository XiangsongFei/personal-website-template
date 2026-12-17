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
export function privatePilot(page,keepKey){
  assert.equal(typeof keepKey,'function');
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
  async function submit(key,siteId){
    const path=key==='introduction'?introductionPath:resumeTextPath+'/save';
    const [request]=await Promise.all([
      page.waitForRequest(r=>r.method()==='POST'&&r.url()===origin+path).then(async r=>{
        const body=r.postDataJSON();
        assert.equal(body.siteId,siteId);
        const requestId=key==='introduction'?body.command.request_id:body.requestId;
        assert.ok(requestId);
        await keepKey({key,siteId,requestId});
        return r;
      }),
      button('保存草稿').click(),
    ]);
    const response=await request.response();
    assert.ok(response,'unknown write, reconcile original key only');
    return response;
  }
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
      const saved=await submit(key,row.siteId);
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
  async function expiry(note,site){
    const prior=await screen('introduction');
    assert.equal(hash(prior.siteId),site);
    assert.equal(prior.revision,1);
    assert.ok(note?.trim()&&note!==prior.record.translations.zh);
    const input=field('introduction','zh');
    await input.waitFor();
    await page.waitForFunction(value=>document.querySelector('[data-edit-field="introduction"][data-edit-locale="zh"]')?.value===value,prior.record.translations.zh);
    await input.fill(note);
    const start=performance.now();
    await wait(301000);
    check();
    const denied=await submit('introduction',prior.siteId);
    const status=page.getByRole('status');
    if(denied.status()===403)await status.filter({hasText:'保存未确认。请先复制修改'}).first().waitFor();
    check();
    return {waitMs:Math.floor(performance.now()-start),saveStatus:denied.status(),
      editsInPage:(await input.inputValue())===note,successNotice:(await status.filter({hasText:/已保存个人介绍|已保存草稿/}).count())>0};
  }
  return {privateStatus,write,read,savedPreview,expiry};
}

// The human driver performs password and mail steps, using independent contexts.
// The observer records the corresponding owner and session from the database.
export async function exerciseAccount({page,signIn,markers,note,record,keepKey}){
  assert.equal(typeof record,'function');
  const pilot=privatePilot(page,keepKey);
  const baseline={values:{}};
  const observe=async (step,operation)=>{
    const view=await operation();
    await record(step,view);
    assert.deepEqual(view,baseline);
  };
  const login=async()=>{
    await page.goto(origin+'/login');
    assert.equal(new URL(page.url()).origin,origin);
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
  await pilot.write(markers,async(key,result)=>{
    await record('save-'+key,result);
    baseline.site??=result.site;
    baseline.values[key]={zh:result.row.zh,en:result.row.en};
  });
  await observe('reload',pilot.read);
  await logout();
  await login();
  await observe('relogin',pilot.read);
  await observe('savedPreview',pilot.savedPreview);
  const expired=await pilot.expiry(note,baseline.site);
  await record('expiry',expired);
  requireDenial(expired);
  await logout();
  await login();
  await observe('afterExpiryLogin',pilot.read);
  await logout();
}

export function requireDenial(observed){
  assert.ok(observed.waitMs>300000);
  assert.equal(observed.saveStatus,403);
  assert.equal(observed.editsInPage,true);
  assert.equal(observed.successNotice,false);
}

// Passive control. The operator records the actual admission decision in the
// service ledger. No client request alone can prove the server denied access.
export async function observeControl({page,signIn,record}){
  const requests=[];
  const listen=request=>{
    const {origin:source,pathname}=new URL(request.url());
    if(source!==origin)requests.push('unexpected-origin');
    else if(pathname.startsWith('/api/sites/'))requests.push(request.method());
  };
  page.on('request',listen);
  try{
    await page.goto(origin+'/login');
    assert.equal(new URL(page.url()).origin,origin);
    await signIn(page);
    const destination=new URL(page.url());
    assert.equal(destination.origin,origin);
    await record('control',{siteMethods:[...requests],dashboard:destination.pathname.startsWith('/dashboard')});
    assert.deepEqual(requests,[]);
  }finally{
    page.off('request',listen);
  }
}
