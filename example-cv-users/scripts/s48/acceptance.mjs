import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {countBrowserText} from '../s47/full-text.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';

const scopeHeader='X-Workspace-Draft-Scope';
const savedName='林见山 · 已保存履历';
const localName='林见山 · 尚未保存的跨学科公共服务与无障碍研究工作履历';
const bobName='鲍勃 · 独立私有履历';
const changedName='林见山 · 并行保存';
const field=(root,key,locale='zh')=>root.locator('[data-edit-field="'+key+'"][data-edit-locale="'+locale+'"]');
const edit=(page,key)=>page.locator('.dashboard-sidebar a[href="#'+key+'"]').click();
const sub=(page,key)=>page.locator('button[data-view-option="'+key+'"]').click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const choose=(overlay,label,value)=>overlay.getByLabel(label,{exact:true}).selectOption(value);
const dialog=page=>page.getByRole('dialog',{name:'完整网站预览'});
const site=overlay=>overlay.locator('[data-full-site]');
const section=(overlay,key)=>site(overlay).locator('[data-site-section="'+key+'"]');
const hero=(overlay,name)=>section(overlay,'profile').locator('h1').getByText(name,{exact:true}).waitFor();
const message=(overlay,text)=>overlay.getByText(text,{exact:true}).waitFor();
const fillPair=async(root,key,zh,en)=>{
  await field(root,key).fill(zh);
  await field(root,key,'en').fill(en);
};

export function previewTransportProbe(){
  let probe;
  return {
    arm(target,sectionKey,action){
      assert.ok(!probe,'PREVIEW_TRANSPORT_ALREADY_ARMED');
      probe={target,sectionKey,action};
    },
    clear(){probe=null;},
    async forward(name,args,response){
      if(name!=='read_resume_text'||probe?.target!==args.target||
          probe?.sectionKey!==args.section_key||!response.ok)return response;
      const {action}=probe;
      probe=null;
      return action(response);
    },
  };
}

function httpEvidence(response){
  const headers=response.headers;
  assert.equal(headers.get('cache-control'),'private, no-store');
  assert.equal(headers.get('cdn-cache-control'),'no-store');
  assert.equal(headers.get('cloudflare-cdn-cache-control'),'no-store');
  assert.match(headers.get('vary'),/cookie/i);
  assert.equal(headers.getSetCookie().length,0);
  return {status:response.status,cacheControl:headers.get('cache-control'),vary:headers.get('vary'),setCookie:0};
}

export function verifyClosedPreview(response,native){
  const evidence=httpEvidence(response);
  assert.equal(evidence.status,503);
  assert.deepEqual([native?.rpc,native?.status,native?.code],['get_my_site',503,'PT503']);
  return {status:evidence.status,nativeCode:native.code};
}

async function geometry(page,device,zoom){
  return page.waitForFunction(({device,zoom})=>{
    const doc=document.documentElement;
    const node=document.querySelector('dialog[open] [data-full-site]');
    if(!node||node.dataset.siteLayout!==device||doc.scrollWidth>innerWidth+2||
       node.clientHeight<=100||node.scrollHeight<=node.clientHeight)return false;
    const width=node.getBoundingClientRect().width;
    const canvas=node.querySelector('article.public-canvas');
    if(!canvas)return false;
    const ratio=canvas.getBoundingClientRect().width/canvas.offsetWidth;
    return Math.abs(ratio-zoom)<0.02&&(device==='mobile'?width<=392:width>620);
  },{device,zoom});
}

