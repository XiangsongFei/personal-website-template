// A runner supplies a verified, isolated Worker and two fresh pilot accounts.
// Never log browser arguments, headers, session data, account replies or raw HTML.
// All checks use the same owner/visitor paths that the UI uses, never admin SQL.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {openBrowser,origin} from './s5-context.mjs';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {rehearsalOrigin,textReviewPath} from '../../lib/publication/text-review.ts';
import {savedPreviewPath,parseSavedPreview} from '../../lib/editor/saved-preview.ts';
import {introductionPath,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';

const editor=origin+'/dashboard/editor';
const site=origin+'/dashboard/website';
const names=[{zh:'唐禾',en:'He Tang'},{zh:'顾川',en:'Chuan Gu'}];
const original={zh:'我用 Figma 整理社区导航设计方案。',en:'I design neighbourhood wayfinding maps.'};
const refined={...original,zh:'我使用 Figma 整理社区导航设计方案。'};
const revision={zh:'我为图书馆设计了步行路线图，将入口与无障碍通道放在同一张图上。',en:'My library map shows entrances and accessible routes.'};
const finalText={zh:'新版街区指南 · 连接公园与社区图书馆。',en:'A new neighbourhood guide connects the park and library.'};
const independent={zh:'我设计低功耗海洋监测仪。',en:'I design low-power marine monitoring instruments.'};
const contact='欢迎交流社区地图设计。';
const privateAddress='private-map@example.test';
const button=(at,name)=>at.getByRole('button',{name,exact:true});
const intro=(page,lang)=>page.locator('.editor-introduction textarea[data-edit-locale="'+lang+'"]');
const release=page=>page.locator('.text-release');
const ready=page=>page.locator('[data-release-phase=ready]').waitFor();
const hash=value=>createHash('sha256').update(value).digest('hex');

class CheckFailed extends Error {}
function check(condition,code){
  if(!condition)throw new CheckFailed(code);
}

async function responseFor(page,path,method,action,expected=200){
  const [reply]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+path&&r.request().method()===method),
    action(),
  ]);
  check(reply.status()===expected,method+' '+path+' returned HTTP '+reply.status());
  return reply;
}

export async function login(client,account){
  const {page}=client;
  await page.goto(origin+'/login');
  check(page.url()===origin+'/login','Unexpected login location');
  await page.locator('.account-form input[name=email]').fill(account.email);
  await page.locator('.account-form input[name=password]').fill(account.password);
  await responseFor(page,'/api/account/login','POST',()=>page.locator('.account-form button[type=submit]').click());
  await page.waitForURL(origin+'/dashboard');
  client.signedIn=true;
}

export async function logout(client){
  const {page}=client;
  await page.bringToFront();
  await page.goto(origin+'/account');
  await responseFor(page,'/api/account/logout','POST',()=>button(page,'退出登录').click());
  await page.waitForURL(origin+'/login');
  client.signedIn=false;
}

async function save(page,section){
  const introduction=section==='introduction';
  const reply=await responseFor(page,introduction?introductionPath:resumeTextPath+'/save','POST',
    ()=>page.locator('.editor-save').click());
  const value=await reply.json();
  check(value?.state==='saved','Unconfirmed private save');
  await page.locator('.editor-change-summary').getByText(introduction?/已保存个人介绍/:/已保存草稿/).first().waitFor();
  const saved=introduction?value.draft:value.snapshot;
  check(saved?.siteId&&Number.isSafeInteger(saved.revision)&&saved.revision>0,'Missing saved version');
  return saved;
}

async function writeIntro(page,content){
  await page.bringToFront();
  await page.goto(editor+'#introduction');
  for(const lang of ['zh','en'])await intro(page,lang).fill(content[lang]);
  return save(page,'introduction');
}

