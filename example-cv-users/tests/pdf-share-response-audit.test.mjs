import assert from 'node:assert/strict';
import {Readable,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import test from 'node:test';
import {createShareResponseAudit} from '../scripts/s411-share/response-audit.mjs';

const token='test-only-split-token';
const metadata={route:'recipient_pdf',status:410,headers:{'cache-control':'private, no-store'},
  browser:'safari',hasBody:true};

async function send(audit,metadata,chunks){
  const received=[];
  const tap=audit.response(metadata);
  await pipeline(Readable.from(chunks.map(chunk=>Buffer.from(chunk))),tap,new Writable({
    write(chunk,_encoding,done){
      received.push(chunk);
      done();
    },
  }));
  assert.equal(Buffer.concat(received).toString(),chunks.join(''));
}

test('audits browser response headers and complete body without recording the token',async()=>{
  const audit=createShareResponseAudit();
  await send(audit,{...metadata,headers:{...metadata.headers,location:'/share/resume#'+token}},[
    'test-only-', 'split-token',
  ]);
  const report=audit.scan(new Set([token]));
  assert.deepEqual(report.browsers,{chrome:0,safari:1,other:0});
  assert.deepEqual(report.matches,[
    {index:0,route:'recipient_pdf',status:410,surface:'headers',matchedTokens:1},
    {index:0,route:'recipient_pdf',status:410,surface:'body',matchedTokens:1},
  ]);
  assert.ok(!JSON.stringify(report).includes(token));
});

test('refuses to certify dropped or encoded response bodies',async()=>{
  const limited=createShareResponseAudit({byteLimit:92});
  await send(limited,metadata,['a'.repeat(100)]);
  assert.throws(()=>limited.scan(new Set([token])),/in-memory limit/);

  const encoded=createShareResponseAudit();
  await send(encoded,{...metadata,headers:{'content-encoding':'gzip'}},['fixture']);
  assert.throws(()=>encoded.scan(new Set([token])),/decoded audit/);
});
