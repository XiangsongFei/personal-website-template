import test from 'node:test';
import assert from 'node:assert/strict';
import {checkAddressRecovery} from '../scripts/s5/address-recovery-check.mjs';

function fixture(){
 const row={namespace:'personal',address:'a'.repeat(64),owner:'b'.repeat(64),epoch:'c'.repeat(64),
   sequence:4,event:'d'.repeat(64),state:'recovering',publication:null};
 const independent=[row,{...row,namespace:'company',owner:null,state:'available'}];
 return {version:1,readerPaused:true,writerPaused:true,independentCustody:true,mediaReconciled:true,
   cachePurged:true,retiredUrlsDenied:true,independent,restored:structuredClone(independent)};
}
test('offline compare never activates and does not depend on ordering',()=>{
 const state=fixture();
 state.restored.reverse();
 assert.deepEqual(checkAddressRecovery(state),{state:'READY_FOR_OPERATOR_REVIEW',compared:2,activation:false});
});
test('restored stale ownership, activated links, missing or mixed records remain held',()=>{
 for(const patch of [
  {sequence:2},{owner:'1'.repeat(64)},{epoch:'2'.repeat(64)},{event:'3'.repeat(64)},
  {state:'published',publication:'4'.repeat(64)},{publication:'5'.repeat(64)},{namespace:'company'}
 ]){
  const inv=fixture();Object.assign(inv.restored[0],patch);
  assert.equal(checkAddressRecovery(inv).state,'HOLD');
 }
 for(const key of Object.keys(fixture())){
  const inv=fixture();delete inv[key];assert.equal(checkAddressRecovery(inv).state,'HOLD');
 }
 const empty=fixture();empty.restored=[];empty.independent=[];
 assert.equal(checkAddressRecovery(empty).state,'HOLD');
});