async function saved(page,person,content){
  await page.bringToFront();
  const started=performance.now();
  const response=await responseFor(page,savedPreviewPath,'GET',()=>page.goto(editor+'?preview=saved'));
  check(response.headers()['cache-control']?.includes('no-store'),'Private cache policy missing');
  const result=await response.json();
  const snapshot=parseSavedPreview(result.snapshot);
  check(result.state==='ready'&&snapshot?.siteId===person.siteId,'Private site mismatch');
  const canvas=page.locator('dialog.site-preview-dialog[open] .public-preview');
  await canvas.locator('h1').waitFor();
  for(const lang of ['zh','en']){
    const switchStart=performance.now();
    if(lang==='en')await canvas.locator('.public-nav-language').click();
    await canvas.getByRole('heading',{name:person.name[lang],exact:true}).waitFor();
    console.log('PREVIEW_UI',JSON.stringify({actor:person.name===names[0]?'A':'B',lang,
      ms:Math.round(performance.now()-(lang==='zh'?started:switchStart)),intro:snapshot.introduction.revision}));
    check(snapshot.introduction.record?.translations[lang]===content[lang],'Private translation mismatch');
    check((await canvas.innerText()).includes(content[lang]),'Saved preview content missing');
    check(!(await canvas.innerText()).includes(person.other[lang]),'Foreign profile in private preview');
  }
  return snapshot;
}

async function owner(page,person,revision){
  await page.bringToFront();
  const response=await responseFor(page,textReviewPath,'GET',()=>page.goto(site));
  await ready(page);
  const detail=await response.json();
  check(detail.siteId===person.siteId&&detail.revision===revision,'Owner version mismatch');
  check(detail.slug===(revision?person.slug:null),'Wrong personal address');
  check(detail.verifiedOrigin===(revision?person.address:null),'Unverified address');
  check(detail.email===false&&detail.links===false,'Private links became public');
  if(detail.snapshotId){
    check(Number.isFinite(Date.parse(detail.publishedAt)),'Invalid publication date');
    check(await release(page).locator('a').getAttribute('href')===person.address,'Incorrect visitor link');
  }else check(await release(page).locator('a').count()===0,'Inactive link still displayed');
  return detail;
}

async function send(page,person,action,expectedRevision,content,withContact=false){
  await button(release(page),action).click();
  const dialog=page.locator('dialog.publication-review[open]');
  await dialog.waitFor();
  const confirm=button(dialog,action);
  check(await confirm.isDisabled(),'Confirmation was not required');
  if(content){
    const review=dialog.locator('.public-preview');
    for(const lang of ['zh','en']){
      if(lang==='en')await review.locator('.public-nav-language').click();
      await review.getByRole('heading',{name:person.name[lang],exact:true}).waitFor();
      const text=await review.innerText();
      check(text.includes(content[lang])&&!text.includes(privateAddress),'Review leaked links or mismatched text');
      check(text.includes(contact)===(withContact&&lang==='zh'),'Review contact visibility mismatch');
    }
  }
  await dialog.locator('.publication-confirm input').check();
  const response=await responseFor(page,j6OwnerPath,'POST',()=>confirm.click());
  const result=await response.json();
  check(result.state==='confirmed'&&result.receipt?.site_id===person.siteId&&
    result.receipt?.changed===true&&result.receipt.pointer?.revision===expectedRevision,'Incorrect publication receipt');
  await ready(page);
  await release(page).getByText('操作已确认。',{exact:true}).waitFor();
  // Read the receipt by its original key once. Never replay a mutation.
  if(expectedRevision===1){
    const verified=await page.evaluate(async ({path,key,command})=>{
      const check=await fetch('/dashboard/editor',{method:'HEAD',cache:'no-store',redirect:'error'});
      const scope=check.headers.get(key);
      if(!check.ok||!scope)return null;
      const receipt=await fetch(path+'/receipt',{method:'POST',cache:'no-store',redirect:'error',
        headers:{[key]:scope,'Content-Type':'application/json'},body:JSON.stringify(command)});
      if(!receipt.ok||receipt.headers.get(key)!==scope)return null;
      return receipt.json();
    },{path:j6OwnerPath,key:workspaceScopeHeader,command:response.request().postDataJSON()});
    check(verified?.state==='confirmed'&&verified.receipt?.digest===result.receipt.digest&&
      verified.receipt?.requestId===result.receipt.requestId&&verified.receipt.pointer.revision===expectedRevision&&
      verified.receipt.pointer.snapshotId===result.receipt.pointer.snapshotId,'Original receipt did not match');
  }
  return result.receipt.pointer.snapshotId;
}

