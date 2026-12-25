// Local browser only, all network intercepted; both public Workers execute
// exact source/bundle bytes; SQL is a disposable PG17.12 container.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {request as httpRequest} from 'node:http';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {generalFixture,button,website,editor} from '../fixtures/s5-general.mjs';
import {fill,reserve,profile,names} from './s5-general.mjs';
import {projection} from '../fixtures/s5-visitor.mjs';
import {protectSyntheticSessions,localSignedReader} from '../fixtures/s5-p74-reader.mjs';
import {p74Install,p74Control} from '../../scripts/s5/p74-install.mjs';
import {TARGET} from '../../lib/config.ts';

const shared='https://sites.example-cv.com';
const options={host:'127.0.0.1',port:0,modules:true,cf:false,compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat']};
const panel=p=>p.locator('.publication-workspace .text-release[data-release-phase=ready]');
async function submit(c,begin,confirm,checkName){
 const p=c.p;
 if(p.url()!==editor+'?preview=publication')await p.goto(editor+'?preview=publication');
 await panel(p).waitFor();
 await button(panel(p),begin).click();
 const dialog=p.locator('dialog.publication-review[open]');
 await dialog.waitFor();
 const ok=button(dialog,confirm);
 assert.ok(await ok.isDisabled());
 if(checkName){
  await dialog.getByRole('heading',{name:checkName,exact:true}).waitFor();
  assert.doesNotMatch(await dialog.innerText(),/secret-[ab]@/);
 }
 await dialog.getByRole('checkbox').check();
 await ok.click();
 await panel(p).getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
}
async function ingress(base,url,method){
 assert.equal(base.hostname,'127.0.0.1');
 return new Promise((ok,no)=>{
  const req=httpRequest(base,{method,headers:{host:new URL(url).host,'MF-Original-URL':url,accept:'text/html'}},res=>{
   const chunks=[];res.on('data',x=>chunks.push(x));res.on('error',no);
   res.on('end',()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
  });req.on('error',no);req.setTimeout(10000,()=>req.destroy());req.end();
 });
}
test('P74 actual two-owner browser / signed public read / update / withdrawal', {timeout:260000},async t=>{
 const g=await generalFixture(t,{selfPublish:true});
 const {f}=g;
 await f.sql(projection);
 await protectSyntheticSessions(f);
 await f.sql(p74Install(f.actorHash));
 const {readWire,key}=await localSignedReader(t,f);
 const controls=async op=>f.sql(p74Control(op));
 const errs=[];
 const reader=new Miniflare(convertV4MiniflareOptions({...options,
  script:readFileSync('scripts/s5/site-reader.mjs','utf8'),
  bindings:{SITE_READ_KEY:key.toString('ascii'),SITE_PUBLIC_KEY:'sb_publishable_SYNTHETIC_READER_ONLY'},
  async outboundService(req){
   try{
    assert.equal(req.url,'https://'+TARGET+'.supabase.co/rest/v1/rpc/ecv_s5_visit_v1');
    assert.equal(req.method,'POST');assert.equal(req.headers.get('apikey'),'sb_publishable_SYNTHETIC_READER_ONLY');
    assert.equal(req.headers.has('authorization'),false);assert.equal(req.headers.has('cookie'),false);
    const {payload,proof}=await req.json();
    return Response.json(await readWire(payload,proof));
   }catch(e){
    if(e.code==='PT404')return Response.json({code:'PT404'},{status:404});
    errs.push(e.code??e.name);return Response.json({code:'UNKNOWN'},{status:503});
   }
  }
 }));
 t.after(async()=>reader.dispose());await reader.ready;
 const visitor=new Miniflare(convertV4MiniflareOptions({...options,
   script:readFileSync(resolve(process.env.S5_VISITOR_BUILD_DIR,'index.js'),'utf8'),
   bindings:{SITE_VISIBILITY:'self-publish-v1'},
   serviceBindings:{SITE_READER:req=>reader.dispatchFetch(req)},
   outboundService(){errs.push('unexpected public egress');return new Response(null,{status:503});}
 }));
 t.after(async()=>{await visitor.dispose();assert.deepEqual(errs,[]);});
 const base=await visitor.ready;
 const c=await g.browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await c.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==shared){errs.push('unexpected browser egress');return route.abort();}
  const r=await ingress(base,url.href,req.method());
  await route.fulfill(r);
 });
 const v=await c.newPage();
 const a=await g.login('a'),b=await g.login('b',390);
 await fill(a);await fill(b,false);
 const aRoot=shared+'/coastal-dot',bRoot=shared+'/snow-dot';
 async function inspect(url,expected,name){
  const actual=await ingress(base,url,'GET');
  assert.equal(actual.status,expected);assert.match(actual.headers['cache-control'],/no-store/);
  if(expected===404)assert.equal(actual.body.length,0);
  // Chromium may reject navigation for a genuine empty 404. Independently
  // verify the loopback response, and accept only this precise browser error.
  let r;try{r=await v.goto(url);}catch(e){
   if(expected!==404||!String(e.message).includes('ERR_HTTP_RESPONSE_CODE_FAILURE'))throw e;
   return;
  }
  assert.equal(r.status(),expected);assert.match(r.headers()['cache-control'],/no-store/);
  if(name){await v.getByRole('heading',{name,exact:true}).waitFor();assert.doesNotMatch(await v.content(),/secret-[ab]@/);}
  else assert.equal((await v.locator('body').innerText()).trim(),'');
 }
 await inspect(aRoot,404);
 await controls('path-on');await controls('visitor-on');await controls('publish-on');
 await reserve(a,'coastal-dot');await reserve(b,'snow-dot');
 await submit(a,'发布网站','确认发布',names.a[0]);
 await submit(b,'发布网站','确认发布',names.b[0]);
 await inspect(aRoot,200,names.a[0]);await inspect(aRoot+'/en',200,names.a[1]);
 await inspect(bRoot,200,names.b[0]);
 if(process.env.S5_EVIDENCE){await v.screenshot({path:join(process.env.S5_EVIDENCE,'p74-shared-mobile.png'),fullPage:true});}
 await profile(a,'更新后的合成名称');await a.p.reload();await panel(a.p).waitFor();
 await inspect(aRoot,200,names.a[0]);
 await submit(a,'更新网站','确认更新','更新后的合成名称');
 await inspect(aRoot,200,'更新后的合成名称');
 await submit(a,'撤回网站','确认撤回');
 await inspect(aRoot,404);await inspect(aRoot+'/en',404);
 await inspect(bRoot,200,names.b[0]);
 await a.p.reload();await panel(a.p).waitFor();
 await submit(a,'重新发布','确认重新发布','更新后的合成名称');
 await inspect(aRoot,200,'更新后的合成名称');
 // The confirmed path stays pinned when a later domain state changes.
 // Both visitor shapes must fail closed; the owner must still be able to withdraw.
 await f.sql("UPDATE cv_product_private.s5_domains SET state='verified' WHERE slug='snow-dot'");
 await inspect(bRoot,404);
 await b.p.reload();await panel(b.p).waitFor();
 assert.match(await panel(b.p).innerText(),/暂停发布和更新/);
 await submit(b,'撤回网站','确认撤回');await inspect(bRoot,404);
 await f.sql("UPDATE cv_product_private.s5_domains SET state='reserved' WHERE slug='snow-dot'");
 await b.p.reload();await panel(b.p).waitFor();
 await submit(b,'重新发布','确认重新发布',names.b[0]);
 await inspect(bRoot,200,names.b[0]);
 await controls('publish-off');await a.p.reload();await panel(a.p).waitFor();
 await submit(a,'撤回网站','确认撤回');await inspect(aRoot,404);
 await controls('visitor-off');await inspect(bRoot,404);
 assert.equal(await f.sql("SELECT private_enabled AND NOT publish_enabled AND NOT visitor_enabled FROM cv_product_private.s5_policy"),'t');
 await c.close();
});
