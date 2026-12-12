import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ownerReleaseHost} from '../lib/publication/owner-site-release-contract.ts';
import {emptyTextContent,textSections} from '../lib/editor/resume-text.ts';
import {fixturePng,fixtureReplacementPng} from './fixtures/private-assets.mjs';
import {publicSites} from './fixtures/s5-public-sites.mjs';

function setup(t){
  const {alice,bob,mf}=publicSites();
  t.after(()=>mf.dispose());
  async function read(site,path='/',status=200,accept='application/json',method='GET'){
    const response=await mf.dispatchFetch(site.origin+path,{headers:{Accept:accept},method});
    assert.equal(response.status,status,site.origin+path);
    for(const key of ['Cache-Control','CDN-Cache-Control','Cloudflare-CDN-Cache-Control'])
      assert.equal(response.headers.get(key),'no-store');
    assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
    assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(response.headers.get('Cross-Origin-Resource-Policy'),'same-origin');
    if(method==='HEAD')assert.equal(await response.text(),'');
    return response;
  }
  const json=async site=>(await read(site)).json();
  const bytes=async(site,path)=>Buffer.from(await (await read(site,path)).arrayBuffer());
  async function html(site,path='/',status=200){
    const response=await read(site,path,status,'text/html');
    assert.equal(response.headers.get('Vary'),'Accept');
    assert.equal(response.headers.get('Content-Language'),path==='/en'?'en':'zh');
    const body=await response.text();
    const nonce=body.match(/<style nonce="([^"]+)">/)[1];
    assert.ok(response.headers.get('Content-Security-Policy').includes("'nonce-"+nonce+"'"));
    assert.match(body,/<meta name="robots" content="noindex,nofollow">/);
    return body.replaceAll(nonce,'NONCE');
  }
  return {alice,bob,read,json,bytes,html};
}

test('S5 draft, publication, replacement, withdrawal and deactivation preserve the other release',async t=>{
  const {alice,bob,read,json,bytes,html}=setup(t);
  const missing=await html(alice,'/',404);
  assert.equal(await (await read(alice,'/',404)).text(),'');
  alice.publish();
  bob.publish();
  const a=await json(alice),b=await json(bob);
  assert.deepEqual([a.publicationRevision,b.publicationRevision],[1,3]);
  assert.notEqual(alice.current.snapshotId,bob.current.snapshotId);
  assert.notEqual(a.appearance.palette,b.appearance.palette);
  assert.equal(Object.keys(a.sections).length,10);
  assert.equal(Object.keys(b.sections).length,10);
  const pages=site=>Promise.all(['/','/en'].map(path=>html(site,path)));
  const beforeA=await pages(alice),beforeB=await pages(bob);
  const first=a.files[0].url,other=b.files[0].url;
  assert.deepEqual(await bytes(alice,first),fixturePng);
  assert.deepEqual(await bytes(bob,other),fixtureReplacementPng);
  await read(bob,first,404);
  await read(alice,other,404);
  alice.draft.material.introduction.entries[0].translations.en='Private notes';
  alice.draft.basis.introduction++;
  alice.setImage(fixtureReplacementPng,'avatar');
  alice.draft.basis.files++;
  assert.deepEqual(await json(alice),a);
  assert.deepEqual(await pages(alice),beforeA);
  assert.deepEqual(await bytes(alice,first),fixturePng);
  alice.withdraw();
  assert.equal(await html(alice,'/',404),missing);
  assert.match(await html(alice,'/en',404),/Page not found/);
  await read(alice,'/en',404,'text/html','HEAD');
  await read(alice,first,404);
  assert.deepEqual(await json(bob),b);
  assert.deepEqual(await pages(bob),beforeB);
  assert.deepEqual(await bytes(bob,other),fixtureReplacementPng);
  alice.publish();
  const next=(await json(alice)).files[0].url;
  assert.match(await html(alice,'/en'),/Private notes/);
  assert.deepEqual(await bytes(alice,next),fixtureReplacementPng);
  await read(alice,first,404);
  alice.objects.clear();
  await read(alice,next,404);
  alice.enabled=false;
  assert.equal(await html(alice,'/',404),missing);
  bob.enabled=false;
  await read(bob,other,404);
  assert.equal(await html(bob,'/',404),missing);
});

test('S5 localized metadata uses projected text only and empty sections leave no navigation targets',async t=>{
  const {alice,html,read}=setup(t);
  const {material}=alice.draft;
  material.sections.profile.translations.en.name='Alice <A> & "B"';
  material.introduction.entries[0].translations.en='A "quoted" line\n& another <line>';
  alice.publish();
  const en=await html(alice,'/en');
  assert.match(en,/<title>Alice &lt;A&gt; &amp; &quot;B&quot; · Résumé<\/title>/);
  assert.match(en,/<meta name="description" content="A &quot;quoted&quot; line &amp; another &lt;line&gt;">/);
  assert.ok(en.includes('rel="canonical" href="'+alice.origin+'/en"'));
  assert.ok(en.includes('hreflang="zh-CN" href="'+alice.origin+'/"'));
  assert.ok((await html(alice)).includes('hreflang="en" href="'+alice.origin+'/en"'));
  assert.doesNotMatch(en,/林知夏|Bob Chen/);
  material.appearance.hidden=['introduction','projects'];
  material.files=[];
  alice.publish();
  assert.doesNotMatch(await html(alice,'/en'),/quoted|description|#projects|Summer in Shade/);
  for(const key of textSections)material.sections[key]=emptyTextContent(key);
  material.appearance.hidden=[];
  material.introduction.entries=[];
  alice.publish();
  const empty=await html(alice,'/en');
  assert.match(empty,/<h1>Résumé<\/h1>/);
  assert.doesNotMatch(empty,/<section |<footer |href="#(education|experience|projects|skills|awards|contact)"|Add your introduction/);
  alice.current.snapshot=null;
  assert.match(await html(alice,'/en',503),/Service unavailable/);
  assert.equal(await (await read(alice,'/',503)).text(),'');
});

test('S5 tenant matcher excludes the four existing hosts and isolated suffix',()=>{
  for(const hostname of ['example-cv.com','www.example-cv.com','admin.example-cv.com','cms-admin.example-cv.com',
    'alice.sites.example.test'])assert.equal(ownerReleaseHost.test(hostname),false,hostname);
  assert.equal(ownerReleaseHost.test('alice.sites.example-cv.com'),true);
});