async function publicPair(page,person,content,withContact=false){
  const hashes=[];
  for(const lang of ['zh','en']){
    const target=person.address+(lang==='zh'?'/':'/en');
    const reply=await page.goto(target);
    check(reply.status()===(content?200:404),'Unexpected anonymous HTTP '+reply.status());
    check(page.url()===target,'Unexpected visitor redirect');
    for(const name of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])
      check(reply.headers()[name]==='no-store','Unexpected visitor cache policy');
    const html=await page.content();
    check(!html.includes(privateAddress)&&!html.includes(original.zh)&&!html.includes(person.siteId)&&
      !/AI Beta|未保存|请填写个人介绍|Add your introduction\.|Dashboard|mailto:/i.test(html),'Private data in public response');
    check(!Object.values(person.other).some(name=>html.includes(name)),'Visitor site mix-up');
    if(!content){
      check(!Object.values(person.name).some(name=>html.includes(name))&&!html.includes(revision[lang])&&
        !html.includes(contact),'Withdrawn data remains accessible');
      continue;
    }
    check(await page.locator('html').getAttribute('lang')===(lang==='zh'?'zh-CN':'en'),'Unexpected visitor locale');
    check(await page.locator('h1').innerText()===person.name[lang],'Wrong visitor name');
    check(await page.locator('main .public-intro').textContent()===content[lang],'Wrong published text');
    check(html.includes(contact)===(withContact&&lang==='zh'),'Unexpected public contact visibility');
    check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Visitor page overflow');
    hashes.push(hash(await page.locator('main').innerHTML()));
  }
  return hashes;
}

