import {test}from'node:test';import assert from'node:assert/strict';
import {join} from 'node:path';import {tmpdir}from'node:os';import{mkdtempSync,rmSync}from'node:fs';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {usageBook}from '../lib/recruitment-review/usage.node.mjs';
const actor={org:'acme',actor:'alex',role:'owner',verified:true,active:true,canDraft:true};
const q={batch:'trial',task:'JD_GENERATE',version:'1',content:'fiction',request:'a',hold:70};
const config={membership:()=>actor,receipt:async()=>null};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'ecv-budget-'));
 t.after(()=>rmSync(dir,{recursive:true}));return join(dir,'local.db');
}
if(!isMainThread){
 const b=usageBook(workerData.file,config);
 try{parentPort.postMessage(b.reserve({...q,request:workerData.id}).dispatch);}
 catch(e){if(e.message!=='LIMIT')throw e;parentPort.postMessage(false);}
 finally{b.close();}
}else{
 test('two writers reserve before dispatch, no overshoot',async t=>{
  const file=fixture(t);const db=usageBook(file,config);t.after(()=>db.close());db.open('trial',2,100);
  const worker=id=>new Promise((ok,fail)=>{
   let message;const w=new Worker(new URL(import.meta.url),{workerData:{id,file}});
   w.once('message',v=>message=v);w.once('error',fail);w.once('exit',code=>code?fail(Error('failed worker')):ok(message));
  });
  const a=await Promise.all([worker('one'),worker('two')]);assert.deepEqual(a.sort(),[false,true]);
  assert.equal(db.report('trial').remaining,30);
 });
 test('unresolved survives restart and stale/incorrect receipts cannot release money',async t=>{
  const file=fixture(t);let b=usageBook(file,config);b.open('trial',2,100);assert.ok(b.reserve(q).dispatch);
  assert.equal(b.reserve(q).dispatch,false);assert.throws(()=>b.reserve({...q,content:'changed'}),/CONFLICT/);
  b.unknown('trial','a');b.close();let answer=()=>null;
  b=usageBook(file,{...config,receipt:async r=>answer(r)});t.after(()=>b.close());
  assert.equal((await b.reconcile('trial','a')).state,'unknown');assert.equal(b.report('trial').remaining,30);
  answer=r=>({...r,org:'wrong',amount:0,id:'wrong',final:true,state:'failed'});
  await assert.rejects(b.reconcile('trial','a'),/MISMATCH/);assert.equal(b.report('trial').remaining,30);
  answer=r=>({...r,amount:71,id:'excess',final:true,state:'completed'});
  await assert.rejects(b.reconcile('trial','a'),/MISMATCH/);assert.equal(b.report('trial').remaining,30);
  answer=r=>({...r,amount:9,id:'r1',final:true,state:'completed'});await Promise.all([b.reconcile('trial','a'),b.reconcile('trial','a')]);
  assert.equal(b.report('trial').remaining,91);assert.equal(b.reserve(q).dispatch,false);
  b.reserve({...q,request:'b'});answer=r=>({...r,amount:0,id:'r2',final:true,state:'failed'});
  await b.reconcile('trial','b');assert.equal(b.report('trial').remaining,91);
  assert.throws(()=>b.reserve({...q,hold:1,request:'c'}),/LIMIT/);
  assert.throws(()=>b.open('trial',30,900),/BATCH_CONFLICT/);
 });
 test('separate company and operator counters',t=>{
  const file=fixture(t);let m={...actor};const db=usageBook(file,{...config,membership:()=>m});t.after(()=>db.close());
  db.open('trial',2,100);db.reserve(q);m.actor='another';m.role='hr';assert.equal(db.report('trial').mine.calls,0);
  assert.equal(db.report('trial').team,undefined);m={...actor,org:'second'};db.open('trial',2,100);assert.equal(db.report('trial').team.calls,0);
  db.reserve(q);m.active=false;assert.throws(()=>db.report('trial'),/DENIED/);
 });
}
if(isMainThread)test('a delayed error cannot change the active employer’s reservation',async t=>{
 let who=actor,fail;
 const b=usageBook(fixture(t),{membership:()=>who,receipt:()=>new Promise((_,reject)=>{fail=reject;})});
 t.after(()=>b.close());
 b.open('trial',2,100);b.reserve(q);
 const pending=b.reconcile('trial','a');
 who={...actor,org:'other'};b.open('trial',2,100);b.reserve(q);
 fail(Error('interrupted'));await assert.rejects(pending,/interrupted/);
 assert.equal(b.reserve(q).state,'pending');assert.equal(b.report('trial').remaining,30);
 who=actor;assert.equal(b.reserve(q).state,'unknown');assert.equal(b.report('trial').remaining,30);
});
