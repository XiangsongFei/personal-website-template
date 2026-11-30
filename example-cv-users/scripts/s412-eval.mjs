import {readFile} from 'node:fs/promises';
import {parseSuggestion} from '../lib/ai/contract.ts';
import {emptyFacts} from '../lib/ai/mock.ts';
import {mockProvider} from '../lib/ai/provider.ts';

const suite=JSON.parse(await readFile(new URL('../tests/fixtures/s412-eval-v1.json',import.meta.url),'utf8'));
const responsesPath=process.argv[2];
const responses=responsesPath?JSON.parse(await readFile(responsesPath,'utf8')):null;
if(responsesPath&&(!responses||Array.isArray(responses)||Object.keys(responses).length!==suite.cases.length||
  !suite.cases.every(({id})=>Object.hasOwn(responses,id))))throw Error('Response fixture IDs must match the suite exactly');
const rows=[];
for(const {id,mode,section,source,text,facts,rubric} of suite.cases){
  const target=mode==='translate'?(source==='zh'?'en':'zh'):source;
  const input=mode==='generate'?{mode,section,source,target,facts:{...emptyFacts(),...facts}}:{mode,section,source,target,text};
  const candidate=responses?responses[id]:(await mockProvider(input)).data;
  const shape=!!parseSuggestion(candidate,input);
  rows.push({id,mode,source,target,contract:shape?'PASS':'FAIL',semantic:'NOT_RUN',rubric});
}
console.log(JSON.stringify({version:suite.version,source:responses?'offline-response-file':'deterministic-mock',rows},null,2));
if(rows.some(row=>row.contract==='FAIL'))process.exitCode=1;