export async function runPreviewAcceptance({
  a,b,origin,mf,browser,phase,mark,transportProbe,observe,verifyLogout,adoptBrowserSession,
  counts,checkBudget,take,sql,obs,rest,bobCookies,witness,runSafari,syntheticAuthority,
}){
  const {page,context}=browser;
  const local=dialog(page);
  const allFailures=[];
  const boxes=['introduction','education','experience','projects','skills','awards'];
  const scope=async owner=>{
    const response=await mf.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie:owner.cookie}});
    assert.equal(response.status,200);
    const value=response.headers.get(scopeHeader);
    assert.match(value,/^[a-f0-9]{64}$/);
    if(owner.scope)assert.equal(owner.scope,value);
    owner.scope=value;
  };
  const cookies=async(owner,cookieList=undefined)=>{
    const entries=cookieList??await context.cookies(origin);
    owner.cookie=entries.filter(entry=>entry.name.startsWith('__Host-ecv-users-session'))
      .map(({name,value})=>name+'='+value).join('; ');
    assert.ok(owner.cookie);
    await scope(owner);
  };
  const get=async(owner,{method='GET',suffix='',workspace=owner?.scope}={})=>{
    take('textHTTP');
    const response=await mf.dispatchFetch(origin+savedPreviewPath+suffix,{method,
      headers:{...(owner?.cookie?{Cookie:owner.cookie}:{}),...(workspace?{[scopeHeader]:workspace}:{})}});
    return {...httpEvidence(response),...(method==='GET'?{body:await response.json()}:{})};
  };
  const browserReply=(target,method='GET')=>target.waitForResponse(response=>
    new URL(response.url()).pathname===savedPreviewPath&&response.request().method()===method);
  const browserEvidence=async(response,expectedOwner)=>{
    assert.equal(response.status(),200);
    assert.equal(await response.headerValue('cache-control'),'private, no-store');
    assert.equal(await response.headerValue('cloudflare-cdn-cache-control'),'no-store');
    assert.equal(await response.headerValue('set-cookie'),null);
    const {state,snapshot}=await response.json();
    assert.equal(state,'ready');
    assert.equal(snapshot.siteId,expectedOwner.site);
    assert.equal(snapshot.introduction.siteId,expectedOwner.site);
    assert.deepEqual(snapshot.sections.map(row=>row.section),textSections);
    assert.ok(snapshot.sections.every(row=>row.siteId===expectedOwner.site));
    return {status:200,owner:expectedOwner.name,revisions:{introduction:snapshot.introduction.revision,
      ...Object.fromEntries(snapshot.sections.map(row=>[row.section,row.revision]))},snapshot};
  };
  const measure=async(name,cap,action)=>{
    checkBudget(cap);
    const before=counts.textHTTP;
    const result=await action();
    const http=counts.textHTTP-before;
    assert.ok(http<=cap,'PREVIEW_GROUP_BUDGET');
    witness.previewBudget??=[];
    witness.previewBudget.push({name,http,cap});
    mark(name,{http,...result});
  };
  const independent=async(name,action)=>{
    try {await action();}
    catch(error){
      if(error.code!=='ERR_ASSERTION'&&error.name!=='TimeoutError')throw error;
      browser.assertHealthy();
      if(browser.pending.size)throw error;
      allFailures.push({name,status:'FAIL',type:error.name,line:error.stack?.match(/acceptance\.mjs:\d+:\d+/)?.[0]});
      witness.previewFailures=allFailures;
    }
  };
  const open=async()=>{
    await button(page,'完整预览').click();
    await local.waitFor();
  };
  const close=async()=>{
    await button(local,'关闭预览').click();
    await local.waitFor({state:'detached'});
  };

  async function holdSavedReply(){
    let release,arrived,finished;
    const hold=new Promise(resolve=>{release=resolve;});
    const requested=new Promise(resolve=>{arrived=resolve;});
    const delivered=new Promise(resolve=>{finished=resolve;});
    await context.route('**'+savedPreviewPath,async route=>{
      try {
        take('textHTTP');
        const response=await route.fetch({maxRedirects:0,timeout:7500});
        arrived(response);
        await hold;
        await route.fulfill({response}).catch(()=>{});
      } catch(error){
        arrived({error});
        await route.abort().catch(()=>{});
      } finally {finished();}
    },{times:1});
    return {
      async result(){
        const response=await Promise.race([requested,wait(8500).then(()=>{throw Error('PREVIEW_HOLD_TIMEOUT');})]);
        if(response.error)throw response.error;
        assert.equal(response.status(),200);
        return (await response.json()).snapshot;
      },
      async flush(){release();await delivered;},
      release,
    };
  }

  phase('S48-fixtures');
  await cookies(a);
  await cookies(b,bobCookies);
  await page.goto(origin+'/dashboard/editor#profile');
  await fillPair(page,'name',savedName,'Alex Lin · Saved portfolio');
  const first=await browser.save('profile');
  assert.equal(first.revision,1);
  const other=await context.newPage();
  try {
    await other.goto(origin+'/dashboard/editor#profile');
    await fillPair(other,'name',changedName,'Alex Lin · Concurrent revision');
    await page.bringToFront();
    await fillPair(page,'name',localName,'Alex Lin · An unsaved interdisciplinary accessibility portfolio');
    await edit(page,'introduction');
    await fillPair(page,'introduction',Array(8).fill('我设计面向教育与公共服务的数据工具，关注信息可访问性与长期维护。').join('\n'),
      Array(5).fill('I design accessible services and maintainable data tools for education and government.').join('\n'));
    await edit(page,'contact');
    await sub(page,'site-text');
    await fillPair(page,'educationLabel','学习与研究','Learning and Research');
    await fillPair(page,'experienceLabel','任职与实践','Work and Practice');
    await sub(page,'links');
    await field(page,'shared:github','shared').fill('https://github.com/synthetic-portfolio');
    await sub(page,'contact');
    await field(page,'availability').fill('欢迎就公共数据与无障碍协作联系。');

    for(const [key,input,zh,en] of [
      ['education','title','交互设计研究','Interaction Design'],
      ['experience','title','公共服务产品设计','Public Service Product Design'],
      ['projects','title','可访问性地图','Accessibility Map'],
      ['skills','title','协作与研究','Collaboration and Research'],
      ['awards','name','公共创新奖','Public Innovation Award'],
    ]){
      await edit(page,key);
      const add=page.locator('.editor-records > button.record-add');
      const active=page.locator('.record-list li:has(.record-title[aria-expanded=true])');
      await add.click();
      await fillPair(active,input,zh,en);
      if(key==='education'){
        const ids=[await active.getAttribute('data-entry-id')];
        for(const pair of [['拟删除记录','Remove me'],['教育公共数据课程','Public Data Course']]){
          await add.click();
          await fillPair(active,input,...pair);
          ids.push(await active.getAttribute('data-entry-id'));
        }
        const row=id=>page.locator('.record-list > li[data-entry-id="'+id+'"]');
        await button(row(ids[2]),'上移').click();
        await button(row(ids[2]),'上移').click();
        await row(ids[1]).locator('button.record-delete').click();
        await button(page,'确认删除').click();
        assert.deepEqual(await page.locator('.record-list > li').evaluateAll(rows=>rows.map(row=>row.dataset.entryId)),[ids[2],ids[0]]);
      }
    }
    phase('S48-A-and-appearance');
    await open();
    await independent('A Chrome full local draft and appearance',async()=>{
      const initialWrites=counts.workerSaves;
      await hero(local,localName);
      await geometry(page,'desktop',1);
      for(const key of ['profile',...boxes,'contact'])assert.equal(await section(local,key).count(),1);
      for(const text of ['学习与研究','任职与实践','交互设计研究','教育公共数据课程','公共服务产品设计','可访问性地图','协作与研究','公共创新奖','欢迎就公共数据与无障碍协作联系。'])
        await site(local).getByText(text,{exact:true}).first().waitFor({state:'attached'});
      assert.equal(await site(local).getByText('拟删除记录',{exact:true}).count(),0);
      assert.ok((await section(local,'education').textContent()).indexOf('教育公共数据课程')<
        (await section(local,'education').textContent()).indexOf('交互设计研究'));
      assert.equal(await site(local).locator('a[href="https://github.com/synthetic-portfolio"]').count(),1);
      assert.equal(await section(local,'profile').locator('h1 [data-preview-edit-feedback]').count(),1);
      const guidance=local.getByRole('checkbox',{name:'显示填写示例'});
      await guidance.check();
      assert.ok(await site(local).locator('[data-preview-example=true]').count()>0);
      await guidance.uncheck();
      assert.equal(await site(local).locator('[data-preview-example=true]').count(),0);
      await browser.shot('01-chrome-zh-desktop','Chrome 中文桌面完整预览，当前草稿');
      await choose(local,'内容语言','en');
      await hero(local,'Alex Lin · An unsaved interdisciplinary accessibility portfolio');
      await site(local).getByText('Learning and Research',{exact:true}).first().waitFor({state:'attached'});
      await browser.shot('02-chrome-en-desktop','Chrome 英文桌面完整预览，标准外观');
      for(const zoom of ['85','70','100']){
        await choose(local,'缩放',zoom);
        await geometry(page,'desktop',Number(zoom)/100);
      }
      await choose(local,'设备','mobile');
      await page.setViewportSize({width:430,height:870});
      await geometry(page,'mobile',1);
      await site(local).locator('[data-preview-nav="experience"]').click();
      await page.waitForFunction(()=>document.querySelector('dialog[open] [data-full-site]')?.scrollTop>100);
      await browser.shot('03-chrome-en-mobile','Chrome 390px 英文预览，导航定位后');
      await page.setViewportSize({width:1480,height:940});
      await choose(local,'设备','desktop');
      await site(local).locator('[data-preview-nav="profile"]').click();
      await button(local,'网站外观').click();
      for(const [value,title] of [['default','默认'],['evergreen','常青'],['indigo','靛蓝']]){
        await choose(local,'配色',value);
        await site(local).locator('xpath=self::*[@data-preview-palette="'+value+'"]').waitFor();
        await browser.shot('04-palette-'+value,title+'配色，无衬线，标准排版');
      }
      await choose(local,'字体','reading');
      assert.equal(await site(local).getAttribute('data-preview-font'),'reading');
      await browser.shot('05-reading-standard','阅读衬线，标准排版');
      await choose(local,'排版','compact');
      assert.equal(await site(local).getAttribute('data-preview-layout'),'compact');
      await browser.shot('06-reading-compact','阅读衬线，紧凑排版，栏目隐藏前');
      const controls=local.locator('.site-preview-visibility input');
      assert.equal(await controls.count(),boxes.length);
      for(const [i,key] of boxes.entries()){
        await controls.nth(i).uncheck();
        assert.equal(await section(local,key).isVisible(),false);
        assert.equal(await site(local).locator('[data-preview-nav="'+key+'"]').count(),0);
        await controls.nth(i).check();
        assert.equal(await section(local,key).count(),1);
      }
      await controls.nth(2).uncheck();
      await browser.shot('07-hidden-experience','与紧凑排版同视口，隐藏任职与实践');
      await button(local,'恢复默认外观').click();
      assert.deepEqual(await site(local).evaluate(node=>[
        node.dataset.previewPalette,node.dataset.previewFont,node.dataset.previewLayout]),['default','default','default']);
      assert.equal(await section(local,'experience').count(),1);
      await choose(local,'设备','mobile');
      await geometry(page,'mobile',1);
      await choose(local,'内容语言','zh');
      await hero(local,localName);
      await choose(local,'设备','desktop');
      await button(local,'网站外观').click();
      assert.equal(counts.workerSaves,initialWrites);
      mark('Chrome local bilingual desktop, mobile, 3 zooms, palette, font, layout and 6 section switches');
    });

    await choose(local,'内容语言','zh');
    phase('S48-B-saved');
    await measure('Alice stable complete private reading, dirty isolation and no-store',30,async()=>{
      const reply=browserReply(page), head=browserReply(page,'HEAD');
      const started=performance.now();
      await choose(local,'来源','saved');
      const evidence=await browserEvidence(await reply,a);
      assert.equal((await head).status(),200);
      await hero(local,savedName);
      const selectionToVisibleMs=Math.round(performance.now()-started);
      assert.equal(evidence.revisions.profile,1);
      assert.ok(Object.values(evidence.revisions).some(revision=>revision===0));
      assert.equal(await site(local).locator('[data-preview-example=true]').count(),0);
      assert.equal(await site(local).getByText('教育公共数据课程',{exact:true}).count(),0);
      assert.equal(await section(local,'education').getAttribute('data-empty'),'true');
      await local.getByText('栏目版本',{exact:true}).click();
      assert.equal(await local.locator('.site-preview-revisions dd').count(),10);
      assert.deepEqual(await local.locator('.site-preview-revisions dd').allTextContents(),Object.values(evidence.revisions).map(String));
      await browser.shot('08-chrome-saved','真实私人草稿，数据库版本和分栏目 revision');
      await choose(local,'来源','local');
      await hero(local,localName);
      return {status:evidence.status,owner:evidence.owner,revisions:evidence.revisions,selectionToVisibleMs};
    });

    await independent('published UI',async()=>{
      await choose(local,'来源','published');
      await message(local,'已发布快照读取尚未开放。');
      assert.equal(await site(local).count(),0);
      await browser.shot('09-chrome-published-unavailable','已发布来源，当前关闭且正文为空');
      await choose(local,'来源','local');
      await hero(local,localName);
      mark('Published source unavailable independently of both draft sources');
    });

    phase('S48-B-read-consistency');
    await independent('missing native section',async()=>measure('Partial transport failure fails closed',16,async()=>{
      transportProbe.arm(a.site,'education',()=>Response.json({code:'LOCAL_PREVIEW_TEST_FAULT'},{status:503}));
      try {
        const reply=browserReply(page);
        await choose(local,'来源','saved');
        assert.equal((await reply).status(),503);
        await message(local,'暂时无法读取已保存草稿。');
        assert.equal(await site(local).count(),0);
        await choose(local,'来源','local');
        await hero(local,localName);
        return {workerStatus:503,fault:'read-only transport after genuine section response',localRetained:true};
      } finally {transportProbe.clear();}
    }));

    await measure('Two private read passes reject real intervening Profile commit',33,async()=>{
      let committed;
      const request=other.waitForRequest(req=>new URL(req.url()).pathname==='/api/sites/resume-text/save'&&req.method()==='POST');
      transportProbe.arm(a.site,'awards',async response=>{
        committed=await browser.save('profile',{target:other});
        assert.equal(committed.revision,2);
        return response;
      });
      try {
        const reply=browserReply(page);
        await choose(local,'来源','saved');
        const response=await reply;
        assert.equal(response.status(),409);
        assert.equal((await request).postDataJSON().requestId,committed.requestId);
        await message(local,'读取期间草稿版本发生变化，请重新读取。');
        assert.equal(await site(local).count(),0);
        await choose(local,'来源','local');
        await hero(local,localName);
        return {workerStatus:409,siteId:a.site,before:first.revision,after:committed.revision,requestId:committed.requestId};
      } finally {transportProbe.clear();}
    });
    await measure('Late real GET cannot replace the selected published source',26,async()=>{
      const held=await holdSavedReply();
      try {
        const headBefore=browser.network.filter(row=>row.path===savedPreviewPath&&row.method==='HEAD').length;
        await choose(local,'来源','saved');
        assert.equal((await held.result()).siteId,a.site);
        await choose(local,'来源','published');
        await held.flush();
        await message(local,'已发布快照读取尚未开放。');
        assert.equal(await site(local).count(),0);
        assert.equal(browser.network.filter(row=>row.path===savedPreviewPath&&row.method==='HEAD').length,headBefore);
        await choose(local,'来源','local');
        await hero(local,localName);
        return {workerStatus:200,lateResponseDiscarded:true};
      } finally {held.release();}
    });
    await close();
    assert.equal(new URL(page.url()).hash,'#awards');
    for(const key of ['profile','introduction','education','experience','projects','skills','awards']){
      assert.equal(await page.locator('.dashboard-sidebar a[href="#'+key+'"] [data-unsaved-dot]').count(),1);
    }
    await edit(page,'profile');
    assert.equal(await field(page,'name').inputValue(),localName);
    await browser.shot('10-chrome-back-to-editor','返回原编辑器后，字段正文、未保存状态和其他栏目');
    await observe(a,b,browser.saves,0);
  } finally {await other.close();}

  phase('S48-authorization');
  assert.equal((await get(null)).status,401);
  assert.equal((await get(a,{suffix:'?siteId='+b.site})).status,404);
  assert.equal((await get(b,{suffix:'?siteId='+a.site})).status,404);
  assert.equal((await get(b,{workspace:a.scope})).status,409);
  if(rest){
    for(const [source,target] of [[a,b],[b,a]]){
      const denied=await rest('read_resume_text',{target:target.site,section_key:'profile'},source.token);
      assert.deepEqual([denied.status,denied.value.code],[403,'42501']);
    }
  }
  mark('Anonymous, wrong workspace, and nested cross-owner reads rejected',{anonymous:401,wrongScope:409,crossSiteSelection:404});

  await open();
  checkBudget(40);
  const held=await holdSavedReply();
  try {
    await choose(local,'来源','saved');
    assert.equal((await held.result()).siteId,a.site);
    if(sql){
      sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
        WHERE id='${a.grant}' AND auth_user_id='${a.uid}' AND auth_session_id='${a.sid}' AND revoked_at IS NULL;`);
      assert.deepEqual(obs(`SELECT json_build_object(
        'grantRevoked',EXISTS(SELECT FROM site_private.business_session_grants WHERE id='${a.grant}' AND revoked_at IS NOT NULL),
        'sessionAndJwtStillValid',EXISTS(SELECT FROM auth.sessions WHERE id='${a.sid}' AND not_after>clock_timestamp())
          AND ${a.jwtExpires}>extract(epoch FROM clock_timestamp()));`),{grantRevoked:true,sessionAndJwtStillValid:true});
    } else await syntheticAuthority('revoke',a);
    assert.equal((await get(a)).status,403);
    assert.equal((await get(a,{method:'HEAD'})).status,403);
    mark('Revoked grant rejects new GET and HEAD while Session and JWT remain valid');
    const logout=await context.newPage();
    try {
      await logout.goto(origin+'/account');
      await button(logout,'退出登录').click();
      await logout.waitForURL(origin+'/login');
      await page.waitForURL(url=>url.pathname==='/login',{timeout:10000});
      assert.equal(await page.locator('dialog[open]').count(),0);
      await logout.close();
      await held.flush();
    } finally {if(!logout.isClosed())await logout.close();}
  } finally {held.release();}
  assert.equal((await get(a,{method:'HEAD'})).status,401);
  const bob=await browser.signIn(b,{adopt:adoptBrowserSession});
  await cookies(bob);
  if(verifyLogout)verifyLogout(a,bob);
  await page.goto(origin+'/dashboard/editor#profile');
  await fillPair(page,'name',bobName,'Bob · Separate private portfolio');
  await browser.save('profile');
  await open();
  await measure('Bob Chrome independently reads only own private portfolio after Alice logout',30,async()=>{
    const reply=browserReply(page),head=browserReply(page,'HEAD');
    const started=performance.now();
    await choose(local,'来源','saved');
    const evidence=await browserEvidence(await reply,bob);
    assert.equal((await head).status(),200);
    await hero(local,bobName);
    const selectionToVisibleMs=Math.round(performance.now()-started);
    assert.equal(await local.getByText(savedName,{exact:true}).count(),0);
    assert.equal(await local.getByText(changedName,{exact:true}).count(),0);
    assert.equal(await local.getByText(localName,{exact:true}).count(),0);
    assert.equal(evidence.revisions.profile,1);
    await browser.shot('11-chrome-bob','Chrome 换号后仅读出 Bob 的数据库正文');
    return {status:200,owner:bob.name,revisions:evidence.revisions,selectionToVisibleMs,staleAlicePreviewAbsent:true};
  });
  await close();
  phase('S48-Safari');
  await independent('native Safari representative true read',async()=>{
    await measure('Native Safari Bob private read and responsive controls',47,async()=>{
      return runSafari({owner:bob,cookies:await context.cookies(origin),take});
    });
  });
  phase('S48-expiration');
  if(sql){
    sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 minute'
      WHERE id='${bob.sid}' AND user_id='${bob.uid}';`);
    assert.deepEqual(obs(`SELECT json_build_object(
      'nativeSessionExpired',EXISTS(SELECT FROM auth.sessions WHERE id='${bob.sid}' AND not_after<=clock_timestamp()),
      'grantAndJwtValid',EXISTS(SELECT FROM site_private.business_session_grants WHERE id='${bob.grant}'
        AND revoked_at IS NULL AND expires_at>clock_timestamp()) AND ${bob.jwtExpires}>extract(epoch FROM clock_timestamp()));`),
    {nativeSessionExpired:true,grantAndJwtValid:true});
  } else await syntheticAuthority('expire',bob);
  for(const method of ['GET','HEAD']){
    const denied=await get(bob,{method});
    assert.ok([401,403].includes(denied.status));
    assert.equal(denied.body?.snapshot,undefined);
    if(rest){
      const native=await rest('read_resume_text',{target:bob.site,section_key:'profile'},bob.token);
      assert.deepEqual([native.status,native.value.code],[403,'42501']);
    }
    mark('Expired native Session denies private preview '+method,{workerStatus:denied.status});
  }
  await observe(a,b,browser.saves,1);
  assert.equal(counts.workerSaves,3);
  assert.deepEqual(browser.pageFaults,[]);
  browser.assertHealthy();
  assert.equal(browser.pending.size,0);
  assert.equal(browser.network.filter(row=>row.method==='POST'&&row.path.startsWith('/api/sites/')&&row.path!=='/api/sites/resume-text/save').length,0);
  return {failed:allFailures.length>0,gRead:'LOCAL_PASS',gSave:'LOCAL_PASS'};
}

