import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {filesPath} from '../lib/assets/contract.ts';
import {j4RestoredHttpFixture} from './fixtures/j4-restore-http.mjs';

test('J4 Worker rechecks the restored catalog and streams only witnessed restored versions', {timeout:30000},async t=>{
  // Larger than the usual loopback receive window. The fixture emits the
  // HTTP response witness on finish, so the client must drain first.
  const bytes=Buffer.alloc(4*1024*1024,0x41);
  const fixture=await j4RestoredHttpFixture({profiles:[{name:'Recovered English.pdf',kind:'pdf-en',bytes}],
    artifact:process.env.J3_REHEARSAL_DIST??'dist'});
  t.after(fixture.close);
  const {alice,bob,former,dispatch,catalog,content,entries,traces,evidence,budget,requests}=fixture;
  const [{file,name}]=entries;
  const reads=()=>requests.filter(event=>event.layer==='storage').length;
  const rpcs=()=>requests.filter(event=>event.layer==='rpc').length;
  const get=actor=>content(file.assetId,actor);
  const listing=await catalog(alice);
  assert.equal(listing.status,200);
  assert.equal(listing.headers.get('cache-control'),'private, no-store');
  const listed=await listing.json();
  assert.deepEqual(listed.files.map(row=>row.name),[name]);
  assert.deepEqual(listed.capabilities,{png:false,pdf:false,reference:false});
  assert.deepEqual(listed.references,{'pdf-en':file.assetId});
  assert.deepEqual((await (await catalog(bob)).json()).files,[]);
  assert.equal((await catalog(former)).status,404);
  assert.equal((await catalog()).status,401);
  assert.equal(rpcs(),2);
  fixture.setVariant('wrong-catalog');
  assert.equal((await catalog(alice)).status,503);
  fixture.setVariant('correct');
  for(const actor of [former,bob])assert.equal((await get(actor)).status,404);
  assert.equal((await get()).status,401);
  assert.equal((await dispatch(filesPath+'/reference',{method:'POST',
    headers:{...alice.headers,origin:fixture.origin,'content-type':'application/json'},
    body:JSON.stringify({requestId:randomUUID(),slot:'pdf-en',assetId:null,expectedRevision:0})})).status,404);
  assert.equal(reads(),0);
  for(let i=0;i<2;i++){
    const response=await get(alice);
    assert.equal(response.status,200,i===0?'First original version':'Repeated original version');
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(response.headers.get('content-type'),file.mime);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
  assert.equal(new Set(traces).size,2);
  assert.equal(evidence.length,2);
  assert.ok(evidence.every(row=>row.nativeVersion===file.nativeVersion&&row.sha256===file.sha256));
  assert.doesNotMatch(JSON.stringify(evidence),/x-ecv-restore-ticket|authorization|cookie/i);

  fixture.setVariant('revoked');
  assert.equal((await catalog(alice)).status,403);
  assert.equal((await get(alice)).status,404);
  for(const issue of ['wrong-witness','wrong-bytes']){
    fixture.setVariant(issue);
    assert.equal((await get(alice)).status,503);
  }
  assert.equal(evidence.length,2);
  assert.equal(budget.filter(event=>event.nativeReads).length,5);
  fixture.setVariant('stalled');
  const pending=get(alice);
  await fixture.stalled;
  assert.equal(fixture.pending(),1);
  fixture.closeAdmission();
  assert.equal((await pending).status,503);
  assert.equal((await get(alice)).status,404);
  assert.equal((await catalog(alice)).status,404);
  assert.equal(reads(),6);
  assert.equal(fixture.pending(),0);
  assert.equal(evidence.length,2);
});
