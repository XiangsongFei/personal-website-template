import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { releasePeriod } from '../lib/publication/address-lifecycle.ts';
import { addressRoom, addressStore } from '../lib/company/address.mjs';
import { reviewOneCompany } from '../scripts/s5/company-pool.mjs';
import { personalPoolReview,trialLabel as slug } from '../scripts/s5/single-pool.mjs';

const checks = { ordinary:true,verifiedCompany:false,disputed:false,specialRights:false,
  routeClosed:true,cacheCleared:true,imagesRevoked:true,recoveryChecked:true };
const now = 1800000000000;
function setUp(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let time=now, abort=false;
  const storage={
    sql:{exec:(query,...args)=>({toArray:()=>db.prepare(query).all(...args)})},
    transactionSync(fn){
      db.exec('BEGIN');
      try {
        const result=fn();
        if(abort) throw Error('INTERRUPTION');
        db.exec('COMMIT');
        return result;
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const clock=()=>time;
  const authority={id:{name:addressRoom(slug)},storage};
  const owner=id();
  const run=(cmd,org=owner,epoch=4)=>addressStore(storage,clock)(
    {org,slug,epoch,active:true,confirmed:true,issuedAt:time,validUntil:time+5000},cmd);
  const pub={action:'publish',request:id(),publicationId:id(),version:3};
  assert.equal(run(pub).active,true);
  const withdrawn=run({action:'withdraw',version:4,request:id()});
  assert.equal(withdrawn.state,'withdrawn');
  assert.equal(withdrawn.until,null);
  const release=id();
  const pending=run({action:'release',request:release,version:5});
  assert.equal(pending.until,now+releasePeriod);
  const input={mode:'single-synthetic-v1',namespace:'company',owner,release,slug,request:id(),
    action:'review',epoch:pending.epoch,revision:pending.revision,floor:5,until:pending.until,
    approved:true,evidence:checks,issuedAt:pending.until,validUntil:pending.until+60000};
  return {run,pub,input,review:(plan=input,ctx=authority)=>reviewOneCompany(ctx,plan,clock),
    advance:n=>{time=n},interrupt:v=>{abort=v},authority};
}

test('no early return, no scheduled claim, two explicit actions, new owner inherits only the label',t=>{
  const {run,pub,input,review,advance,interrupt}=setUp(t);
  advance(input.until-1);
  assert.throws(()=>review());
  assert.equal(run().days,1);
  advance(input.until);
  assert.equal(run().state,'recovering');
  assert.equal(run().days,0);
  assert.throws(()=>run({action:'cancel',request:id(),version:6}));
  assert.throws(()=>run({action:'review',request:id(),version:6}));
  interrupt(true);
  assert.throws(()=>review(),/INTERRUPTION/);
  interrupt(false);
  assert.equal(run().state,'recovering');
  const free=review();
  assert.equal(free.state,'available');
  assert.deepEqual(review(),free);
  assert.throws(()=>review({...input,request:id()}));
  assert.throws(()=>run(pub));
  const hold={...input,action:'hold',request:id(),release:free.applied,
    owner:id(),epoch:free.epoch,revision:free.revision,until:null,floor:0};
  assert.throws(()=>review({...hold,owner:input.owner}));
  assert.throws(()=>review({...hold,release:id()}));
  const fresh=review(hold);
  assert.deepEqual(review(hold),fresh);
  assert.throws(()=>review({...hold,request:id(),owner:id()}));
  assert.throws(()=>review());
  assert.equal(fresh.state,'held');
  assert.equal(fresh.publicationId,null);
  const next=cmd=>run(cmd,hold.owner,fresh.epoch);
  assert.deepEqual(next().jobs,[]);
  assert.equal(next().floor,0);
  assert.equal(next().active,false);
  assert.throws(()=>next(pub));
  const published=next({action:'publish',request:id(),version:1,publicationId:id()});
  assert.equal(published.active,true);
  assert.notEqual(published.publicationId,pub.publicationId);
  assert.throws(()=>run());
});

test('old recovery requests, wrong namespace or stale independent state cannot recycle a label',t=>{
  const {run,input,review,advance,authority}=setUp(t);
  advance(input.until);
  assert.throws(()=>review(input,{...authority,id:{name:addressRoom('different')}}));
  for(const edit of [{approved:false},{mode:'automatic'},{namespace:'personal'},{epoch:5},
    {slug:'other-site'},{release:id()},{floor:4},{revision:1},{until:input.until-1},
    {requests:[input.request]},{issuedAt:input.until+1},{issuedAt:input.until-1},{validUntil:input.until}])
    assert.throws(()=>review({...input,...edit}));
  for(const key of ['routeClosed','cacheCleared','imagesRevoked','recoveryChecked'])
    assert.throws(()=>review({...input,evidence:{...checks,[key]:false}}));
  assert.throws(()=>review([input]));
  assert.equal(run().state,'recovering');
});

test('cancel before deadline retains only the name and invalidates the old receipt',t=>{
  const {run,input,review,advance}=setUp(t);
  advance(input.until-1);
  const held=run({action:'cancel',request:id(),version:6});
  assert.equal(held.state,'held');
  assert.equal(held.publicationId,null);
  advance(input.until);
  assert.throws(()=>review());
  assert.equal(run().active,false);
});
for(const edit of [{ordinary:false},{disputed:true},{specialRights:true},{verifiedCompany:true}]){
  test('flagged rights freeze a single name '+Object.keys(edit)[0],t=>{
    const {input,review,advance}=setUp(t);
    advance(input.until);
    const marked={...input,evidence:{...checks,...edit}};
    const frozen=review(marked);
    assert.equal(frozen.state,'frozen');
    assert.deepEqual(review(marked),frozen);
    assert.throws(()=>review(input));
    assert.throws(()=>review({...input,action:'hold',request:id(),owner:id(),
      release:frozen.applied,epoch:frozen.epoch,revision:frozen.revision,floor:0,until:null}));
  });
}
test('personal SQL is single-record, opt-in, synthetic, namespaced, time-limited and never executes here',()=>{
  const at=Date.now();
  const input={mode:'single-synthetic-v1',namespace:'personal',owner:id(),site:id(),slug,
    approved:true,issuedAt:at-1000,validUntil:at+59000,release:id(),epoch:id(),request:id(),evidence:checks};
  assert.match(personalPoolReview(input),/s5_reclaim_address/);
  for(const plan of [[input],{...input,slug:'private-name'},{...input,namespace:'company'},
    {...input,site:input.owner},{...input,validUntil:at-1},{...input,evidence:{...checks,cacheCleared:false}}])
    assert.throws(()=>personalPoolReview(plan));
});
