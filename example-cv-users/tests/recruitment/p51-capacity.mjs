import test from 'node:test';
import assert from 'node:assert/strict';
import { taskCapacity } from '../../lib/recruitment/task-capacity.ts';
const now = Date.parse('2026-12-27T00:00:00Z');
const valid = {provisioned:true, limit:20, used:19, active:1, slots:2, expires:'2026-12-28T00:00:00Z'};
test('P51 absent, invalid, expired and unallocated capacity never becomes an entitlement', () => {
  for (const row of [undefined,{...valid,expires:'invalid'},{...valid,slots:null},
    {...valid,expires:new Date(now).toISOString()},{...valid,provisioned:false},
    {...valid,used:21},{...valid,active:-1},{...valid,limit:1.1},{...valid,slots:'2'}]) {
    const {create,activate,prepare,execute} = taskCapacity(row,now);
    assert.deepEqual([create,activate,prepare,execute],[false,false,false,false]);
  }
});
test('P51 no ledger in action flags, no double billing for a prepared confirmation', () => {
  const result = taskCapacity({...valid, ledger:[{occurred:'private'}]},now);
  assert.deepEqual(result,{create:true,activate:true,prepare:true,execute:true,reason:'available'});
  assert.deepEqual(taskCapacity({...valid,used:20},now),{create:false,activate:true,prepare:false,execute:true,reason:'exhausted'});
  assert.deepEqual(taskCapacity({...valid,active:2},now),{create:true,activate:false,prepare:true,execute:true,reason:'full'});
  assert.equal(taskCapacity({...valid,active:3},now).execute,false);
});
