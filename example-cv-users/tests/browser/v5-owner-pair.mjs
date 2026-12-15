// After npm run build: S47_PLAYWRIGHT_MODULE=... node tests/browser/v5-owner-pair.mjs <new.json>
// Synthetic only. The browser runs the normal UI; Worker and receivers use
// the candidate fixture. No real Access, database, cookie export or live URL.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {stagingCandidateFixture} from '../fixtures/staging-candidate.mjs';
import {STAGING_CANDIDATE} from '../../lib/staging-candidate.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {ownerSetupPath,readOwnerSetupCall,setupFingerprint} from '../../lib/site/owner-setup-contract.ts';

const {origin}=STAGING_CANDIDATE;
assert.equal(origin,'https://app.staging.example.invalid');
assert.ok(process.argv[2]);
const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
const f=await stagingCandidateFixture();
const errors=[],records=[];
const snapshot=()=>structuredClone({
  activations:f.events.activations,sites:[...f.sites],receipts:[...f.setups],drafts:[...f.drafts],
});
const calls=()=>f.setupActors.filter(row=>row.action!=='status');
let browser;

async function login(slot){
  const context=await browser.newContext({serviceWorkers:'block',locale:'zh-CN'});
  await context.route('**/*',async route=>{
    const req=route.request();
    try{
      assert.equal(new URL(req.url()).origin,origin);
      const body=req.postDataBuffer();
      const res=await f.mf.dispatchFetch(req.url(),{method:req.method(),headers:await req.allHeaders(),
        redirect:'manual',...(body?{body}:{})});
      const headers=Object.fromEntries(res.headers);
      if(res.headers.has('set-cookie'))headers['set-cookie']=res.headers.getSetCookie().join('\n');
      await route.fulfill({status:res.status,headers,body:Buffer.from(await res.arrayBuffer())});
    }catch(error){
      errors.push(error.message);
      await route.abort();
    }
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/login');
  await page.locator('input[name=email]').fill('user-'+slot.toLowerCase()+'@example.invalid');
  await page.locator('input[name=password]').fill(TEST_PASSWORD);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.waitForURL(origin+'/dashboard');
  const uid=f.auth.ids[slot],siteId=f.sites.get(uid);
  assert.ok(siteId);
  await page.goto(origin+'/dashboard/website');
  const granted=f.appliedActors.filter(row=>row.uid===uid);
  assert.equal(granted.length,1);
  assert.ok(granted[0].sid);
  return {slot,page,uid,siteId,sid:granted[0].sid};
}

async function activate({slot,page,uid,siteId,sid}){
  const name='Isolated '+slot,slug='paired-owner-'+slot.toLowerCase();
  await page.getByRole('button',{name:'激活网站',exact:true}).click();
  await page.locator('#site-name').fill(name);
  await page.locator('#site-slug').fill(slug);
  const actions=page.locator('.website-guide-actions');
  for(let i=0;i<2;i++)await actions.getByRole('button',{name:'下一步',exact:true}).click();
  const before=snapshot(),offset=calls().length,started=Date.now();
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+ownerSetupPath&&r.request().method()==='POST'),
    actions.getByRole('button',{name:'激活网站',exact:true}).click(),
  ]);
  assert.equal(response.status(),200);
  const raw=response.request().postData();
  const {args}=readOwnerSetupCall({action:'create',args:JSON.parse(raw)});
  const {requestId}=args;
  assert.equal(args.slug,slug);
  assert.equal(args.name,name);
  const scope=await response.request().headerValue(workspaceScopeHeader);
  assert.ok(scope);
  assert.equal(await response.headerValue(workspaceScopeHeader),scope);
  const reply=await response.json();
  assert.deepEqual(reply,{state:'created',siteId,requestId});
  await page.locator('.website-summary summary').click();
  await page.getByText(siteId,{exact:true}).waitFor();
  assert.deepEqual(calls().slice(offset),[{action:'create',uid,sid,requestId}]);
  const after=snapshot(),fingerprint=await setupFingerprint(args);
  assert.equal(after.activations,before.activations+1);
  assert.deepEqual(before.sites,after.sites);
  assert.deepEqual(before.drafts,after.drafts);
  assert.deepEqual(f.setups.get(uid),{...args,fingerprint});
  records.push({started,finished:Date.now(),slot,uid,sid,step:'activate',raw,status:200,reply,before,after});
  return {page,slot,uid,sid,scope,raw,reply,receipt:JSON.stringify({requestId,fingerprint})};
}

// Only replay a confirmed original from this same live synthetic context.
// For the other owner, only query a receipt. Never post another owner's create.
async function check(actor,peer,step){
  const {page,slot,uid,sid}=actor;
  const replay=step==='confirmed-repeat',stale=step==='stale-scope';
  const foreign=stale||step==='foreign-receipt';
  const raw=replay?actor.raw:foreign?peer.receipt:actor.receipt;
  const before=snapshot(),offset=calls().length,started=Date.now();
  const result=await page.evaluate(async ({origin,path,header,scope,raw})=>{
    if(location.origin!==origin)throw Error('unexpected origin');
    const r=await fetch(path,{method:'POST',credentials:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json',[header]:scope},body:raw});
    return {status:r.status,reply:await r.json(),scope:r.headers.get(header)};
  },{origin,path:ownerSetupPath+(replay?'':'/receipt'),header:workspaceScopeHeader,
    scope:stale?peer.scope:actor.scope,raw});
  const {status,reply}=result;
  const after=snapshot();
  assert.deepEqual(before,after);
  assert.deepEqual(calls().slice(offset),stale?[]:[{
    action:replay?'create':'resolve',uid,sid,requestId:JSON.parse(raw).requestId,
  }]);
  assert.equal(result.scope,stale?null:actor.scope);
  if(stale)assert.deepEqual({status,reply},{status:409,reply:{state:'workspace-changed'}});
  // UNKNOWN alone does not prove denial. Require the actor trace, unchanged
  // state above, and a subsequent successful own-key lookup in this session.
  else if(foreign)assert.deepEqual({status,reply},{status:503,reply:{state:'unknown'}});
  else assert.deepEqual({status,reply},{status:200,reply:actor.reply});
  records.push({started,finished:Date.now(),slot,uid,sid,step,raw,status,reply,before,after});
}

try{
  browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
  const a=await login('A'),b=await login('B');
  assert.notEqual(a.siteId,b.siteId);
  for(const {uid} of [a,b])assert.equal(f.drafts.get(uid).publication.state,'unpublished');
  const alice=await activate(a),bob=await activate(b);
  for(const field of ['uid','sid','scope'])assert.notEqual(alice[field],bob[field]);
  assert.notEqual(alice.reply.requestId,bob.reply.requestId);
  for(const [actor,peer] of [[alice,bob],[bob,alice]]){
    for(const step of ['confirmed-repeat','stale-scope','foreign-receipt','own-receipt']){
      await check(actor,peer,step);
    }
  }
  assert.equal(f.appliedActors.length,2);
  assert.equal(f.events.activations,2);
  assert.equal(f.setups.size,2);
  assert.deepEqual([...errors,...f.errors,...f.events.external],[]);
  writeFileSync(process.argv[2],JSON.stringify({source:'synthetic-worker-fixture',records},null,2)+'\n',
    {flag:'wx',mode:0o600});
  console.log('SYNTHETIC ONLY',browser.version(),records.map(r=>r.slot+' '+r.step+' '+r.status).join('\n'));
}finally{
  try{await browser?.close();}finally{await f.mf.dispose();}
}
