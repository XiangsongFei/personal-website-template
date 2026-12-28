import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { chromium } from '../../.runtime/s8-tools/node_modules/playwright/index.mjs';
import { fixture } from './fixture.mjs';
import { origin, setup } from './worker.mjs';

const personal = '/dashboard?personal=1';
const company = '/dashboard/enterprise';
const staff = '/dashboard/management';
const documentHeaders = {Accept:'text/html','Sec-Fetch-Dest':'document'};
const out = process.env.P71_SHOTS ?? '.runtime/p71';
mkdirSync(out,{recursive:true});

async function visit(client, path, status, headers=documentHeaders, method='GET') {
  const r=await client.visit(path,undefined,method,headers);
  const body=await r.text();
  assert.equal(r.status,status,path);
  assert.match(r.headers.get('cache-control'),/no-store/);
  if (method==='HEAD') assert.equal(body,'');
  if (status===403 || status===503) {
    assert.equal(r.headers.get('cache-control'),'private, no-store');
    for (const name of ['cdn-cache-control','cloudflare-cdn-cache-control'])
      assert.equal(r.headers.get(name),'no-store');
    assert.equal(r.headers.get('referrer-policy'),'no-referrer');
    assert.equal(r.headers.get('x-content-type-options'),'nosniff');
    assert.equal(r.headers.get('location'),null);
    if (headers===documentHeaders && method==='GET') {
      assert.match(r.headers.get('content-type'),/^text\/html/);
      assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
      assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
      assert.match(body,/href="\/dashboard\?personal=1"/);
      assert.doesNotMatch(body,/data-team|data-ticket|staff-work|<script|\.invalid|secret-marker|reviewer|operations|service_role|PT503|workspaceDraftScope/i);
      if (status===403) {
        assert.match(body,/当前账号无法访问此工作台/);
        assert.doesNotMatch(body,/Try again|重新尝试/);
      } else {
        assert.match(body,/暂时无法核实访问权限/);
        assert.ok(body.includes('href="'+path.split('?')[0]+'"'));
      }
    } else assert.equal(body,'');
  }
  return {r,body};
}
async function privileged(f,tag,duty){
  const c=await f.session(tag);
  const {id}=await f.login(tag,false);
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${id}','${duty}',now()+interval '1 hour')`);
  return c;
}
test('P71 canonical document errors keep status and private headers; no changes to API, HEAD, RSC, unknown routes or files',async t=>{
  const base=await fixture(t);
  let down=false;
  const f=await setup(t,undefined,{...base,wire:async(path,...args)=>
    down && path==='/rpc/ecv_recruitment_v1' ? {status:503,body:{code:'PT503'}} : base.wire(path,...args)});
  await f.open();
  for(const path of ['/dashboard',company,staff]) {
    const r=await f.mf.dispatchFetch(origin+path,{headers:documentHeaders,redirect:'manual'});
    assert.equal(r.status,303);
    assert.equal(r.headers.get('location'),'/login');
    assert.equal(await r.text(),'');
  }
  const ordinary=await f.session('ordinary');
  await visit(ordinary,'/dashboard',200);
  await visit(ordinary,company,200);
  await visit(ordinary,staff+'?role=secret-marker',403);
  for (const duty of ['operations','review']) {
    const c=await privileged(f,duty,duty);
    assert.equal((await visit(c,'/dashboard',303)).r.headers.get('location'),staff);
    await visit(c,staff,200);
    await visit(c,company+'?next=secret-marker',403);
    const home=await visit(c,personal,200);
    assert.match(home.body,/href="\/dashboard\/management"/);
    await visit(c,company,403,documentHeaders,'HEAD');
    for(const path of [company,staff]){
      down=true;
      await visit(c,path+'?resume=secret-marker',503);
      await visit(c,path,503,documentHeaders,'HEAD');
      await visit(c,path,503,{...documentHeaders,RSC:'1'});
      down=false;
    }
  }
  for(const path of [staff+'/unknown',company+'/unknown',staff+'.rsc',company+'/', '/dashboard/files','/dashboard/shares','/dashboard/platform']) {
    const {body}=await visit(ordinary,path,404);
    assert.doesNotMatch(body,/当前账号无法访问此工作台|Try again|enterprise-shell|staff-work/);
  }
  await visit(ordinary,staff,403,{Accept:'application/json'});
  await visit(ordinary,staff,403,{...documentHeaders,'Sec-Fetch-Dest':'empty'});
  const blocked=await visit(ordinary,staff,405,documentHeaders,'POST');
  assert.equal(blocked.r.headers.get('allow'),'GET, HEAD');
  assert.equal(blocked.body,'');
  const denied=await ordinary.visit('/api/recruitment',{op:'reviewQueue'});
  assert.equal(denied.status,403);
  assert.deepEqual(await denied.json(),{unavailable:true});
  const owner=await f.session('org-owner');
  const write=async(c,op,fields)=>{
    const r=await c.visit('/api/recruitment',{op,request:crypto.randomUUID(),...fields});
    assert.equal(r.status,200,op);
    return r.json();
  };
  const review=await privileged(f,'independent','review');
  const {org}=await write(owner,'createOrg',{name:'Test organization'});
  await write(owner,'submitOrg',{org,revision:1});
  await write(review,'approve',{org,revision:2,human:true});
  let revision=3;
  for (const access of ['owner','admin','hr','viewer']) {
    const c=access==='owner'?owner:await f.session(access);
    if(c!==owner){
      const {application:id}=await write(c,'apply',{org});
      await write(owner,'admit',{org,id,revision:revision++,human:true,access});
    }
    await visit(c,company,200);
    await visit(c,staff,403);
    assert.doesNotMatch((await visit(c,personal,200)).body,/href="\/dashboard\/management"/);
  }
  // One ordinary account can be an owner and an active job seeker. Staff
  // duties still cannot be derived from either role.
  const spec={roles:[],cities:[],years:null,type:[],skills:['sql']};
  await write(owner,'saveDraft',{revision:0,spec});
  await write(owner,'publishCard',{revision:1,preview:spec,show:['skills'],agree:true,contact:false,search:true,consentVersion:2});
  await visit(owner,'/dashboard/recruitment',200);
  await visit(owner,company,200);
  await visit(owner,staff,403);
});

