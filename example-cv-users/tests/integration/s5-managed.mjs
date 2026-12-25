// Explicit opt-in integration suite. Neither the database nor its API listens on TCP.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {TEST_ORIGIN,TEST_PASSWORD,TEST_OTP} from '../auth-fixture.mjs';
import {request} from '../helpers.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {resumeTextPath,textSections} from '../../lib/editor/resume-text.ts';
import {introductionPath,prepareIntroduction,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {j6OwnerPath as owner} from '../../lib/publication/j6-release-contract.ts';
import {textReviewPath as review,rehearsalOrigin} from '../../lib/publication/text-review.ts';

async function login(app,id){
  const ctx={mf:app,jar:new Map()};
  const reply=await request(ctx,'login',{email:'user-'+id+'@example.invalid',password:TEST_PASSWORD});
  assert.equal(reply.status,200);
  const cookies=()=>[...ctx.jar].map(row=>row.join('=')).join('; ');
  const head=await app.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{cookie:cookies()}});
  const scope=head.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[0-9a-f]{64}$/);
  async function call(path,body,code=200,extra={}){
    const response=await app.dispatchFetch(TEST_ORIGIN+path,{method:body?'POST':'GET',
      headers:{cookie:cookies(),[workspaceScopeHeader]:scope,Origin:TEST_ORIGIN,'Content-Type':'application/json',...extra},
      body:body?JSON.stringify(body):undefined});
    assert.match(response.headers.get('cache-control'),/no-store/);
    const value=await response.json();
    if(code===null)return {code:response.status,value};
    assert.equal(response.status,code,path+' expected '+code+' got '+response.status+' '+(value?.code??''));
    return value;
  }
  const {siteId}=await call(resumeTextPath+'/profile');
  const save=(section,content,expectedRevision=0,code)=>call(resumeTextPath+'/save',
    {section,siteId,content,expectedRevision,requestId:randomUUID()},code);
  const profile=(name,revision,code)=>{
    const data=sampleText('profile');
    data.translations.en.name=name;
    return save('profile',data,revision,code);
  };
  const prepare=(slug,revision=0,options={},code)=>call(review,{siteId,slug,revision,contact:false,links:false,email:false,...options},code);
  const command=(revision,source)=>({siteId,action:source?'publish':'withdraw',requestId:randomUUID(),
    publicationRevision:revision,sourceVersionId:source?.versionId??null});
  const raw=(path,method)=>app.dispatchFetch(TEST_ORIGIN+path,{method,redirect:'manual',headers:{cookie:cookies(),
    Origin:TEST_ORIGIN,'Content-Type':'application/json','X-Product-Text-Check':'1',[workspaceScopeHeader]:scope},
    body:method==='POST'?'{}':undefined});
  return {siteId,scope,raw,call,save,profile,prepare,command,refresh:()=>request(ctx,'refresh',{}),logout:()=>request(ctx,'logout',{})};
}

async function visit(app,slug,code=200){
  const result=await app.dispatchFetch(rehearsalOrigin(slug),{headers:{Accept:'application/json'}});
  assert.equal(result.status,code);
  for(const key of ['cache-control','cloudflare-cdn-cache-control','cdn-cache-control'])assert.equal(result.headers.get(key),'no-store');
  if(code===200)return result.json();
  assert.equal(await result.text(),'');
}

