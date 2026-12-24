import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {TEST_PASSWORD,TEST_ORIGIN} from './auth-fixture.mjs';
import {request} from './helpers.mjs';
import {rehearsal} from './fixtures/s5-rehearsal.mjs';
import {emptyTextContent,resumeTextPath} from '../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../lib/editor/saved-preview.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {j6OwnerPath} from '../lib/publication/j6-release-contract.ts';
import {rehearsalOrigin,textReviewPath} from '../lib/publication/text-review.ts';
import {setup} from './fixtures/product-text.mjs';

async function users(t){
  const f=await rehearsal();
  t.after(()=>f.mf.dispose());
  async function login(id){
    const ctx={mf:f.mf,jar:new Map()};
    assert.equal((await request(ctx,'login',{email:'user-'+id+'@example.invalid',password:TEST_PASSWORD})).status,200);
    const cookie=[...ctx.jar].map(row=>row.join('=')).join('; ');
    const scope=(await f.mf.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{cookie}})).headers.get(workspaceScopeHeader);
    assert.ok(scope);
    async function call(path,body,expected=200,headers={}){
      const response=await f.mf.dispatchFetch(TEST_ORIGIN+path,{method:body?'POST':'GET',headers:{
        cookie,Origin:TEST_ORIGIN,'Content-Type':'application/json',[workspaceScopeHeader]:scope,...headers},
        body:body?JSON.stringify(body):undefined});
      assert.equal(response.status,expected,path+' returned '+response.status+' expected '+expected);
      assert.match(response.headers.get('cache-control'),/no-store/);
      return response.json();
    }
    const details=()=>call(textReviewPath);
    const {siteId}=await details();
    const save=(section,content,expectedRevision=0,code)=>call(resumeTextPath+'/save',
      {section,siteId,content,expectedRevision,requestId:randomUUID()},code);
    const profile=(name,revision,code)=>{
      const content=emptyTextContent('profile');
      content.translations.zh.name=name;
      content.translations.en.name='English '+name;
      return save('profile',content,revision,code);
    };
    const review=(slug,revision=0,code=200,extra={})=>call(textReviewPath,
      {siteId,slug,revision,links:false,contact:false,...extra},code);
    const command=(publicationRevision,sourceVersionId=null)=>({siteId,action:sourceVersionId?'publish':'withdraw',
      requestId:randomUUID(),sourceVersionId,publicationRevision});
    return {scope,siteId,call,details,profile,save,review,command,logout:()=>request(ctx,'logout',{})};
  }
  return {f,a:await login('a'),b:await login('b')};
}

test('text review rejects unknown origins, reserved addresses, empty sites and cross-workspace actions',async t=>{
  const {a,b,f}=await users(t);
  for(const slug of ['admin','assets','hr','a.b','abc-','www','alice/','a@b','Alice','a'.repeat(49),'xn--test']){
    assert.equal(rehearsalOrigin(slug),null);
    await a.review(slug,0,400);
  }
  await a.review('alice',0,400);
  await a.review('alice',0,403,{siteId:b.siteId});
  await a.review('alice',0,400,{text:'unsaved'});
  await a.call(textReviewPath,null,409,{[workspaceScopeHeader]:b.scope});
  await a.call(savedPreviewPath,null,409,{[workspaceScopeHeader]:b.scope});
  await a.call(savedPreviewPath,null,401,{cookie:''});
  await b.call('/api/appearance',{siteId:a.siteId,requestId:randomUUID(),expectedRevision:0,appearance:defaultPreviewAppearance},403);
  await a.profile('Alice');
  const {versionId}=await a.review('alice');
  await b.call(j6OwnerPath,a.command(0,versionId),403);
  await b.call(j6OwnerPath,b.command(0,versionId),403);
  await a.call(j6OwnerPath,a.command(0,versionId),403,{origin:'https://elsewhere.invalid'});
  await a.logout();
  await a.call(textReviewPath,null,401);
  assert.equal(f.accounts.get(f.auth.ids.A).revision,0);
});

