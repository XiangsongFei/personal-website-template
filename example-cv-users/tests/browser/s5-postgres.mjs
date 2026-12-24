// The runner owns the disposable database and Worker lifecycle. No publication
// setup or content seeding is allowed between the three restart checkpoints.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openBrowser,origin,editProfile} from './s5-context.mjs';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';

const site=origin+'/dashboard/website';
const editor=origin+'/dashboard/editor';
const savedCanvas='dialog .public-preview';
const button=(at,name)=>at.getByRole('button',{name,exact:true});
const intro=(page,lang)=>page.locator('.editor-introduction textarea[data-edit-locale="'+lang+'"]');
const release=page=>page.locator('.text-release');
const ready=page=>page.locator('[data-release-phase=ready]').waitFor();
const address=slug=>'https://'+slug+'.sites.example.test';
const original='我用 Figma 整理社区导航设计方案。';
const refined='我使用 Figma 整理社区导航设计方案。';
const status='欢迎交流公共设计与街区观察。';
const mailbox='lin-public@example.test';
const alice={zh:'林知夏',en:'Alice Lin'};
const bob={zh:'陈远舟',en:'Bob Chen'};
const first={zh:refined,en:'I design neighbourhood maps.'};
const second={zh:'第二版 <地图> & Design\n'+'Atlas'.repeat(60),en:'Second edition of the city atlas.'};
const third={zh:'第三版 · 城市观察手册',en:'Third edition of the city guide.'};
const independent={zh:'海上观测站 · 低功耗设备设计',en:'Low-power equipment for marine observation.'};

async function save(page,isIntro=false){
  await page.locator('.editor-save').click();
  await page.locator('.editor-change-summary').getByText(isIntro?/已保存个人介绍/:/已保存草稿/).first().waitFor();
}

async function writeIntroduction(page,pair){
  await page.goto(editor+'#introduction');
  for(const lang of ['zh','en'])await intro(page,lang).fill(pair[lang]);
  await save(page,true);
}

async function privateRead(page,profile,pair){
  const response=await page.goto(editor+'?preview=saved');
  assert.equal(response.status(),200);
  assert.match(response.headers()['cache-control'],/no-store/);
  const canvas=page.locator(savedCanvas);
  await canvas.getByRole('heading',{name:profile.zh,exact:true}).waitFor();
  await canvas.getByText(pair.zh.split('\n')[0],{exact:true}).waitFor();
  return canvas;
}

async function prepare(page,action,profile){
  await button(release(page),action).click();
  const dialog=page.locator('dialog.publication-review');
  await dialog.waitFor();
  const confirm=button(dialog,action);
  assert.ok(await confirm.isDisabled());
  if(profile)assert.equal(await dialog.locator('h1').innerText(),profile.zh);
  await dialog.getByRole('checkbox').check();
  return confirm;
}

async function confirmed(page){
  await ready(page);
  await release(page).getByText('操作已确认。',{exact:true}).waitFor();
}

async function send(page,action,profile){
  await (await prepare(page,action,profile)).click();
  await confirmed(page);
}

async function noOverflow(page){
  const [view,body]=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
  assert.ok(body<=view+1,'Horizontal overflow at '+view+'px: '+body+'px');
}

async function publicDocument(page,slug,profile,pair,width,{contact=false,lang='zh'}={}){
  await page.setViewportSize({width,height:width===390?844:900});
  const url=address(slug)+(lang==='zh'?'/':'/en');
  const response=await page.goto(url);
  assert.equal(response.status(),200,url);
  for(const key of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])
    assert.equal(response.headers()[key],'no-store');
  assert.equal(await page.locator('html').getAttribute('lang'),lang==='zh'?'zh-CN':'en');
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),url);
  assert.ok((await page.title()).includes(profile[lang]));
  assert.equal(await page.locator('h1').innerText(),profile[lang]);
  assert.equal(await page.locator('main .public-intro').textContent(),pair[lang]);
  assert.equal(await page.locator('main img,main a[download],main a[href^="mailto:"]').count(),0);
  const html=await page.content();
  assert.doesNotMatch(html,/user-[ab]@example\.invalid|请填写个人介绍|Add your introduction\.|草稿|未保存|AI Beta|lin-public@example\.test/);
  assert.ok(!html.includes(original));
  for(const name of Object.values(slug==='alice'?bob:alice))assert.ok(!html.includes(name));
  assert.equal(html.includes(status),contact&&lang==='zh');
  await noOverflow(page);
  return createHash('sha256').update(await page.locator('main').innerHTML()).digest('hex');
}