test('P71 Chrome displays real signed 403 and 503 documents, with accessible recovery paths',async t=>{
  const base=await fixture(t);
  let down=false;
  const f=await setup(t,undefined,{...base,wire:async(path,...args)=>
    down && path==='/rpc/ecv_recruitment_v1' ? {status:503,body:{code:'PT503'}} : base.wire(path,...args)});
  await f.open();
  const c=await privileged(f,'dot-review','review');
  const browser=await chromium.launch({
    ...(process.env.RECRUITMENT_BROWSER==='chrome'?{channel:'chrome'}:{}),
    args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  try {
    for (const status of [403,503]) {
      down=status===503;
      const path=down?staff:company;
      const {r,body}=await visit(c,path,status);
      // Replay only the denied document over loopback, without cookies,
      // to test browser error-page substitution independently of Playwright routing.
      const headers=Object.fromEntries(r.headers);
      delete headers['set-cookie'];
      const host=createServer((req,res)=>{
        if(req.url!==path){res.writeHead(404);res.end();return;}
        res.writeHead(status,headers);res.end(body);
      });
      await new Promise(done=>host.listen(0,'127.0.0.1',done));
      try {
        const p=await browser.newPage({locale:'zh-CN',viewport:{width:320,height:745}});
        const url='http://127.0.0.1:'+host.address().port+path;
        assert.equal((await p.goto(url)).status(),status);
        await p.getByRole('heading',{name:down?'暂时无法核实访问权限':'当前账号无法访问此工作台'}).waitFor();
        assert.equal(await p.getByRole('link').count(),down?2:1);
        for(const width of [320,390,768,1440]){
          await p.setViewportSize({width,height:800});
          assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          if (width===390) await p.screenshot({path:out+'/denial-'+status+'-zh.png'});
        }
        await p.locator('label[for=en]').click();
        await p.getByRole('heading',{name:down?'Access check unavailable':'Access to this workspace is restricted'}).waitFor();
        assert.equal(await p.getByRole('link',{name:'Personal dashboard'}).getAttribute('href'),personal);
        await p.setViewportSize({width:320,height:745});
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await p.screenshot({path:out+'/denial-'+status+'-en.png'});
        if(down) assert.equal(await p.getByRole('link',{name:'Try again'}).getAttribute('href'),staff);
        assert.equal((await p.reload()).status(),status);
        await p.getByRole('heading',{name:down?'Access check unavailable':'Access to this workspace is restricted'}).waitFor();
        await p.locator('label[for=zh]').click();
        assert.equal((await p.reload()).status(),status);
        await p.getByRole('heading',{name:down?'暂时无法核实访问权限':'当前账号无法访问此工作台'}).waitFor();
        await p.close();
      } finally {host.closeAllConnections();await new Promise(done=>host.close(done));}
    }
  } finally {await browser.close();}
});
