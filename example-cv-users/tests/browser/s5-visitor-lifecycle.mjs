import {previewPath} from '../fixtures/s5-path-preview.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';
import {generalFixture,button,website} from '../fixtures/s5-general.mjs';
import {projection,isolatedVisibility,visitor} from '../fixtures/s5-visitor.mjs';
import {fill,reserve,profile,names} from './s5-general.mjs';
import {textReviewPath} from '../../lib/publication/text-review.ts';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {privateControl} from '../../scripts/s5/general-install.mjs';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
const site=slug=>'https://'+slug+'.sites.example-cv.com';
const main='paper-river-p7',second='ocean-library-p7';
const sum=text=>createHash('sha256').update(text).digest('hex');
const ready=p=>p.locator('.text-release[data-release-phase=ready]').waitFor();
const fresh=async c=>{await c.p.bringToFront();await c.p.goto(website);await ready(c.p);};
const panel=c=>c.p.locator('.text-release');
const status=async c=>(await c.api(textReviewPath)).body;
const review=async(c,slug,revision)=>(await c.api(textReviewPath,{siteId:c.target,slug,revision,
   contact:false,email:false,links:false})).body;
const accepted=(c,r)=>({siteId:c.target,sourceVersionId:r.versionId,publicationRevision:r.revision,action:'publish',
 requestId:randomUUID(),confirmation:{version:r.versionId,accept:true,languages:['zh','en']}});
