import assert from 'node:assert/strict';
import {Readable,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import test from 'node:test';
import {gzipSync} from 'node:zlib';
import {createShareResponseAudit} from '../scripts/s411-share/response-audit.mjs';

const token='test-only-split-token';
const metadata={route:'recipient_pdf',status:410,headers:{'cache-control':'private, no-store'},
  browser:'safari',hasBody:true};

async function send(audit,metadata,chunks){
  const received=[];
  const tap=audit.response(metadata);
  const parts=chunks.map(chunk=>Buffer.from(chunk));
  await pipeline(Readable.from(parts),tap,new Writable({
    write(chunk,_encoding,done){
      received.push(chunk);
      done();
    },
  }));
  assert.deepEqual(Buffer.concat(received),Buffer.concat(parts));
}

test('audits browser response headers and complete body without recording the token',async()=>{
  const audit=createShareResponseAudit();
  await send(audit,{...metadata,headers:{...metadata.headers,location:'/share/resume#'+token}},[
    'test-only-', 'split-token',
  ]);
  const report=await audit.scan(new Set([token]));
  assert.deepEqual(report.browsers,{chrome:0,safari:1,other:0});
  assert.deepEqual(report.matches,[
    {index:0,route:'recipient_pdf',status:410,surface:'headers',matchedTokens:1},
    {index:0,route:'recipient_pdf',status:410,surface:'body',matchedTokens:1},
  ]);
  assert.ok(!JSON.stringify(report).includes(token));
});

test('detects the audit memory limit and unreadable encodings',async()=>{
  const limited=createShareResponseAudit({byteLimit:92});
  await send(limited,metadata,['a'.repeat(100)]);
  await assert.rejects(limited.scan(new Set([token])),/in-memory limit/);

  const encoded=createShareResponseAudit();
  await send(encoded,{...metadata,headers:{'content-encoding':'gzip'}},['fixture']);
  assert.equal((await encoded.scan(new Set([token]))).unreadable,1);
});

test('correlates ingress and decodes encoded leaks without treating authorized bearer as a leak',async()=>{
  const audit=createShareResponseAudit();
  const requestId=audit.request({method:'GET',url:'/share/resume/pdf',
    headers:{authorization:'Bearer '+token},browser:'safari'});
  const encoded=gzipSync(token.replaceAll('-', '%2D'));
  await send(audit,{...metadata,requestId,headers:{'content-encoding':'gzip'}},[encoded]);
  const report=await audit.scan(new Set([token]));
  assert.deepEqual([report.requests,report.responses,report.missing,report.uncorrelated,report.interrupted],[1,1,0,0,0]);
  assert.deepEqual(report.matches,[{index:0,route:'recipient_pdf',status:410,surface:'decoded body',matchedTokens:1}]);
  assert.equal(report.index[0].bodyBytes,encoded.length);
  assert.match(report.index[0].bodySha256,/^[a-f0-9]{64}$/);
});

test('waits for an in-flight body and reports a declared length mismatch',async()=>{
  const audit=createShareResponseAudit();
  const requestId=audit.request({method:'GET',url:'/share/resume/pdf',headers:{},browser:'safari'});
  const proof=audit.scan(new Set([token]));
  await send(audit,{...metadata,requestId,headers:{'content-length':'99'}},['fixture']);
  const report=await proof;
  assert.equal(report.interrupted,1);
  assert.equal(report.missing,0);
});

test('retains only redacted, incomplete evidence after an early stop',async()=>{
  const audit=createShareResponseAudit();
  assert.equal(await audit.scanAfterStop(new Set()),undefined);
  const request={method:'GET',url:'/share/resume/pdf',headers:{},browser:'safari'};
  const requestId=audit.request(request);
  await send(audit,{...metadata,requestId},[token]);
  audit.request(request);

  const proof=await audit.scanAfterStop(new Set([token]));
  assert.equal(proof.completed,false);
  assert.equal(proof.tokensChecked,1);
  assert.equal(proof.workerResponses.missing,1);
  assert.deepEqual(proof.workerResponses.matches,[
    {index:0,route:'recipient_pdf',status:410,surface:'body',matchedTokens:1},
  ]);
  assert.ok(!JSON.stringify(proof).includes(token));
  assert.equal(await audit.scanAfterStop(new Set([token])),undefined);
});

test('records redacted capture immediately and scans already captured bytes when a token becomes known',async()=>{
  const evidence=[];
  const audit=createShareResponseAudit({recordCapture:entry=>evidence.push(entry)});
  const requestId=audit.request({method:'GET',url:'/share/resume/pdf',headers:{},browser:'safari'});
  audit.response({...metadata,requestId},Buffer.from(token));
  assert.equal(evidence[0].state,'captured');
  audit.registerToken(token);
  assert.equal(evidence[1].state,'scanned');
  assert.equal(evidence[1].matches[0].matchedTokens,1);
  assert.throws(()=>audit.assertNoMatch(),/SHARE_BEARER_LEAK/);
  assert.ok(!JSON.stringify(evidence).includes(token));
  const final=await audit.scan(new Set([token]));
  assert.equal(final.scanned,1);
});
