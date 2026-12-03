import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {maxOutputTokens,parseAiCommand,selectedAiInput} from '../../lib/ai/contract.ts';
import {emptyFacts} from '../../lib/ai/mock.ts';
import {promptFor} from '../../lib/ai/prompts.ts';
import {serializeResponseRequest} from '../../lib/ai/provider.ts';

const model='gpt-6.2-sol';
const caseIds=['refine-en-team','generate-en-confirmed','translate-zh-en-long','translate-en-zh-terms'];
const fixturePath='tests/fixtures/s412-eval-v3.json';
const sources=[fixturePath,'package-lock.json','lib/ai/contract.ts','lib/ai/generation-evidence.ts',
  'lib/ai/mock.ts','lib/ai/prompts.ts','lib/ai/provider.ts','lib/ai/translation-fields.ts','lib/ai/translation-safety.ts',
  'lib/ai/service.ts','lib/ai/server.ts','lib/config.ts','worker/index.ts','scripts/j7/provider-candidate.mjs',
  'scripts/j7/provider-admission.mjs','scripts/j7/provider-rehearsal.mjs','scripts/j7/provider-relay.mjs'];
const read=path=>readFileSync(new URL('../../'+path,import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');

const maxUsdNano=300_000_000;
const inputTokenLimit=15_000;
const framingReserve=768;
const rates={standardInput:2000,cacheWriteInput:2500,output:10000}; // USD billionths per token.
const reserve=(input,output)=>Math.ceil((input*rates.cacheWriteInput+output*rates.output)*11/10);

export function j7InputCountBody(generationBody){
  const {model,instructions,input,text,reasoning}=JSON.parse(generationBody);
  return JSON.stringify({model,instructions,input,text,reasoning});
}

export function buildJ7ProviderCandidate(){
  const suite=JSON.parse(read(fixturePath));
  assert.equal(suite.version,3);
  const cases=caseIds.map(id=>{
    const matches=suite.cases.filter(row=>row.id===id);
    assert.equal(matches.length,1,'J7_SYNTHETIC_CASE_REQUIRED');
    const {mode,section,source,text,facts,rubric}=matches[0];
    const target=mode==='translate'?(source==='zh'?'en':'zh'):source;
    const command=parseAiCommand({mode,section,source,target,binding:null,requestId:'00000000-0000-4000-8000-000000000001',
      ...(mode==='generate'?{facts:{...emptyFacts(),...facts}}:{text})});
    assert.ok(command&&Array.isArray(rubric)&&rubric.length>0,'J7_CASE_CONTRACT');
    const input=selectedAiInput(command);
    const request=serializeResponseRequest(model,input,maxOutputTokens);
    const {instructions,input:serializedInput,text:output,reasoning,...options}=JSON.parse(request);
    assert.deepEqual(options,{model,store:false,service_tier:'default',max_output_tokens:maxOutputTokens});
    assert.deepEqual(reasoning,{effort:'low'});
    assert.ok(typeof serializedInput==='string'&&output?.format?.strict===true,'J7_GENERATION_BODY');
    const countRequest=j7InputCountBody(request);
    const upperBound=Math.max(Buffer.byteLength(request),Buffer.byteLength(countRequest))+framingReserve;
    assert.ok(upperBound<=inputTokenLimit,'J7_INPUT_RESERVE');
    return {
      id,mode,section,source,target,rubric,promptVersion:promptFor(mode).version,promptSha256:sha(instructions),
      generationBodySha256:sha(request),countBodySha256:sha(countRequest),inputTokenLimit,
      outputTokenLimit:maxOutputTokens,offlineEstimateWithFraming:upperBound,
      generationReserveNanoUsd:reserve(inputTokenLimit,maxOutputTokens),countReserveNanoUsd:reserve(upperBound,0),
    };
  });
  const sum=key=>cases.reduce((total,row)=>total+row[key],0);
  const generationReserveNanoUsd=sum('generationReserveNanoUsd'),countReserveNanoUsd=sum('countReserveNanoUsd');
  const totalReserveNanoUsd=generationReserveNanoUsd+countReserveNanoUsd;
  assert.ok(totalReserveNanoUsd<=maxUsdNano,'J7_PROVIDER_CANDIDATE_OVER_BUDGET');
  const plan={
    version:1,state:'NOT_RUN',approval:'required',
    projectLabel:'Example-CV-AI-Dev',model,serviceTier:'default',reasoning:'low',syntheticInputOnly:true,
    maxRequests:{modelLookup:1,inputCount:cases.length,generation:cases.length},
    transport:{localMode:'mock-wire',localBinding:'USERS_AI_PROVIDER_REHEARSAL',
      localTarget:'https://users.ai-provider.example.invalid/v1/responses',approvalRequiredForProviderEgress:true,
      createEndpoint:'https://api.openai.com/v1/responses',countEndpoint:'https://api.openai.com/v1/responses/input_tokens',
      modelEndpoint:'https://api.openai.com/v1/models/'+model},
    limits:{maxInFlight:1,automaticRetries:0,providerTimeoutMs:20_000,framingReserve,store:false,tools:0},
    costs:{ratesNanoUsdPerToken:rates,allowancePercent:10,maxUsdNano,generationReserveNanoUsd,countReserveNanoUsd,totalReserveNanoUsd},
    sources:Object.fromEntries(sources.map(path=>[path,sha(read(path))])),
    cases,
  };
  return {sha256:sha(JSON.stringify(plan)),plan};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.equal(process.argv.length,2,'J7_OFFLINE_CANDIDATE_ONLY');
  process.stdout.write(JSON.stringify(buildJ7ProviderCandidate(),null,2)+'\n');
}
