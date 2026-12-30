import {test} from 'node:test';
import assert from 'node:assert/strict';
import {batchBook} from '../lib/recruitment-review/lab-book.node.mjs';
const done=(b,index,estimated=1)=>b.finish(index,{index,status:'recorded',http:200,estimated});
test('independent ceilings include preflight and duplicates never reserve twice',()=>{
 const b=batchBook(':memory:');
 try{
  for(let i=1;i<=100;i++)done(b,b.reserve('c'+i,{i},1));
  assert.throws(()=>b.reserve('extra',{},1),/STOP/);
  assert.throws(()=>b.reserve('c1',{i:1},1),/DUPLICATE/);
  assert.throws(()=>b.reserve('c1',{i:2},1),/REQUEST_CONFLICT/);
 }finally{b.close();}
});
test('unknown, abnormal and exhausted reservations stop future requests',()=>{
 const b=batchBook(':memory:');
 try{
  const n=b.reserve('one',{},3000000000);
  assert.throws(()=>b.reserve('two',{},1),/STOP/);
  done(b,n);assert.throws(()=>b.reserve('two',{},1),/STOP/);
  assert.throws(()=>done(b,n),/MISMATCH/);
 }finally{b.close();}
 const c=batchBook(':memory:');
 try{
  c.reserve('sample',{},10);assert.throws(()=>done(c,1,11),/HELD/);
  assert.throws(()=>c.reserve('next',{},10),/STOP/);
  assert.equal(c.totals().reserved,10);
 }finally{c.close();}
});