async function unavailable(page,slug,lang='zh'){
  const response=await page.goto(address(slug)+(lang==='zh'?'/':'/en'));
  assert.equal(response.status(),404);
  assert.equal(response.headers()['cache-control'],'no-store');
  assert.doesNotMatch(await page.content(),/林知夏|Alice Lin|Figma|第二版|Second edition|lin-public@example\.test/);
}

async function ownerStatus(page,row){
  await page.goto(site);
  await ready(page);
  assert.equal(await page.locator('#release-slug').inputValue(),row.slug);
  assert.ok(await page.locator('#release-slug').evaluate(el=>el.readOnly));
  assert.equal(await release(page).locator('a').getAttribute('href'),address(row.slug));
  const shown=await release(page).locator('time').first().getAttribute('datetime');
  assert.equal(Date.parse(shown),Date.parse(row.publishedAt));
  await noOverflow(page);
}

export async function runPersistentBrowser(t,app){
  const open=await openBrowser(t,app);
  const A=await open(1440),B=await open(390),V=await open(768);
  const a=A.page,b=B.page,v=V.page;
  let step;
  function phase(name){
    step=name;
    t.diagnostic('PostgreSQL browser · '+name);
  }
  async function readPair(){
    return [await app.inspect('a'),await app.inspect('b')];
  }
  async function checkpoint(rows,pair){
    const actual=await readPair();
    assert.deepEqual(actual,rows);
    const [ra,rb]=actual;
    await ownerStatus(a,ra);
    await ownerStatus(b,rb);
    const results=[];
    for(const lang of ['zh','en']){
      results.push(await publicDocument(v,'alice',alice,pair,1440,{lang}));
      results.push(await publicDocument(v,'bob',bob,independent,390,{lang}));
    }
    t.diagnostic(JSON.stringify({step,revisions:actual.map(row=>row.revision),publicMainSha256:results}));
    return results;
  }
  try{
    phase('H1 · independent logins, private drafts and visibility defaults');
    await A.login('a');
    await B.login('b');
    await editProfile(a,alice.zh,alice.en);
    await editProfile(b,bob.zh,bob.en);
    await a.goto(editor+'#contact');
    await a.locator('[data-edit-field=availability][data-edit-locale=zh]').fill(status);
    await save(a);
    await a.locator('button[data-view-option="links"]').click();
    await a.locator('.editor-public-links input[type=email]').fill(mailbox);
    await save(a);
    await writeIntroduction(b,independent);
    const bCanvas=await privateRead(b,bob,independent);
    assert.doesNotMatch(await bCanvas.innerText(),/林知夏|Figma|lin-public/);
    await writeIntroduction(a,{...first,zh:original});
    await a.reload();
    await a.waitForFunction(([selector,value])=>document.querySelector(selector)?.value===value,
      ['.editor-introduction textarea[data-edit-locale=zh]',original]);
    const [before,other]=await readPair();
    assert.ok(before.siteId&&other.siteId&&before.siteId!==other.siteId);
    assert.deepEqual(before.profile,alice);
    assert.deepEqual(other.profile,bob);
    assert.deepEqual(before.introduction,{...first,zh:original});
    assert.deepEqual(other.introduction,independent);
    assert.equal(before.snapshotId,null);
    assert.equal(other.snapshotId,null);
    const guest=await app.dispatchFetch(origin+savedPreviewPath);
    assert.equal(guest.status,401);
    await guest.arrayBuffer();
    const savedTab=await A.context.newPage();
    const canvas=await privateRead(savedTab,alice,{...first,zh:original});
    assert.ok((await canvas.innerText()).includes(status));
    assert.ok((await canvas.innerText()).includes(mailbox));
    assert.doesNotMatch(await canvas.innerText(),/陈远舟|海上观测站/);

    phase('H2 · synthetic refinement stays local until save');
    await a.bringToFront();
    await intro(a,'zh').click();
    await a.locator('.editor-introduction .editor-ai-menu summary').click();
    await button(a,'优化表达').click();
    const dialog=a.locator('dialog.s412-ai-dialog');
    await dialog.locator('.s412-ai-check input').check();
    await button(dialog,'查看建议').click();
    await button(dialog,'采用到未保存草稿').waitFor();
    assert.deepEqual(await app.inspect('a'),before);
    await button(dialog,'采用到未保存草稿').click();
    await dialog.getByText('已填写到草稿，尚未保存。').waitFor();
    await A.shot('pg-ai-adopted');
    await button(dialog,'关闭').click();
    assert.equal(await intro(a,'zh').inputValue(),refined);
    await a.locator('.editor-preview').getByText(refined,{exact:true}).waitFor();
    await savedTab.bringToFront();
    await canvas.getByText(original,{exact:true}).waitFor();
    assert.deepEqual(await app.inspect('a'),before);
    await a.bringToFront();
    await save(a,true);
    const after=await app.inspect('a');
    assert.equal(after.draftRevision,before.draftRevision+1);
    assert.deepEqual(after.introduction,first);
    assert.equal(after.revision,0);
    assert.deepEqual(await app.inspect('b'),other);
    await savedTab.bringToFront();
    await canvas.getByText(refined,{exact:true}).waitFor();
    await savedTab.close();
    await unavailable(v,'alice');

    phase('H3 · saved appearance, first release and lost acknowledgement');
    await a.goto(editor+'?preview=appearance');
    await a.locator('label.site-preview-palette').filter({hasText:'常青'}).click();
    await button(a,'保存外观').click();
    await a.getByText('已同步网站草稿外观。').waitFor();
    await a.goto(site);
    await ready(a);
    await a.locator('#release-slug').fill('admin');
    assert.ok(await button(release(a),'发布网站').isDisabled());
    await a.locator('#release-slug').fill('alice');
    const options=release(a).locator('fieldset input[type=checkbox]');
    assert.ok(await options.count()>=2);
    assert.equal(await release(a).locator('fieldset input:checked').count(),0);
    const confirm=await prepare(a,'发布网站',alice);
    const body=await a.locator(savedCanvas).innerText();
    assert.ok(body.includes(refined)&&!body.includes(status)&&!body.includes(mailbox));
    assert.equal((await app.inspect('a')).snapshotId,null);
    await A.shot('pg-review');
    A.faults.drop=j6OwnerPath;
    await confirm.evaluate(el=>{el.click();el.click();});
    await a.locator('[data-release-phase=unknown]').waitFor();
    assert.equal((await app.inspect('a')).revision,1);
    await a.reload();
    await button(a,'核对原操作').click();
    await confirmed(a);
    assert.equal(A.requests.filter(r=>r.path===j6OwnerPath&&r.method==='POST').length,1);
    assert.equal(A.requests.filter(r=>r.path===j6OwnerPath+'/receipt'&&r.status===200).length,1);
    await a.bringToFront();
    await button(a,'复制链接').click();
    await a.getByText('链接已复制。').waitFor();
    await A.shot('pg-published');

    phase('H3 · address conflict, independent mobile publication');
    await b.goto(site);
    await ready(b);
    await b.locator('#release-slug').fill('alice');
    await button(release(b),'发布网站').click();
    await release(b).getByText(/占用|已被使用/).first().waitFor();
    assert.equal((await app.inspect('b')).snapshotId,null);
    await b.locator('#release-slug').fill('bob');
    await send(b,'发布网站',bob);
    await noOverflow(b);
    await B.shot('pg-mobile-owner');
    const published=await readPair();
    for(const [i,slug] of ['alice','bob'].entries()){
      assert.equal(published[i].slug,slug);
      assert.equal(published[i].revision,1);
      assert.ok(published[i].snapshotId&&Number.isFinite(Date.parse(published[i].publishedAt)));
    }
    assert.notEqual(published[0].snapshotId,published[1].snapshotId);

    phase('H4 · record committed pointers and four anonymous documents');
    const baseline=await checkpoint(published,first);
    phase('H4 · replace Worker');
    await app.restart(false);
    assert.deepEqual(await checkpoint(published,first),baseline);
    phase('H4 · stop Worker, restart original PGDATA and recreate Worker');
    await app.restart(true);
    assert.deepEqual(await checkpoint(published,first),baseline);
    await V.shot('pg-restarted-b-en');

    phase('H5 · private change, explicit update and opt-in');
    await writeIntroduction(a,second);
    const privateV2=await app.inspect('a');
    assert.deepEqual(privateV2.introduction,second);
    assert.equal(privateV2.revision,1);
    assert.equal(privateV2.snapshotId,published[0].snapshotId);
    assert.equal(await publicDocument(v,'alice',alice,first,1440),baseline[0]);
    await a.goto(site);
    await ready(a);
    await release(a).getByText(/待发布修改/).waitFor();
    await release(a).getByRole('checkbox',{name:'联系栏目'}).check();
    await send(a,'更新网站',alice);
    const updated=await app.inspect('a');
    assert.equal(updated.revision,2);
    assert.ok(updated.snapshotId&&updated.snapshotId!==published[0].snapshotId);
    for(const width of [390,768,1440]){
      await publicDocument(v,'alice',alice,second,width,{contact:true});
      assert.equal(await v.locator('.public-preview').getAttribute('data-preview-palette'),'evergreen');
      await V.shot('pg-updated-'+width);
    }
    await v.locator('.public-nav-language').click();
    await v.getByText(alice.en,{exact:true}).waitFor();
    assert.equal(await v.locator('.public-intro').textContent(),second.en);

    phase('H5 · withdrawal, old URLs and independent account');
    await send(a,'撤回网站');
    await unavailable(v,'alice');
    await V.shot('pg-withdrawn');
    await unavailable(v,'alice','en');
    const withdrawn=await app.inspect('a');
    assert.equal(withdrawn.slug,'alice');
    assert.equal(withdrawn.revision,3);
    assert.equal(withdrawn.snapshotId,null);
    assert.deepEqual(withdrawn.introduction,second);
    assert.deepEqual(await app.inspect('b'),published[1]);
    assert.equal(await publicDocument(v,'bob',bob,independent,390),baseline[1]);
    await privateRead(a,alice,second);

    phase('H5 · republish without contact, then replace Worker again');
    await writeIntroduction(a,third);
    await a.goto(site);
    await ready(a);
    await release(a).getByRole('checkbox',{name:'联系栏目'}).uncheck();
    await send(a,'重新发布',alice);
    const final=await readPair();
    assert.equal(final[0].revision,4);
    assert.deepEqual(final[0].introduction,third);
    assert.equal(final[0].slug,'alice');
    assert.ok(final[0].snapshotId&&![updated.snapshotId,published[0].snapshotId].includes(final[0].snapshotId));
    assert.deepEqual(final[1],published[1]);
    const republished=await checkpoint(final,third);
    await app.restart(false);
    assert.deepEqual(await checkpoint(final,third),republished);
    assert.ok(A.requests.some(r=>r.path==='/api/ai/suggest'&&r.status===200));
    const failures=[...A.requests,...B.requests,...V.requests].filter(r=>r.status>=400);
    assert.deepEqual(failures.map(r=>[r.path,r.status]),[[j6OwnerPath+'/review',409],['/',404],['/',404],['/en',404]]);
  }catch(error){
    console.error('PostgreSQL browser failed at',step);
    for(const [who,client] of Object.entries({A,B,V})){
      console.error(who,client.requests.slice(-6));
      await client.shot('pg-failed-'+who);
    }
    throw error;
  }
}
