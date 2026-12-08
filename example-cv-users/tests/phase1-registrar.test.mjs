import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registrarServer } from '../ops/phase1/registrar.mjs';

test('Phase 1 registrar socket sends the original proof once and has no retry route', async t=>{
  const directory=mkdtempSync(join(tmpdir(),'phase1-registrar-'));
  const socketPath=join(directory,'registrar.sock');
  const received=[];
  const server=registrarServer(async proof=>{
    received.push(proof);
    if(proof.failed)throw new Error('UNKNOWN');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});
  t.after(()=>new Promise(resolve=>server.close(()=>{rmSync(directory,{recursive:true,force:true});resolve();})));
  const submit=(path,body,headers={})=>new Promise((resolve,reject)=>{
    const req=request({socketPath,path,method:'POST',agent:false,headers:
      {'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),...headers}},res=>{
      res.resume();res.once('end',()=>resolve(res.statusCode));
    });
    req.once('error',reject);req.end(body);
  });
  assert.equal(await submit('/register','{"intent":"original"}'),204);
  assert.equal(await submit('/register','{"failed":true}'),503);
  assert.equal(await submit('/retry','{"failed":true}'),404);
  assert.equal(await submit('/register','{"a":1,"a":2}'),503);
  assert.equal(await submit('/register','{}',{authorization:'Bearer unwanted.fixture.value'}),404);
  assert.deepEqual(received,[{intent:'original'},{failed:true}]);
});