export async function runHostedBrowser(t,app,{accounts,slugs}){
  check(Array.isArray(accounts)&&accounts.length===2&&accounts.every(x=>typeof x.email==='string'&&x.email&&
    typeof x.password==='string'&&x.password)&&accounts[0].email!==accounts[1].email,'Two distinct pilot accounts required');
  check(Array.isArray(slugs)&&slugs.length===2&&slugs[0]!==slugs[1]&&
    slugs.every(x=>typeof x==='string'&&rehearsalOrigin(x)),'Two distinct test slugs required');
  check(!process.env.PWDEBUG&&!process.env.DEBUG,'Playwright debugging must be off for credentialed runs');
  const people=names.map((name,index)=>({name,other:names[1-index],slug:slugs[index],address:rehearsalOrigin(slugs[index])}));
  // The shared harness routes browser traffic exclusively through the supplied Worker.
  // Only status codes and fixed test labels may leave this test, including on failure.
  const open=await openBrowser({signal:t.signal,after:callback=>t.after(async()=>{
    try{await callback();}
    catch(error){throw new Error(error?.code==='ERR_ASSERTION'?'Unexpected browser/transport error':'Chrome teardown failed');}
  })},app);
  const clients=[];
  async function fresh(width){
    const client=await open(width);
    client.context.setDefaultTimeout(20000);
    clients.push(client);
    return client;
  }
  let stage='setup';
  const mark=name=>{stage=name;t.diagnostic('S5-L3 · '+name);};
  async function image(page,selector,label){
    const area=page.locator(selector);
    await area.waitFor();
    check(await area.locator('input[type=password],.account-email,.account-form').count()===0,'Authentication UI in evidence area');
    const text=await area.innerText();
    check(!accounts.some(x=>text.includes(x.email))&&!text.includes('@'),'Address in evidence area');
    await area.screenshot({path:join(process.env.S5_EVIDENCE,'pilot-'+label+'.png'),animations:'disabled'});
  }
  async function closeGeneration(){
    for(const client of clients.filter(c=>!c.closed)){
      if(client.signedIn)await logout(client);
      await client.context.close();
      client.closed=true;
    }
  }
  try{
    mark('01 · independent sign-in and bilingual drafts');
    const A=await fresh(1440),B=await fresh(390),V=await fresh(768);
    const [alice,bob]=people;
    for(const [i,client] of [A,B].entries()){
      const person=people[i],page=client.page;
      await login(client,accounts[i]);
      await page.goto(editor+'#profile');
      for(const lang of ['zh','en']){
        const name=page.locator('[data-edit-field=name][data-edit-locale='+lang+']');
        await name.fill(person.name[lang]);
      }
      const profile=await save(page,'profile');
      person.siteId=profile.siteId;
      const content=i?independent:original;
      const introRow=await writeIntro(page,content);
      check(introRow.siteId===person.siteId,'Profile and intro attached to different sites');
      await page.reload();
      await page.waitForFunction(pair=>['zh','en'].every(lang=>
        document.querySelector('.editor-introduction textarea[data-edit-locale='+lang+']')?.value===pair[lang]),content);
    }
    check(alice.siteId!==bob.siteId,'Shared private site');
    const a=A.page,b=B.page,v=V.page;
    await a.bringToFront();
    await a.goto(editor+'#contact');
    await a.locator('[data-edit-field=availability][data-edit-locale=zh]').fill(contact);
    await save(a,'contact');
    await a.locator('button[data-view-option=links]').click();
    await a.locator('.editor-public-links input[type=email]').fill(privateAddress);
    await save(a,'links');

    mark('02 · normal refresh, logout, new sessions and private previews');
    await a.goto(origin+'/account');
    await responseFor(a,'/api/account/refresh','POST',()=>button(a,'刷新账户状态').click());
    await button(a,'刷新账户状态').waitFor();
    for(const [i,client] of [A,B].entries()){
      await logout(client);
      await login(client,accounts[i]);
    }
    const bBaseline=await saved(b,bob,independent);
    await image(b,'dialog.site-preview-dialog[open]','b-saved');
    const previous=await saved(a,alice,original);
    check(previous.sections.find(row=>row.section==='links').content.shared.email===privateAddress,'Missing private address');

    mark('03 · mock suggestion, unsaved adoption, explicit save and scoped readback');
    await a.goto(editor+'#introduction');
    await intro(a,'zh').click();
    await a.locator('.editor-introduction .editor-ai-menu summary').click();
    await button(a,'优化表达').click();
    const ai=a.locator('dialog.s412-ai-dialog');
    await ai.getByText('合成验收模式',{exact:true}).waitFor();
    await ai.locator('.s412-ai-check input').check();
    const generated=await responseFor(a,'/api/ai/suggest','POST',()=>button(ai,'查看建议').click());
    check((await generated.json()).synthetic===true,'A synthetic AI service is required');
    await button(ai,'采用到未保存草稿').waitFor();
    const peer=await A.context.newPage();
    const unchanged=async()=>{
      const current=await saved(peer,alice,original);
      check(current.introduction.revision===previous.introduction.revision,'AI changed saved revision without consent');
      await a.bringToFront();
    };
    await unchanged();
    await button(ai,'采用到未保存草稿').click();
    await ai.getByText('已填写到草稿，尚未保存。').waitFor();
    await image(a,'dialog.s412-ai-dialog','a-adopted');
    await button(ai,'关闭').click();
    check(await intro(a,'zh').inputValue()===refined.zh,'Incorrect adopted draft');
    await unchanged();
    await save(a,'introduction');
    await peer.close();
    const after=await saved(a,alice,refined);
    check(after.introduction.revision===previous.introduction.revision+1,'Missing manual save');
    check((await saved(b,bob,independent)).introduction.revision===bBaseline.introduction.revision,'B changed during A edit');

    mark('04 · both sites, duplicate address rejection and original receipts');
    await owner(a,alice,0);
    check(await release(a).locator('fieldset input[type=checkbox]').count()===3,'Missing privacy controls');
    check(await release(a).locator('fieldset input:checked').count()===0,'Privacy opt-in required');
    await a.locator('#release-slug').fill(alice.slug);
    const firstId=await send(a,alice,'发布网站',1,refined);
    await image(a,'.text-release','a-published');
    await owner(b,bob,0);
    await b.locator('#release-slug').fill(alice.slug);
    await responseFor(b,textReviewPath,'POST',()=>button(release(b),'发布网站').click(),409);
    await release(b).getByText(/占用|已被使用/).first().waitFor();
    await b.locator('#release-slug').fill(bob.slug);
    const bId=await send(b,bob,'发布网站',1,independent);
    check(firstId&&bId&&firstId!==bId,'Independent snapshots required');
    const bPublished=await owner(b,bob,1);
    check(bPublished.snapshotId===bId,'B pointer did not match the receipt');
    const firstHash=await publicPair(v,alice,refined);
    const bHash=await publicPair(v,bob,independent);
    await image(v,'main','b-visitor-en');

    mark('05 · saved changes pending and opt-in update');
    await writeIntro(a,revision);
    const pending=await owner(a,alice,1);
    check(pending.pendingChanges&&pending.snapshotId===firstId,'Private change replaced current public version');
    await release(a).getByText(/待发布修改/).waitFor();
    await image(a,'.text-release','a-pending');
    assert.deepEqual(await publicPair(v,alice,refined),firstHash);
    await a.bringToFront();
    await ready(a);
    await release(a).getByRole('checkbox',{name:'联系栏目'}).check();
    const secondId=await send(a,alice,'更新网站',2,revision,true);
    check(secondId&&secondId!==firstId,'Expected updated snapshot');
    await publicPair(v,alice,revision,true);
    assert.deepEqual(await publicPair(v,bob,independent),bHash);

    mark('06 · bilingual withdrawal, retained ownership and republish');
    check(await send(a,alice,'撤回网站',3,null)===null,'Withdrawal pointer remains live');
    await publicPair(v,alice,null);
    await image(v,'main','a-withdrawn');
    assert.deepEqual(await publicPair(v,bob,independent),bHash);
    await saved(a,alice,revision);
    await writeIntro(a,finalText);
    const stopped=await owner(a,alice,3);
    check(stopped.snapshotId===null&&await a.locator('#release-slug').evaluate(e=>e.readOnly),'Address not reserved');
    await release(a).getByRole('checkbox',{name:'联系栏目'}).uncheck();
    const finalId=await send(a,alice,'重新发布',4,finalText);
    check(finalId&&finalId!==secondId&&finalId!==firstId,'Old snapshot restored');
    const aPublished=await owner(a,alice,4);
    check(aPublished.snapshotId===finalId&&!aPublished.pendingChanges,'Incorrect final pointer');
    const aHash=await publicPair(v,alice,finalText);
    assert.deepEqual(await publicPair(v,bob,independent),bHash);
    await closeGeneration();

    mark('07 · replace Worker, fresh contexts, normal logins and anonymous comparison');
    await app.restart(false);
    const visitor=await fresh(390);
    for(const [i,expected] of [aPublished,bPublished].entries()){
      const client=await fresh(i?390:1440);
      const person=people[i],content=i?independent:finalText;
      await login(client,accounts[i]);
      await saved(client.page,person,content);
      const reread=await owner(client.page,person,expected.revision);
      for(const key of ['siteId','snapshotId','sourceVersionId','slug','publishedAt','changedAt','revision','pendingChanges','contact','links','email'])
        check(reread[key]===expected[key],'Persistent publication mismatch: '+key);
      assert.deepEqual(await publicPair(visitor.page,person,content),i?bHash:aHash);
      await image(visitor.page,'main',i?'b-restarted':'a-restarted');
    }
    await closeGeneration();
    const requests=clients.flatMap(client=>client.requests);
    check(requests.filter(r=>r.path===j6OwnerPath&&r.method==='POST').length===5,'Unexpected duplicate release submission');
    const errors=requests.filter(r=>r.status>=400);
    check(errors.length===3&&errors.filter(r=>r.path===textReviewPath&&r.status===409).length===1&&
      errors.filter(r=>r.path==='/'&&r.status===404).length===1&&errors.filter(r=>r.path==='/en'&&r.status===404).length===1,
      'Unexpected Worker or asset response');
    const result={revisions:[aPublished.revision,bPublished.revision],publicMainSha256:[aHash,bHash],restarted:true};
    t.diagnostic(JSON.stringify(result));
    return result;
  }catch(error){
    // Playwright errors can include the arguments of fill() or browser data.
    const category=error instanceof CheckFailed?error.message:error?.name==='TimeoutError'?'browser timeout':
      error?.code==='ERR_ASSERTION'?'document digest mismatch':'browser or Worker error';
    const statuses=clients.flatMap(client=>client.requests.slice(-4).map(r=>r.status)).join(',');
    throw new Error('S5-L3 '+stage+' · '+category+' · HTTP '+statuses);
  }
}
