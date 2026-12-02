import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export const j4RunPattern=/^j4-[a-f0-9]{16}$/;
const uuid4=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const owners=['alice','bob'];
const ownerPair=make=>Object.fromEntries(owners.map(slot=>[slot,make(slot)]));
const sequence=count=>Array.from({length:count},()=>randomUUID());

export function newJ4RunInputs(run){
  assert.match(run,j4RunPattern,'J4_INPUT_RUN');
  return {
    run,
    sourceRunId:randomUUID(),
    accounts:Object.fromEntries([...owners,'worker'].map(slot=>[slot,{
      email:run+'-'+slot+'@example.invalid',uid:randomUUID(),
    }])),
    siteKeys:ownerPair(()=>randomUUID()),
    sourceProofIds:ownerPair(()=>randomUUID()),
    fileKeys:{uploads:sequence(6),references:sequence(9)},
    project:{entries:sequence(3),saves:sequence(3)},
    restoreGrants:ownerPair(()=>({grantId:randomUUID(),proofId:randomUUID()})),
  };
}

export function verifyJ4RunInputs(inputs,run){
  assert.match(run,j4RunPattern,'J4_INPUT_RUN');
  function fields(value,names){
    assert.ok(value&&typeof value==='object'&&!Array.isArray(value),'J4_INPUT_OBJECT');
    assert.deepEqual(Object.keys(value).sort(),[...names].sort(),'J4_INPUT_FIELDS');
  }
  fields(inputs,['run','sourceRunId','accounts','siteKeys','sourceProofIds','fileKeys','project','restoreGrants']);
  assert.equal(inputs.run,run,'J4_INPUT_BOUND_RUN');
  const keys=[inputs.sourceRunId];
  fields(inputs.accounts,[...owners,'worker']);
  for(const [slot,account] of Object.entries(inputs.accounts)){
    fields(account,['email','uid']);
    assert.equal(account.email,run+'-'+slot+'@example.invalid','J4_INPUT_ACCOUNT');
    keys.push(account.uid);
  }
  for(const pair of [inputs.siteKeys,inputs.sourceProofIds]){
    fields(pair,owners);
    keys.push(...Object.values(pair));
  }
  fields(inputs.fileKeys,['uploads','references']);
  fields(inputs.project,['entries','saves']);
  for(const [values,count] of [[inputs.fileKeys.uploads,6],[inputs.fileKeys.references,9],
    [inputs.project.entries,3],[inputs.project.saves,3]]){
    assert.ok(Array.isArray(values)&&values.length===count,'J4_INPUT_KEY_COUNT');
    keys.push(...values);
  }
  fields(inputs.restoreGrants,owners);
  for(const identity of Object.values(inputs.restoreGrants)){
    fields(identity,['grantId','proofId']);
    keys.push(identity.grantId,identity.proofId);
  }
  assert.ok(keys.every(k=>typeof k==='string'&&uuid4.test(k))&&new Set(keys).size===keys.length,'J4_INPUT_KEYS');
  return structuredClone(inputs);
}

export function j4FileOperationKeys(keys){
  const used={uploads:0,references:0};
  return {
    next(kind){
      assert.ok(Object.hasOwn(used,kind)&&used[kind]<keys[kind].length,'J4_UNPLANNED_FILE_OPERATION');
      return keys[kind][used[kind]++];
    },
    verifyComplete(){
      assert.deepEqual(used,{uploads:keys.uploads.length,references:keys.references.length},'J4_INCOMPLETE_FILE_KEYS');
    },
  };
}
