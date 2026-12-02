import assert from 'node:assert/strict';
import {j5SceneId,j5SourceInputs} from '../j5/native-target.mjs';
import {j5SceneBudget} from '../j5/scene-budget.mjs';
import {buildJ7ProviderCandidate} from './provider-candidate.mjs';

export const j7RunPattern=/^j7-[a-f0-9]{16}$/;
export const j7LocalScope='J7-LOCAL-MOCK-NATIVE-LEDGER-BROWSERS';

export const j7LocalBudget=Object.freeze({
  durationSeconds:Object.freeze({normal:300,reserve:100}),
  normal:Object.freeze({...j5SceneBudget.normal,http:550,worker:195,browser:160,sql:138,keyReads:8,
    historyGrants:0,publicationGrants:0,shareGrants:0,permits:0,nativeCreates:0,nativeReads:0,
    manualProviderResponses:4,browserProviderResponses:4}),
  reserve:Object.freeze({...j5SceneBudget.reserve,http:200,sql:22,keyReads:6,nativeReads:0,
    manualProviderResponses:0,browserProviderResponses:0}),
});

export function j7FixedInputs(run){
  assert.match(run,j7RunPattern);
  const {plan,sha256}=buildJ7ProviderCandidate();
  return {source:j5SourceInputs(run),providerPlanSHA:sha256,
    manual:plan.cases.map(({id,generationBodySha256},i)=>({id,generationBodySha256,slot:i<2?'alice':'bob',
      requestId:j5SceneId(run,'ai/'+id)})),
    browser:Object.fromEntries(['alice','bob'].map(slot=>[slot,Object.fromEntries(
      ['project','save','profile'].map(action=>[action,j5SceneId(run,'browser/'+slot+'/'+action)]))]))};
}
