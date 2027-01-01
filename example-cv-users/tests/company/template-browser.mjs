// Real React component + SQLite engine, with a synthetic session boundary.
// This is a fast local contrast, not a replacement for the Worker/PG test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {sampleCompany} from './sample.mjs';
import {poster} from './check-image.mjs';
import {createCompanyEngine} from '../../lib/company/service.mjs';
import {companyVisitor} from '../../lib/company/visitor.mjs';

const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);
const source=resolve('.');
const out=await build({stdin:{resolveDir:source,loader:'tsx',contents:`
 import {createRoot} from 'react-dom/client'
 import {CompanyEditor} from './app/dashboard/recruitment/company'
 import {UiLocaleProvider} from './app/_components/ui-locale'
 createRoot(document.getElementById('app')).render(
  <UiLocaleProvider pageTitle="dashboard" initialLocale={location.search==='?lang=en'?'en':'zh'}><CompanyEditor writable scope={'a'.repeat(64)}
   org={document.body.dataset.org}/></UiLocaleProvider>)`},
 bundle:true,outdir:'unused',platform:'browser',write:false,jsx:'automatic',
 define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'synthetic-path',setup(b){
  b.onResolve({filter:/^vinext\/shims\/navigation$/},()=>({path:'here',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function usePathname(){return location.pathname;}'}));
 }}]});
const built=ext=>out.outputFiles.find(x=>x.path.endsWith(ext)).text;
test('three templates, two languages, image staging, discard, grants, visitor coordinates and revoke',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec:(sql,...args)=>({toArray:()=>db.prepare(sql).all(...args)})},transactionSync(run){
  db.exec('BEGIN');try{const v=run();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}
 }};
 const service=createCompanyEngine(storage);
 const org=id(),actor=id(),origin='https://company-ui.example.invalid';
 const plan={org,slug:'island',epoch:1,validUntil:Date.now()+3600000};
 const team={org,state:'approved',role:'owner',expires:new Date(plan.validUntil).toISOString()};
 const draft=sampleCompany(),slot=draft.items[2].id;
 const save=cmd=>service.run(plan,actor,team,{org,...cmd},origin);
 assert.equal(save({action:'save',request:id(),expected:0,draft}).status,200);
 const status=()=>save({action:'load'}).body;
 const publicEnv={ECV_COMPANY_MODE:'editor-v1',ECV_COMPANY_PUBLIC:'visitor-v1',ECV_COMPANY_ORIGIN:origin,
  ECV_COMPANY_SITES:JSON.stringify([plan]),ECV_COMPANY_STORE:{getByName:()=>({
   visit:(_o,_e,pub,token,tier)=>service.visit(plan,pub,token,tier)})},
  ECV_COMPANY_REGISTRY:{fetch:()=>Response.json({...plan,confirmed:true,active:true,publicationId:status().published?.id})}};
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--no-proxy-server']});
 t.after(()=>browser.close());
 const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:970},serviceWorkers:'block'});
 let failingAsset;
 const navigations=new Map();
 const errors=[];
 ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.name)));
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==origin){errors.push('external');return route.abort();}
  if(u.pathname==='/dashboard/enterprise')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><link href="/editor.css" rel="stylesheet"></head><body data-org="'+org+'"><div id="app"></div><script src="/editor.js"></script></body></html>'});
  if(u.pathname==='/editor.js')return route.fulfill({contentType:'text/javascript',body:built('.js')});
  if(u.pathname==='/editor.css')return route.fulfill({contentType:'text/css',body:built('.css')});
  if(u.pathname==='/api/recruitment'&&req.method()==='POST'){
   const cmd=req.postDataJSON();
   assert.equal(cmd.org,org);assert.equal(cmd.op,'companySite');
   if(cmd.action==='asset'&&cmd.id===failingAsset){
    failingAsset=null;return route.fulfill({status:503,json:{code:'TEMPORARY'}});
   }
   const result=save(cmd);
   return route.fulfill({status:result.status,json:result.body});
  }
  if(u.pathname.startsWith('/company/')){
   const response=await companyVisitor(new Request(u),u,publicEnv);
   const body=Buffer.from(await response.arrayBuffer());
   if(req.isNavigationRequest())navigations.set(req,{status:response.status,bytes:body.byteLength});
   return route.fulfill({headers:Object.fromEntries(response.headers),status:response.status,body});
  }
  return route.fulfill({status:404});
 });
 const page=await ctx.newPage();page.setDefaultTimeout(6000);
 page.on('dialog',d=>d.accept());
 await page.goto(origin+'/dashboard/enterprise');
 const click=label=>page.getByRole('button',{name:label,exact:true}).first().click();
 const preview=page.frameLocator('.ecv-preview iframe');
 const active=async()=>page.waitForFunction(()=>!document.querySelector('.ecv-message')?.textContent?.includes('正在处理'));
 await click('素材与授权');
 const file=await poster(1280,800);
 await page.locator('input[type=file]').setInputFiles({name:'demo.png',mimeType:'image/png',buffer:file});
 const select=page.getByLabel('将新素材关联到');await select.selectOption(slot);
 await click('关联到草稿');
 assert.equal(status().draft.items[2].image,'');
 await preview.locator('#case img').waitFor();
 await click('取消修改');await preview.locator('#case img').waitFor({state:'detached'});
 await click('客户案例');
 const image=page.locator('.ecv-editor-item select').first();
 const asset=status().assets[0].id;
 await image.selectOption(asset);await click('保存草稿');
 await page.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor();
 await click('素材与授权');await click('允许公开此图');
 await page.getByText('授权已记录，需主动发布。',{exact:true}).waitFor();
 assert.equal(status().grants[slot],asset);assert.equal(status().published,null);
 await click('企业名片');
 for(const template of ['studio','careers','business']){
  await page.getByLabel('展示样式').selectOption(template);
  for(const lang of ['zh','en']){
   if(lang==='en')await click('切换预览语言');
   await preview.locator('body.'+template).waitFor();
   await preview.getByText(draft[lang].name,{exact:false}).first().waitFor();
   for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:960});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'outer '+lang+template+width);
    assert.ok(await preview.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth),'inner '+lang+template+width);
    if(process.env.ENTERPRISE_SHOTS&&[390,1440].includes(width))
     await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,template+'-'+lang+'-'+width+'.png'),fullPage:true});
   }
   assert.equal(await preview.locator('#case img').count(),1);
   if(lang==='en')await click('切换预览语言');
  }
 }
 await page.getByLabel('展示样式').selectOption('studio');await click('保存草稿');
 await page.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor();
 assert.equal(status().grants[slot],asset);assert.equal(status().draft.items[2].image,asset);
 await click('版本与发布');await click('提交审核');
 await page.getByRole('button',{name:'已提交',exact:true}).waitFor();
 await page.getByLabel('已审核双语内容、素材授权与发布范围').check();await click('发布官网');
 await page.getByText('发布回执',{exact:false}).first().waitFor();await active();
 const published=await ctx.newPage();published.setDefaultTimeout(6000);
 await published.goto(origin+'/company/island?lang=en');
 const thumb=published.locator('#case img');await thumb.scrollIntoViewIfNeeded();
 assert.equal(await thumb.evaluate(async img=>{await img.decode();return img.naturalWidth;}),640);
 const popup=published.waitForEvent('popup');await thumb.click();
 const full=await popup;await full.waitForLoadState('load');
 assert.equal(await full.locator('img').evaluate(async img=>{await img.decode();return img.naturalWidth;}),1280);
 const old=full.url();await full.close();
 await click('素材与授权');await click('撤销公开授权');
 await page.getByText('已撤销图片展示。',{exact:true}).waitFor();
 // Chromium can reject goto after it receives a zero-length HTTP error.
 // Require both the actual main-frame response and its original visitor bytes.
 const observed=[];
 function record(response){
  const request=response.request();
  if(request.isNavigationRequest()&&request.frame()===published.mainFrame()&&request.url()===old)
   observed.push(response);
 }
 published.on('response',record);
 try{
  const response=await published.goto(old);
  assert.equal(response.status(),404);
 }catch(error){
  if(!error.message.includes('net::ERR_HTTP_RESPONSE_CODE_FAILURE'))throw error;
  assert.equal(observed.length,1,error.message);
 }finally{
  published.off('response',record);
 }
 assert.equal(observed.length,1);
 assert.equal(observed[0].status(),404);
 assert.deepEqual(navigations.get(observed[0].request()),{status:404,bytes:0});
 const replacement=await poster(512,320);
 await page.locator('input[type=file]').setInputFiles({name:'brand.png',mimeType:'image/png',buffer:replacement});
 await select.selectOption('logo');await click('关联到草稿');
 assert.equal(status().draft.logo,'');
 await click('保存草稿');await page.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor();
 const brand=status().draft.logo;
 assert.ok(brand&&brand!==asset);assert.deepEqual(status().grants,{});
 // One unavailable picture must not prevent the next asset or discard edits.
 failingAsset=brand;
 await page.goto(origin+'/dashboard/enterprise?lang=en');
 await page.getByPlaceholder('Public company name').waitFor();
 await page.getByText('Some images could not be previewed.',{exact:false}).waitFor();
 await preview.locator('#case img').waitFor();
 assert.equal(await preview.locator('header img').count(),0);
 await click('Retry images');
 await preview.locator('header img').waitFor();
 await page.getByRole('alert').waitFor({state:'detached'});
 await page.getByRole('combobox',{name:'Logo',exact:true}).selectOption(asset);
 await click('Discard edits');
 assert.equal(await page.getByRole('combobox',{name:'Logo',exact:true}).inputValue(),brand);
 await page.getByRole('combobox',{name:'Logo',exact:true}).selectOption('');
 await click('Save draft');await page.getByText('Draft saved. Not published.',{exact:true}).waitFor();
 assert.equal(status().draft.logo,'');assert.equal(status().assets.length,2);
 assert.deepEqual(errors,[]);
});
