import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {configuration} from '../lib/config.ts';
import {v5Receivers,drain} from '../ops/v5/services.mjs';
import {workerVersion} from '../ops/v5/worker.mjs';
import {renderV5} from '../ops/v5/render.mjs';

test('an unbound checkout has no V5 Worker, service or SQL target',()=>{
  for(const fn of [()=>configuration({USERS_MODE:'hosted-staging-v5'}),v5Receivers,workerVersion,renderV5])
    assert.throws(fn,/V5_NOT_APPROVED/);
});

test('drain waits for an in-flight response and closes all three loopback listeners',{timeout:5000},async t=>{
  let received,finish;
  const pending=new Promise(resolve=>{received=resolve;});
  const servers=Array.from({length:3},()=>createServer((req,res)=>{
    finish=()=>res.end('done');
    received();
  }));
  t.after(async()=>{if(finish)finish();await drain(servers.filter(s=>s.listening));});
  for(const s of servers){
    s.listen(0,'127.0.0.1');
    await once(s,'listening');
  }
  const result=fetch('http://127.0.0.1:'+servers[1].address().port,{signal:AbortSignal.timeout(3000)});
  await pending;
  const closed=drain(servers);
  finish();
  finish=undefined;
  assert.equal(await (await result).text(),'done');
  await closed;
  assert.ok(servers.every(s=>!s.listening));
});
