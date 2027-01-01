import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, facts} from '../recruitment/fixture.mjs';
import {example} from './demo.mjs';
import {compareJobs} from '../../lib/matching/self-compare.mjs';

test('isolated PG17 self compare follows publication and withdrawal, excludes edited draft', async t => {
  const {open,change,post} = await fixture(t);
  await open();
  const read = req => post('a',req);
  const {revision} = await change('a','saveDraft',{spec:facts,revision:0});
  await assert.rejects(compareJobs(example(),read),/unauthorized/);
  await change('a','publishCard',{revision,search:true,contact:false,consentVersion:1,
    agree:true,show:['roles','skills'],preview:{...facts,years:null,cities:[],type:[]}});
  await change('a','saveDraft',{spec:{...facts,skills:['go']},revision:2});
  const [a,b] = await compareJobs(example(),read);
  assert.deepEqual(a[0].myQuotes,['SQL']);
  assert.equal(a[2].status,'verify');
  assert.equal(b[1].status,'verify');
  await change('a','pause',{revision:3});
  await assert.rejects(compareJobs(example(),read),/unauthorized/);
});
