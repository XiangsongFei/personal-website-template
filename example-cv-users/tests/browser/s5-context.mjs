import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {TEST_PASSWORD} from '../auth-fixture.mjs';

export const origin='https://localhost:8795';
export async function openBrowser(t,mf){
  const {chromium}=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
  const browser=await chromium.launch({channel:process.env.S5_CHANNEL});
  console.log('Chromium',browser.version());
  const errors=[];
  let pending='initializing browser';
  const abort=()=>{
    console.error('Aborting Chrome during',pending);
    void browser.close().catch(error=>errors.push(error.message));
  };
  t.signal.addEventListener('abort',abort,{once:true});
  const output=process.env.S5_EVIDENCE;
  mkdirSync(output,{recursive:true});
  t.after(async()=>{
    t.signal.removeEventListener('abort',abort);
    await browser.close();
    assert.deepEqual(errors,[]);
  });
  return async (width=1440)=>{
    pending='new browser context';
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block',locale:'zh-CN'});
    context.setDefaultTimeout(6000);
    const requests=[];
    const faults={};
    context.on('page',page=>{
      page.on('pageerror',error=>errors.push(error.message));
      page.on('console',message=>{
        if(message.type()==='error'&&!message.text().startsWith('Failed to load resource:'))errors.push(message.text());
      });
    });
    pending='route setup';
    await context.route('**/*',async route=>{
      const r=route.request(),url=new URL(r.url()),method=r.method();
      const path=url.pathname;
      try{
        assert.ok(url.origin===origin||/^https:\/\/[a-z0-9-]+\.sites\.example\.test$/.test(url.origin),url.origin);
        if(faults.before===path&&method==='POST'){
          delete faults.before;
          return route.abort('connectionfailed');
        }
        const headers=await r.allHeaders();
        delete headers['accept-encoding'];
        const start=Date.now();
        const response=await mf.dispatchFetch(url.href,{method,headers,redirect:'manual',body:r.postDataBuffer()??undefined});
        const body=Buffer.from(await response.arrayBuffer());
        const out=Object.fromEntries(response.headers);
        if(response.headers.has('set-cookie'))out['set-cookie']=response.headers.getSetCookie().join('\n');
        delete out['content-encoding'];
        delete out['content-length'];
        requests.push({method,path,status:response.status});
        if(Date.now()-start>1000)console.log('Slow local request',method,path,Date.now()-start,'ms');
        if(faults.hold&&path==='/api/ai/suggest'){
          faults.hold.started.resolve();
          await faults.hold.resume.promise;
        }
        if(faults.drop===path&&method==='POST'){
          delete faults.drop;
          return route.abort('connectionfailed');
        }
        return route.fulfill({status:response.status,headers:out,body});
      }catch(error){errors.push(error.message);return route.abort();}
    });
    pending='new page';
    const page=await context.newPage();
    pending='browser actions';
    const shot=name=>page.screenshot({path:join(output,name+'.png')});
    async function login(id){
      await page.goto(origin+'/login');
      await page.locator('input[name=email]').fill('user-'+id+'@example.invalid');
      await page.locator('input[name=password]').fill(TEST_PASSWORD);
      await page.locator('.account-form button[type=submit]').click();
      await page.waitForURL('**/dashboard');
    }
    return {context,page,login,requests,faults,shot};
  };
}

export async function editProfile(page,zh,en){
  await page.goto(origin+'/dashboard/editor#profile');
  for(const [locale,value] of Object.entries({zh,en})){
    await page.locator('[data-edit-field="name"][data-edit-locale="'+locale+'"]').fill(value);
  }
  await page.locator('.editor-save').click();
  await page.locator('.editor-change-summary').getByText(/已保存草稿|Draft saved/).first().waitFor();
}

// Record just the authenticated product tab, never a context or desktop.
// The original, unrecorded tab performs every login and logout.
export async function withProductPage(client,run){
  const {context,page:account}=client;
  assert.equal(account.url(),origin+'/dashboard');
  const page=await context.newPage();
  const video=process.env.S5_UX_VIDEO==='1';
  let started=false;
  try{
    // Narrow the existing context allowlist further on this tab. A redirect
    // to an authentication document must fail before that page is rendered.
    await page.route('**/*',route=>{
      const request=route.request();
      if(request.isNavigationRequest()){
        const {origin:host,pathname}=new URL(request.url());
        const product=host===origin&&['/dashboard','/dashboard/editor','/dashboard/website'].includes(pathname);
        const visitor=/^https:\/\/[a-z0-9-]+\.sites\.example\.test$/.test(host)&&['/','/en'].includes(pathname);
        if(!product&&!visitor)return route.abort('blockedbyclient');
      }
      return route.fallback();
    });
    await page.goto(origin+'/dashboard');
    await page.locator('.dashboard-overview-intro h1').waitFor();
    assert.equal(await page.locator('input[type=password],.account-form').count(),0);
    if(video){
      assert.ok(page.screencast,'Recording requires Playwright page.screencast');
      await page.screencast.start({path:join(process.env.S5_EVIDENCE,'managed-ux.webm'),
        size:{width:1440,height:900}});
      started=true;
    }
    await run(page);
  }finally{
    try{if(started)await page.screencast.stop();}
    finally{await page.close();}
  }
}