export async function nativePreviewSafari({driver,origin,browser,owner,cookies,take}){
  assert.match(driver,/^http:\/\/127\.0\.0\.1:\d+$/);
  const wire=async(path,method,body)=>{
    const response=await fetch(driver+'/session'+path,{method,redirect:'error',signal:AbortSignal.timeout(8500),
      ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
    assert.ok(response.ok,'SAFARI_WEBDRIVER_'+response.status);
    return (await response.json()).value;
  };
  const {sessionId,capabilities}=await wire('','POST',{capabilities:{alwaysMatch:{browserName:'safari',acceptInsecureCerts:true}}});
  const session='/'+sessionId;
  const execute=(script,args=[])=>wire(session+'/execute/sync','POST',{script,args});
  const navigate=path=>wire(session+'/url','POST',{url:origin+path});
  const waitFor=async(script,args=[])=>{
    for(let attempt=0;attempt<65;attempt++){
      if(await execute(script,args))return;
      await wait(85);
    }
    const error=Error('SAFARI_PREVIEW_UI_NOT_READY');
    error.name='TimeoutError';
    throw error;
  };
  const choose=(label,value)=>execute('const [label,value]=arguments;const select=[...document.querySelectorAll("dialog[open] select")].find(e=>e.getAttribute("aria-label")===label);select.value=value;select.dispatchEvent(new Event("change",{bubbles:true}));',[label,value]);
  const clickText=(selector,text)=>execute('[...document.querySelectorAll(arguments[0])].find(e=>e.textContent.trim()===arguments[1]).click();',[selector,text]);
  const name='[data-edit-field="name"][data-edit-locale="zh"]';
  const localSafari='鲍勃 · Safari 尚未保存';
  let editorCounted=false;
  async function countEditor(){
    if(editorCounted)return;
    editorCounted=true;
    const paths=await execute('return performance.getEntriesByType("resource").map(r=>new URL(r.name).pathname).filter(p=>p.startsWith("/api/sites/")&&!p.endsWith("/preview"));');
    for(const path of paths){
      countBrowserText(path,'GET',take);
      browser.network.push({browser:'Safari',method:'GET',path,status:null});
    }
  }
  try {
    await wire(session+'/window/rect','POST',{width:1400,height:900,x:0,y:0});
    await navigate('/login');
    const appCookies=cookies.filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'));
    assert.ok(appCookies.length>0);
    for(const {name,value} of appCookies)await wire(session+'/cookie','POST',{cookie:{name,value,path:'/',secure:true,httpOnly:true}});
    await navigate('/dashboard/editor#profile');
    await waitFor('const input=document.querySelector(arguments[0]);return input?.value===arguments[1]&&!input.matches(":disabled");',[name,bobName]);
    await countEditor();
    await execute('const [selector,text]=arguments,input=document.querySelector(selector);input.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,text);input.dispatchEvent(new Event("input",{bubbles:true}));',[name,localSafari]);
    await clickText('.editor-heading button','完整预览');
    await waitFor('return document.querySelector("dialog[open] [data-site-section=profile] h1")?.textContent===arguments[0];',[localSafari]);
    const desktop=await execute('const node=document.querySelector("dialog[open] [data-full-site]");return {width:node.clientWidth,height:node.clientHeight};');
    assert.ok(desktop.width>660&&desktop.height>200);
    // Read-only monitoring records the actual Fetch replies. The request and
    // response both continue unchanged through the browser and Worker.
    await execute('const [path]=arguments, original=window.fetch;window.s48Read=[];window.fetch=async function(input,init){const url=new URL(typeof input==="string"?input:input.url,location.href);const method=init?.method??"GET";const reply=await original.call(this,input,init);if(url.pathname===path){const body=method==="GET"?await reply.clone().json():null;window.s48Read.push({method,status:reply.status,cache:reply.headers.get("cache-control"),site:body?.snapshot?.siteId,revision:body?.snapshot?.sections?.find(row=>row.section==="profile")?.revision});}return reply;};',[savedPreviewPath]);
    // Reserve both browser hops before selecting the saved source.
    take('textHTTP');take('textHTTP');
    const started=performance.now();
    await choose('来源','saved');
    await waitFor('return document.querySelector("dialog[open] [data-site-section=profile] h1")?.textContent===arguments[0];',[bobName]);
    const selectionToVisibleMs=Math.round(performance.now()-started);
    const replies=JSON.parse(await execute('return JSON.stringify(window.s48Read);'));
    assert.deepEqual(replies,[
      {method:'GET',status:200,cache:'private, no-store',site:owner.site,revision:1},
      {method:'HEAD',status:200,cache:'private, no-store'},
    ]);
    browser.network.push(...replies.map(({method,status})=>({browser:'Safari',method,path:savedPreviewPath,status})));
    await choose('设备','mobile');
    await choose('内容语言','en');
    await choose('缩放','85');
    await clickText('dialog[open] button','网站外观');
    await choose('配色','evergreen');
    await choose('字体','reading');
    await choose('排版','compact');
    await waitFor('const node=document.querySelector("dialog[open] [data-full-site]");return node?.dataset.siteLayout==="mobile"&&node.lang==="en"&&node.hasAttribute("data-site-scaled")&&node.dataset.previewPalette==="evergreen";');
    const mobile=await execute('const site=document.querySelector("dialog[open] [data-full-site]");return {width:site.getBoundingClientRect().width,height:site.clientHeight,scroll:site.scrollHeight,rootWidth:document.documentElement.scrollWidth,viewport:innerWidth};');
    assert.ok(mobile.width<=392&&mobile.scroll>mobile.height&&mobile.rootWidth<=mobile.viewport+2);
    await execute('document.querySelector(\'dialog[open] [data-preview-nav="contact"]\').click()');
    await waitFor('return document.querySelector("dialog[open] [data-full-site]")?.scrollTop>=100;');
    writeFileSync(join(browser.shots,'12-native-safari-mobile.png'),Buffer.from(await wire(session+'/screenshot','GET'),'base64'),{mode:0o600});
    browser.index.push({file:'screenshots/12-native-safari-mobile.png',label:'原生 Safari 英文手机预览，已保存 Bob 私人草稿'});
    await choose('来源','local');
    await choose('内容语言','zh');
    await waitFor('return document.querySelector("dialog[open] [data-site-section=profile] h1")?.textContent===arguments[0];',[localSafari]);
    await clickText('dialog[open] button','关闭预览');
    await waitFor('return !document.querySelector("dialog[open]")&&document.querySelector(arguments[0])?.value===arguments[1];',[name,localSafari]);
    assert.ok(await execute('return !performance.getEntriesByType("resource").some(r=>new URL(r.name).pathname==="/api/sites/resume-text/save");'));
    return {version:capabilities.browserVersion,desktop,mobile,replies,selectionToVisibleMs};
  } finally {
    try {await countEditor();} finally {await wire(session,'DELETE');}
  }
}
