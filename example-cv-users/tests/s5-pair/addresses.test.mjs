import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID as id} from 'node:crypto';
import {pair} from './fixture.mjs';
import {openWindow,eligible} from '../../scripts/s5/pair/window.mjs';
import {registration,suspension} from '../../scripts/s5/pair/addresses.mjs';

test('register two current Custom Domains only after independently matching both B2-shaped activations',()=>{
  const {scope,approval}=pair();
  approval.bindings.reverse();
  const [targets,proofs,start,end]=registration(scope,approval);
  assert.deepEqual(JSON.parse(targets),scope.sites.map(({slot,...target})=>target));
  assert.deepEqual(JSON.parse(proofs).map(p=>p.bindingId),approval.bindings.map(b=>b.bindingId).reverse());
  assert.equal(Date.parse(start),scope.from);
  assert.equal(Date.parse(end),scope.until);
  for(const patch of [{dns:false},{tls:false},{type:'route'},{closedStatus:200},{service:'example-cv-public'},
    {windowId:id()},{workerVersion:id()},{bindingId:approval.bindings[1].bindingId},{verifiedAt:scope.from-1}]){
    const bad=structuredClone(approval);
    Object.assign(bad.bindings[0],patch);
    assert.throws(()=>registration(scope,bad));
  }
  const replaced=structuredClone(approval);
  replaced.workerVersion=id();
  replaced.bindings.forEach(b=>b.workerVersion=replaced.workerVersion);
  assert.throws(()=>registration(scope,replaced));
  approval.observations[1].owner=approval.observations[0].owner;
  assert.throws(()=>registration(scope,approval));
});

test('expiry prevents enrollment but preserves a single generation-specific stop',()=>{
  const {scope,input,approval}=pair();
  const record={...scope.sites[0],windowId:scope.windowId,bindingId:approval.bindings[0].bindingId,
    verifiedAt:new Date(scope.from+100).toISOString()};
  const live={...record,enabled:true,exactMillis:true};
  input.until=Date.now()-1;
  input.slots.forEach(row=>row.approvedUntil=input.until);
  const expired=openWindow(input);
  assert.throws(()=>registration(expired,approval));
  assert.deepEqual(suspension(expired,record,live),[record.siteId,record.domainId,record.hostname,record.verifiedAt]);
  for(const patch of [{exactMillis:false},{enabled:false},{automatic:true},{domainId:id()},{bindingId:id()},
    {verifiedAt:new Date().toISOString()},{siteId:scope.sites[1].siteId}]){
    assert.throws(()=>suspension(expired,record,{...live,...patch}));
  }
});

test('two slots, a current grant and an active exact identity are mandatory',async()=>{
  const {scope,input,actor,admission}=pair();
  const signal=AbortSignal.timeout(5000);
  const check=value=>eligible(scope,actor,async()=>value,signal);
  assert.equal((await check(admission)).siteId,actor.siteId);
  for(const patch of [{uid:id()},{sid:id()},{grantId:id()},{active:false},{slot:2},{siteId:id()},
    {target:'other'},{windowId:id()},{expiresAt:Date.now()-1}]){
    await assert.rejects(check({...admission,...patch}));
  }
  await assert.rejects(eligible(scope,{...actor,uid:id()},async()=>assert.fail('third account'),signal));
  input.slots.push({slot:3,uid:id(),approvedUntil:input.until});
  assert.throws(()=>openWindow(input));
});

test('independent readback requires exact milliseconds, both sites and global closure',async()=>{
  const {bindRegistration}=await import('../../scripts/s5/pair/addresses.mjs');
  const {raw,records,rows}=pair();
  for(const patch of [{exactMillis:false},{defaultOff:false},{totalEnabled:3},{automatic:true},{enabled:false}]){
    assert.throws(()=>bindRegistration(raw,records,[rows[0],{...rows[1],...patch}]));
  }
  assert.throws(()=>bindRegistration(raw,records,rows.slice(1)));
  const stopped=bindRegistration(raw,records,rows.map((r,i)=>({...r,totalEnabled:1,enabled:i===1})),[rows[0].siteId]);
  assert.equal(stopped.generation(rows[0].siteId).enabled,false);
  assert.equal(stopped.generation(rows[1].siteId).enabled,true);
});
