import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {assemble,observeSite} from './collect.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const uid=randomUUID(),sid=randomUUID();

test('unknown or ambiguous site origin cannot become Stage 39',async()=>{
  for(const rows of [[],[{},{}],[{owner:hash(uid),session:hash(sid),provenance:hash('other')}]]){
    const calls=[];
    const reader={async query(text){calls.push(text);return {rows}}};
    await assert.rejects(observeSite(reader,uid,sid),assert.AssertionError);
    assert.match(calls[0],/READ ONLY$/);
    assert.equal(calls.at(-1),'ROLLBACK');
  }
});

test('raw observations remain separate, including conflicting or absent values',()=>{
  const event={writer:'w',reader:'r'};
  const native={winner:event,loser:event,rollback:{...event,attempt:'unknown'},stop:event,
    exit:{...event,reader:'exit'},overlap:{otherWriter:'w2',concurrent:false},committedAfterRetry:2};
  const service={stop:{fresh:'unknown'},first:{reply:'unknown'}};
  const connections={installer:'install',stopOperator:'stop',catalogReviewer:'catalog'};
  const operator={connections,stagingClosed:[false]};
  const snapshots={before:{},after:{},afterRollback:{},afterStop:{},afterExit:{winner:{history:'different'}}};
  const raw={native,service,operator,snapshots};
  const observed=assemble(raw);
  assert.equal(observed.overlap.concurrent,false);
  assert.equal(observed.winner.retry.committedActivations,2);
  assert.equal(observed.exit.winner.history,'different');
  assert.equal(observed.exit.phaseOne,undefined);
  assert.deepEqual(observed.exit.stagingClosed,[false]);
  assert.equal(observed.stop.fresh,'unknown');
  for(const invalid of ['admin',[null],{...connections,installer:' '},{...connections,stopOperator:'install'},
    {...connections,catalogReviewer:'exit'},{...connections,installer:'w2'},{...connections,stopOperator:'r'}]){
    operator.connections=invalid;
    assert.throws(()=>assemble(raw),assert.AssertionError);
  }
});