const withdraw=c=>({siteId:c.target,action:'withdraw',sourceVersionId:null,requestId:randomUUID()});
async function send(c,action,drop=false){
 const p=c.p;
 await button(panel(c),action).click();
 const dialog=p.locator('dialog.publication-review[open]');
 await dialog.waitFor();
 const confirm=button(dialog,action);
 assert.ok(await confirm.isDisabled());
 if(action!=='撤回网站'){
   await dialog.locator('h1').waitFor();
   assert.ok(!(await dialog.innerText()).includes('secret-'));
   await dialog.locator('.public-nav-language').click();
   await dialog.getByRole('heading',{name:names[c.id][1],exact:true}).waitFor();
 }
 await dialog.getByRole('checkbox').check();
 if(drop){
   await confirm.click();
   await p.locator('[data-release-phase=unknown]').waitFor();
   await p.reload();
   await button(p,'核对原操作').click();
 }else{
   const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith(j6OwnerPath)&&r.request().method()==='POST'),confirm.click()]);
   assert.equal(r.status(),200);
   assert.equal((await r.json()).state,'confirmed');
 }
 await ready(p);
 await panel(c).getByText('操作已确认。',{exact:true}).waitFor();
}
test('P7 local-only signed lifecycle, projection and public metadata',{timeout:270000},async t=>{
 const g=await generalFixture(t,{enablePublish:true});
 const {f}=g;
 await f.sql(projection);
 await assert.rejects(f.sql(projection),{code:'42501'});
 await assert.rejects(f.sql("SET ROLE anon; SELECT cv_s5_gate.current_site('paper-river-p7')",'authenticator'),{code:'42501'});
 const viewer=await visitor(t,f);
 const c=await g.browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});
 const leaks=[];
 await c.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(![site(main),site(second)].includes(url.origin)){leaks.push('unexpected egress');return route.abort();}
   const r=await viewer.dispatchFetch(url.href,{method:req.method(),headers:{accept:'text/html'}});
   await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});
 });
 const v=await c.newPage();v.setDefaultTimeout(15000);
 const a=await g.login('a'),b=await g.login('b',390);
 await fill(a);await fill(b);
 assert.notEqual(a.target,b.target);
 await a.api('/api/appearance',{siteId:a.target,requestId:randomUUID(),appearance:{...defaultPreviewAppearance,hidden:['awards'],palette:'evergreen'},expectedRevision:0});
 await b.api('/api/appearance',{siteId:b.target,requestId:randomUUID(),appearance:{...defaultPreviewAppearance,palette:'indigo'},expectedRevision:0});
 await reserve(a,main);
 const taken=await b.api(j6OwnerPath+'/address',{action:'check',siteId:b.target,slug:main});
 assert.equal(taken.body.available,false);
 await b.api(j6OwnerPath+'/address',{action:'reserve',siteId:b.target,slug:main},409);
 await reserve(b,second);
 const secrets=[a.target,b.target,g.auth.ids.A,g.auth.ids.B,'@example.invalid','secret-a','secret-b','mailto:',
   '十月起接受跨学科合作','Open to new projects','example-cv-fixture','synthetic-fixture','draft_revision','session_id','requestId'];
 function safe(text){
  for(const marker of secrets)assert.ok(!text.includes(marker),'private marker found');
  assert.doesNotMatch(text,/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/i);
 }
 async function inspect(slug,person,rev,zh,expected=200){
  const url=site(slug);
  const json=await viewer.dispatchFetch(url+'/',{headers:{accept:'application/json',cookie:'untrusted=client'}});
  assert.equal(json.status,expected);
  assert.equal(json.headers.get('cache-control'),'no-store');
  const text=await json.text();safe(text);
  if(expected===200){
    const data=JSON.parse(text);
    assert.equal(data.publicationRevision,rev);
    assert.equal(data.sections.profile.translations.zh.name,zh);
    if(person==='a')assert.equal(data.sections.awards,undefined);
  }
  const hashes=[];
  for(const [path,lang] of [['/','zh-CN'],['/en','en']]){
    const r=await v.goto(url+path);
    assert.equal(r.status(),expected);
    assert.equal(r.headers()['cache-control'],'no-store');
    assert.equal(r.headers()['set-cookie'],undefined);
    const raw=await r.text();
    const csp=r.headers()['content-security-policy'];
    const nonce=csp?.match(/'nonce-([a-f0-9-]{36})'/)?.[1];
    assert.ok(nonce&&!secrets.includes(nonce),'expected an independent CSP nonce');
    assert.ok(raw.includes('nonce="'+nonce+'"'));
    // Exempt only the per-response script/style nonce verified against CSP.
    safe(raw.replaceAll('nonce="'+nonce+'"','nonce="[CSP]"'));
    if(expected===404){
      assert.ok(!raw.includes(zh));continue;
    }
    const name=path==='/'?zh:names[person][1];
    assert.equal(await v.locator('html').getAttribute('lang'),lang);
    assert.equal(await v.locator('h1').innerText(),name);
    assert.ok((await v.title()).includes(name));
    assert.ok((await v.locator('meta[property="og:title"]').getAttribute('content')).includes(name));
    assert.equal(await v.locator('link[rel=canonical]').getAttribute('href'),url+path);
    assert.equal(await v.locator('link[rel=alternate]').count()>=2,true);
    assert.ok((await v.locator('meta[name=description]').getAttribute('content')).length>0);
    assert.equal(await v.locator('script[type="application/ld+json"]').count(),0);
    if(person==='a')assert.doesNotMatch(raw,/公共服务设计奖|Civic design award/);
    hashes.push(sum(await v.locator('main').innerHTML()));
  }
  return hashes;
 }
 const none=(s,id)=>inspect(s,id,null,names[id][0],404);
 await none(main,'a');await none(second,'b');
 const closed=await review(a,main,0);
 await a.api(j6OwnerPath,accepted(a,closed),403);
 await isolatedVisibility(f);
 await assert.rejects(f.sql("SELECT * FROM cv_product_private.revisions",'s5_visitor'),{code:'42501'});
 await assert.rejects(f.sql("SELECT * FROM cv_product_private.s5_reviews",'s5_visitor'),{code:'42501'});
 await fresh(a);
 await t.test('explicit confirmation, separate addresses, lost receipt and duplicate prevention',async()=>{
   const r=await review(a,main,0);
   const bad=accepted(a,r);bad.confirmation.accept=false;
   await a.api(j6OwnerPath,bad,400);
   await b.api(j6OwnerPath,accepted(b,r),403);
   await none(main,'a');
   g.controls.drop=j6OwnerPath;
   await send(a,'发布网站',true);
   assert.equal(g.requests.filter(r=>r.path===j6OwnerPath&&r.status===200&&r.method==='POST').length,1);
   await fresh(b);await send(b,'发布网站');
   assert.equal((await status(a)).revision,1);
   assert.equal((await status(b)).revision,1);
 });
 const first=await inspect(main,'a',1,names.a[0]),independent=await inspect(second,'b',1,names.b[0]);
 await t.test('visitor JSON and HTML, reserved paths, language links, no private metadata',async()=>{
   for(const path of ['/sitemap.xml','/robots.txt','/api/account/session','/dashboard','/media/test','/?private=1']){
    const r=await viewer.dispatchFetch(site(main)+path);assert.equal(r.status,404);assert.equal(await r.text(),'');
   }
   const fallback='https://preview-path.example.invalid/p/'+main+'/';
   const local=await previewPath(viewer,new Request(fallback));
   assert.equal(local.status,200);
   const html=await local.text();
   const nonce=local.headers.get('content-security-policy')?.match(/'nonce-([a-f0-9-]{36})'/)?.[1];
   assert.ok(nonce&&!secrets.includes(nonce)&&html.includes('nonce="'+nonce+'"'));
   safe(html.replaceAll('nonce="'+nonce+'"','nonce="[CSP]"'));
   assert.ok(html.includes('rel="canonical" href="'+fallback+'"'));
   assert.ok(html.includes('class="public-nav-language" href="'+fallback+'en"'));
   assert.equal((await previewPath(viewer,new Request(fallback+'en'))).status,200);
   assert.equal((await previewPath(viewer,new Request('https://preview-path.example.invalid/dashboard'))).status,404);
   await v.goto(site(main)+'/');await v.reload();
   await v.screenshot({path:join(process.env.S5_EVIDENCE,'visitor-desktop.png'),fullPage:true});
   await v.locator('.public-nav-language').click();await v.waitForURL(site(main)+'/en');
   await v.setViewportSize({width:390,height:844});
   await v.screenshot({path:join(process.env.S5_EVIDENCE,'visitor-mobile.png'),fullPage:true});
   assert.ok(await v.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.deepEqual(leaks,[]);
   await f.sql(privateControl('suspend',g.auth.ids.A));
   await none(main,'a');
   assert.deepEqual(await inspect(second,'b',1,names.b[0]),independent);
   await f.sql(privateControl('resume',g.auth.ids.A));
 });
 await t.test('post-review edit, stale rejection and unchanged old public version',async()=>{
   await profile(a,'陆知遥 · 修订二');
   const stale=await review(a,main,1);
   await profile(a,'陆知遥 · 修订三');
   await a.api(j6OwnerPath,accepted(a,stale),409);
   assert.equal((await status(a)).pendingChanges,true);
   assert.deepEqual(await inspect(main,'a',1,names.a[0]),first);
 });
 await t.test('competing publishes and replay return one immutable revision',async()=>{
   const r=await review(a,main,1);
   const commands=[accepted(a,r),accepted(a,r)];
   const responses=await Promise.all(commands.map(cmd=>a.api(j6OwnerPath,cmd,null)));
   assert.deepEqual(responses.map(r=>r.code).sort(),[200,409]);
   const i=responses.findIndex(x=>x.code===200);
   assert.deepEqual((await a.api(j6OwnerPath,commands[i])).body,responses[i].body);
   assert.equal((await status(a)).revision,2);
   await inspect(main,'a',2,'陆知遥 · 修订三');
   assert.deepEqual(await inspect(second,'b',1,names.b[0]),independent);
 });
 await t.test('withdrawal, reserved address, republish and verified pointer after both restarts',async()=>{
   await fresh(a);await send(a,'撤回网站');await none(main,'a');
   assert.deepEqual(await inspect(second,'b',1,names.b[0]),independent);
   assert.equal((await status(a)).reservation.slug,main);
   await profile(a,'陆知遥 · 修订四');
   await fresh(a);await send(a,'重新发布');
   const final=await inspect(main,'a',4,'陆知遥 · 修订四');
   await g.logout(a);await g.logout(b);
   await g.restart();
   const anew=await g.login('a'),bnew=await g.login('b');
   assert.equal((await status(anew)).revision,4);assert.equal((await status(bnew)).revision,1);
   assert.deepEqual(await inspect(main,'a',4,'陆知遥 · 修订四'),final);
   assert.deepEqual(await inspect(second,'b',1,names.b[0]),independent);
   anew.target=a.target;await profile(anew,'停用后版本');
   const next=await review(anew,main,4);
   await f.sql('UPDATE cv_product_private.s5_policy SET publish_enabled=false');
   await anew.api(j6OwnerPath,accepted(anew,next),403);
   await anew.api(j6OwnerPath,{...withdraw(anew),publicationRevision:4});
   await none(main,'a');await inspect(second,'b',1,names.b[0]);
   await f.sql(privateControl('stop-public'));await none(second,'b');
   await g.logout(anew);await g.logout(bnew);
 });
 await c.close();assert.deepEqual(leaks,[]);
});
