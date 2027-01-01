import test from 'node:test';
import assert from 'node:assert/strict';
import { compareJobs, manual } from '../../lib/matching/self-compare.mjs';
import { example, card } from './demo.mjs';

test('one self read, two jobs in input order, optional and waiver are not failures', async () => {
  const requests = [];
  const [a,b] = await compareJobs(example(), req => { requests.push(req); return card(); });
  assert.deepEqual(requests.map(r => r.op), ['compare']);
  assert.deepEqual(Object.keys(requests[0]).sort(), ['op','spec']);
  assert.deepEqual(a.map(r => r.status), ['confirmed','confirmed','verify','not-required','confirmed']);
  assert.deepEqual(b.map(r => r.status), ['verify','conflict','conflict']);
  assert.equal(a[0].jobQuote, '必需 · Python 或 SQL');
  assert.deepEqual(a[0].myQuotes,['SQL']);
  assert.deepEqual(b[0].myQuotes,[]);
  assert.equal(b[2].basis,'my-exclusive-preference');
  assert.deepEqual(b[2].myQuotes,['Shanghai']);
  assert.equal(b[1].jobQuote,'Required · at least 5 years');
  assert.deepEqual(b[1].myValues,[2]);
});
test('partial disclosure, no inferred negatives, no cross-call retained preferences',async () => {
  const input = example();
  input.preferences = [];
  input.authorizedFields = ['type'];
  const rows = (await compareJobs(input,card)).flat();
  assert.ok(rows.every(r => ['verify','not-required'].includes(r.status) && !r.myValues.length));
  input.authorizedFields = ['cities'];
  assert.equal((await compareJobs(input,card))[0][4].status,'verify');
  assert.equal((await compareJobs(input,card))[1][2].status,'confirmed');
});
test('independent required lines combine without changing OR scope',async () => {
  const input = example();
  input.jobs[0].conditions.unshift(manual('required','skills',['python']));
  const [rows] = await compareJobs(input,card);
  assert.deepEqual(rows.slice(0,2).map(r => r.status),['verify','confirmed']);
});
test('a revoked or absent authorized card cannot be compared', async () => {
  await assert.rejects(compareJobs(example(), () => ({current:null})), /unauthorized/);
});
for (const [name, change] of Object.entries({
  automatic:x=>x.action='auto', private:x=>x.resume='demo', contact:x=>x.authorizedFields.push('email'),
  other:x=>x.account='other', internal:x=>x.jobs[0].source='internal',
  tampered:x=>x.jobs[0].conditions[0].quote='Optional · SQL',
  extra:x=>x.jobs[0].conditions[0].email='nobody.invalid', skill:x=>x.jobs[1].conditions[0].values=['unlisted'],
  application:x=>x.apply=true, rank:x=>x.rank=true,
})) test('reject before self read · '+name, async () => {
  const x=example(); change(x);
  await assert.rejects(compareJobs(x, () => assert.fail('unexpected read')),/unauthorized/);
});
