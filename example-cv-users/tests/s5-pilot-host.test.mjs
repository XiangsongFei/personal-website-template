import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotOrigin} from '../lib/publication/pilot-host.ts';
test('only exact verified production site addresses qualify',()=>{
  const host='alice.sites.example-cv.com';
  assert.equal(pilotOrigin('alice',host),'https://'+host);
  for(const other of ['bob.sites.example-cv.com','alice.sites.example.test','alice.example-cv.com',
    'admin.example-cv.com',host+'.invalid',host+':443',host+'/path',null])
    assert.equal(pilotOrigin('alice',other),null);
});
test('exclude reserved, noncanonical and nested labels',()=>{
  for(const slug of ['admin','api','www','cms-admin','xn--test','x.y','a','Alice','alice-','alice\n','x'.repeat(49)])
    assert.equal(pilotOrigin(slug,slug+'.sites.example-cv.com'),null);
});

import {readTextStatus} from '../lib/publication/text-review.ts';
test('status rejects cross-environment origins and mismatched configured hosts',()=>{
  const host='alice.sites.example-cv.com',siteId='11111111-1111-4111-8111-111111111111';
  const raw={status:{siteId,revision:1,snapshotId:null,sourceVersionId:null,verifiedOrigin:'https://'+host},
    slug:'alice',contact:false,links:false,publishedAt:'2026-01-01T00:00:00.000Z',pendingChanges:false};
  assert.equal(readTextStatus(raw,siteId,false,host).slug,'alice');
  for(const other of [undefined,'','bob.sites.example-cv.com'])assert.throws(()=>readTextStatus(raw,siteId,false,other));
  raw.status.verifiedOrigin='https://alice.sites.example.test';
  assert.throws(()=>readTextStatus(raw,siteId,false,host));
  assert.equal(readTextStatus(raw,siteId).slug,'alice');
});