test('immutable version selection, slug race, receipts, hidden text, withdrawal and independent republish',async t=>{
  const {a,b,f}=await users(t);
  const visit=async(slug,expected=200,suffix='')=>{
    const response=await f.mf.dispatchFetch(rehearsalOrigin(slug)+suffix,{headers:{accept:'text/html'}});
    assert.equal(response.status,expected);
    for(const key of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])assert.equal(response.headers.get(key),'no-store');
    return response.text();
  };
  await a.profile('Alice');
  await b.profile('Bob');
  const links=emptyTextContent('links');
  links.shared.email='chosen@example.test';
  await a.save('links',links);
  const contact=emptyTextContent('contact');
  contact.translations.zh={availability:'private-only'};
  await a.save('contact',contact);
  const stale=await a.review('alice');
  await a.profile('Alice One',1);
  await a.profile('stale',1,409);
  await a.call(j6OwnerPath,a.command(0,stale.versionId),409);
  const prepared=await a.review('alice');
  const competing=await b.review('alice');
  await visit('alice',404);
  const publish=a.command(0,prepared.versionId);
  assert.equal((await a.call(j6OwnerPath+'/receipt',publish)).state,'unknown');
  const first=await a.call(j6OwnerPath,publish);
  assert.deepEqual(await a.call(j6OwnerPath,publish),first);
  assert.deepEqual(await a.call(j6OwnerPath+'/receipt',publish),first);
  await a.call(j6OwnerPath,{...publish,sourceVersionId:stale.versionId},409);
  await b.call(j6OwnerPath,b.command(0,competing.versionId),409);
  await b.review('alice',0,409);
  await b.call(j6OwnerPath,b.command(0,(await b.review('bob')).versionId));
  const html=await visit('alice');
  assert.match(html,/Alice One/);
  assert.doesNotMatch(html,/chosen@example|private-only|请填写个人介绍|Bob|dashboard|user-a@/);
  assert.ok(!html.includes(a.siteId));
  await a.profile('Alice Two',2);
  assert.equal((await a.details()).pendingChanges,true);
  assert.match(await visit('alice'),/Alice One/);
  const next=await a.review('alice',1,200,{links:true});
  await a.call(j6OwnerPath,a.command(1,next.versionId));
  assert.match(await visit('alice',200,'/en'),/English Alice Two/);
  assert.match(await visit('alice'),/chosen@example/);
  assert.doesNotMatch(await visit('alice'),/private-only/);
  await a.call(j6OwnerPath,a.command(1),409);
  await a.call(j6OwnerPath,a.command(2));
  assert.doesNotMatch(await visit('alice',404),/Alice Two|chosen@example/);
  await visit('alice',404,'/en');
  assert.equal((await f.mf.dispatchFetch(rehearsalOrigin('alice'))).status,404);
  assert.match(await visit('bob'),/Bob/);
  assert.equal((await a.details()).snapshotId,null);
  assert.match(JSON.stringify(await a.call(savedPreviewPath)),/Alice Two/);
  await b.review('alice',1,409);
  await a.profile('Alice Three',3);
  await a.call(j6OwnerPath,a.command(3,next.versionId),409);
  await a.call(j6OwnerPath,a.command(3,(await a.review('alice',3)).versionId));
  assert.match(await visit('alice'),/Alice Three/);
  assert.doesNotMatch(await visit('alice'),/Alice Two|chosen@example/);
  assert.equal((await a.details()).revision,4);
  assert.equal((await b.details()).revision,1);
});

test('production-shaped managed account cannot reach rehearsal or project public text',async t=>{
  const f=await setup(t);
  const client=f.client();
  await client.login('user-a@example.invalid');
  assert.equal((await client.visit(textReviewPath)).status,404);
  assert.equal((await client.visit(j6OwnerPath)).status,404);
  assert.equal((await f.mf.dispatchFetch(rehearsalOrigin('alice'))).status,421);
});

test('anonymous JSON and HTML withhold headings and navigation belonging to opted-out sections',async t=>{
  const {a,f}=await users(t);
  const profile=emptyTextContent('profile');
  Object.assign(profile.translations.zh,{name:'林知夏',contactFocusHeading:'private-focus',emailActionLabel:'private-email'});
  profile.translations.en.contactStatusHeading='private-status';
  await a.save('profile',profile);
  const labels=emptyTextContent('site-text');
  labels.navigation.zh={projects:'private-nav',contact:'private-contact'};
  labels.translations.en={projectHeading:'private-title',kaggleLabel:'private-link'};
  await a.save('site-text',labels);
  await a.call('/api/appearance',{siteId:a.siteId,requestId:randomUUID(),expectedRevision:0,
    appearance:{...defaultPreviewAppearance,hidden:['projects']}});
  const review=await a.review('alice');
  await a.call(j6OwnerPath,a.command(0,review.versionId));
  for(const accept of ['application/json','text/html']){
    const result=await f.mf.dispatchFetch(rehearsalOrigin('alice'),{headers:{accept}});
    assert.equal(result.status,200);
    const body=await result.text();
    assert.match(body,/林知夏/);
    assert.doesNotMatch(body,/private-(focus|status|email|nav|contact|title|link)/);
  }
  assert.match(JSON.stringify(await a.call(savedPreviewPath)),/private-focus/);
});