test('managed Worker, signed SQL, two users and locked saved versions',{timeout:150000},async t=>{
  const app=await managedApp(t);
  const a=await login(app,'a'),b=await login(app,'b');
  assert.notEqual(a.siteId,b.siteId);
  await t.test('password scope, anonymous denial, cross-site refusal and fresh workspace',async()=>{
    await a.call(review,null,401,{cookie:''});
    await a.call(review,null,409,{[workspaceScopeHeader]:b.scope});
    await b.call(savedPreviewPath,null,409,{[workspaceScopeHeader]:a.scope});
    await a.prepare('atlas',0,{siteId:b.siteId},403);
    await a.prepare('atlas',0,{basis:{}},400);
    await a.prepare('atlas',0,{},400);
    await b.call('/api/appearance',{siteId:a.siteId,requestId:randomUUID(),expectedRevision:0,appearance:defaultPreviewAppearance},403);
    assert.equal((await a.refresh()).status,200);
    assert.equal((await a.call(review)).siteId,a.siteId);
  });
  await t.test('managed introduction and nine section RPCs supply the exact review basis',async()=>{
    const initial=await a.call(introductionPath);
    const input=prepareIntroduction(initial,{zh:'城市地图与公共交通',en:'Urban maps & transit'},randomUUID());
    const reply=await a.call(introductionPath,input.body);
    assert.equal(reply.draft.revision,1);
    for(const section of textSections){
      const content=sampleText(section);
      assert.deepEqual((await a.save(section,content)).snapshot.content,content);
    }
    await b.profile('Bob Chen');
    const start=app.calls.length;
    const prepared=await a.prepare('atlas');
    assert.equal(prepared.text.introduction.record.translations.en,'Urban maps & transit');
    assert.equal(prepared.text.sections.find(row=>row.section==='links').revision,0);
    assert.deepEqual(app.calls.slice(start).filter(r=>r.op==='s5_release').map(r=>r.view),['source','source','review']);
    const fresh=await app.db.sql('SELECT saved_basis FROM cv_product_private.s5_reviews');
    assert.deepEqual(JSON.parse(fresh),{introduction:1,sections:Object.fromEntries(textSections.map(k=>[k,1]))});
    await b.call(owner,b.command(0,prepared),403);
    await a.profile('Changed while reviewing',1);
    await a.call(owner,a.command(0,prepared),409);
    await visit(app,'atlas',404);
  });
  await t.test('a committed save between preflight and database review is rejected under lock',async()=>{
    const n=await app.db.sql('SELECT count(*) FROM cv_product_private.s5_reviews');
    let fired=false;
    app.controls.before=async({args,op,actor,text})=>{
      if(op!=='s5_release'||args.view_key!=='review'||fired)return;
      fired=true;
      const content=sampleText('profile');
      content.translations.en.name='Latest saved';
      const input={siteId:a.siteId,section:'profile',requestId:randomUUID(),expectedRevision:2,content};
      await text(actor,'save_resume_text',{input,canonical:JSON.stringify(input)});
    };
    try{await a.prepare('atlas',0,{},409);}finally{delete app.controls.before;}
    assert.ok(fired);
    assert.equal(await app.db.sql('SELECT count(*) FROM cv_product_private.s5_reviews'),n);
    assert.equal((await app.inspect('a')).profile.en,'Latest saved');
  });
  await t.test('concurrent slug claims serialize and the losing site stays unpublished',async()=>{
    const both=[a,b];
    const commands=await Promise.all(both.map(async c=>c.command(0,await c.prepare('atlas'))));
    const replies=await Promise.all(both.map((c,i)=>c.call(owner,commands[i],null)));
    assert.deepEqual(replies.map(r=>r.code).sort(),[200,409]);
    const i=replies.findIndex(r=>r.code===200);
    const left=both[1-i];
    assert.equal((await left.call(review)).snapshotId,null);
    assert.equal((await visit(app,'atlas')).sections.profile.translations.en.name,i?'Bob Chen':'Latest saved');
    await left.call(owner,left.command(0,await left.prepare('harbor')));
    assert.equal(await app.db.sql('SELECT count(*) FROM cv_product_private.s5_events'),'2');
  });
  await t.test('old snapshots remain public until explicit confirmation; signed receipts survive restart',async()=>{
    const prior=await a.call(review),bob=await b.call(review);
    const slug=prior.slug;
    const page=await visit(app,slug);
    assert.doesNotMatch(JSON.stringify(page),/public-resume|欢迎联系|linkedin.com|github.com/);
    await a.profile('Version Two',3);
    assert.deepEqual(await visit(app,slug),page);
    const cmd=a.command(1,await a.prepare(slug,1,{email:true}));
    const results=await Promise.all([a.call(owner,cmd),a.call(owner,cmd)]);
    assert.deepEqual(results[0],results[1]);
    await app.restart(true);
    assert.deepEqual(await a.call(owner+'/receipt',cmd),results[0]);
    const next=await visit(app,slug);
    assert.equal(next.sections.profile.translations.en.name,'Version Two');
    assert.match(JSON.stringify(next),/public-resume/);
    assert.doesNotMatch(JSON.stringify(next),/github.com|欢迎联系/);
    await a.call(owner,a.command(2));
    await visit(app,slug,404);
    await a.profile('Republished',4);
    await a.call(owner,a.command(3,await a.prepare(slug,3)));
    assert.equal((await visit(app,slug)).publicationRevision,4);
    assert.deepEqual(await b.call(review),bob);
    assert.equal((await a.logout()).status,200);
    await a.call(review,null,401);
    const again=await login(app,'a');
    assert.equal((await again.call(review)).revision,4);
    await again.call(owner+'/receipt',cmd,403);
    assert.equal((await again.call(review)).siteId,a.siteId);
    assert.equal(await app.db.sql("SELECT count(*) FROM cv_product_private.revisions WHERE section NOT IN ('profile','introduction','contact','links','site-text','education','experience','projects','skills','awards')"),'0');
  });
});

