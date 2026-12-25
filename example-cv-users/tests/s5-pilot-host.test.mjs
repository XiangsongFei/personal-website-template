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