test('synthetic signup requires password admission, expired sessions never reach signed release',async t=>{
  const app=await managedApp(t);
  const ctx={mf:app,jar:new Map()},email='new-pilot@example.invalid';
  assert.equal((await request(ctx,'register',{email,password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD})).status,200);
  const signup=await request(ctx,'verify-email',{email,token:TEST_OTP});
  assert.equal(signup.status,200);
  assert.equal(signup.body.next,'/login');
  assert.equal(app.calls.length,0);
  const result=await request(ctx,'login',{email,password:TEST_PASSWORD});
  assert.equal(result.status,200);
  assert.equal(result.body.workspace,'ready');
  const a=await login(app,'a');
  const sid=await app.db.sql(`SELECT sid FROM cv_product_private.s5_test_sessions WHERE owner_id='${app.auth.ids.A}'`);
  app.auth.expireSession(sid);
  const n=app.calls.length;
  await a.call(review,null,401);
  assert.equal(app.calls.length,n);
});

test('rotated pilot pins reject an existing cookie before session, refresh, preflight or private read',async t=>{
  const {digest}=await import('../../lib/config.ts');
  const app=await managedApp(t,{restricted:true});
  const a=await login(app,'a');
  assert.equal((await a.refresh()).status,200);
  app.controls.pins=await digest('isolated-users\0s5-owner\0'+app.auth.ids.B);
  await app.restart(false);
  const before=app.calls.length;
  for(const [path,method] of [['/dashboard','GET'],['/account','GET'],['/dashboard/editor','HEAD'],
    [resumeTextPath+'/profile','HEAD'],[savedPreviewPath,'GET'],['/api/account/session','GET'],['/api/account/refresh','POST'],[review,'GET']]){
    const result=await a.raw(path,method);
    assert.equal(result.status,403,path);
    assert.equal(result.headers.get('X-Product-Text-Check'),null);
    assert.equal(result.headers.getSetCookie().length,0);
    await result.arrayBuffer();
  }
  assert.equal(app.calls.length,before);
  assert.equal((await a.logout()).status,200);
});

test('signed saved preview uses three calls and refuses a change between its two collections',async t=>{
  const app=await managedApp(t);
  const a=await login(app,'a'),b=await login(app,'b');
  await a.profile('First profile');
  const start=app.calls.length;
  const first=await a.call(savedPreviewPath);
  assert.equal(first.snapshot.siteId,a.siteId);
  assert.equal(first.snapshot.sections.find(s=>s.section==='profile').content.translations.en.name,'First profile');
  assert.deepEqual(app.calls.slice(start).map(r=>r.view??r.op),['get_my_site','source','source']);
  let reads=0;
  app.controls.before=async({op,args})=>{
    if(op==='s5_release'&&args.view_key==='source'&&++reads===2)await a.profile('Updated',1);
  };
  try{
    const changed=await a.call(savedPreviewPath,null,409);
    assert.equal(changed.code,'PREVIEW_CHANGED');
    assert.equal(reads,2);
  }finally{delete app.controls.before;}
  const other=await b.call(savedPreviewPath);
  assert.equal(other.snapshot.siteId,b.siteId);
  assert.equal(other.snapshot.sections.find(s=>s.section==='profile').revision,0);
});
