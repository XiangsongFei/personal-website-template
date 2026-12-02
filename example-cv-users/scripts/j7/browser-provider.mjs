import assert from 'node:assert/strict';
import {parseAiCommand,selectedAiInput} from '../../lib/ai/contract.ts';
import {inlineExample,mockSuggestion} from '../../lib/ai/mock.ts';
import {serializeResponseRequest} from '../../lib/ai/provider.ts';
import {sha256} from '../j1-a/inputs.mjs';

const model='gpt-6.2-sol';
const targetURL='https://users.ai-provider.example.invalid/v1/responses';
const uid='00000000-0000-4000-8000-000000000001';

export function createJ7BrowserProvider(){
  const cases=[
    ['projects','title','title','zh','en',uid],['profile','name','name','zh','en',null],
    ['projects','title','title','en','zh',uid],['profile','name','name','zh','en',null],
  ].map(([section,field,format,source,target,recordId])=>{
    const command=parseAiCommand({requestId:uid,mode:'translate',section,source,target,
      binding:{siteId:uid,section,field,recordId,revision:1},
      text:inlineExample(section,source,format),targetDigest:'0'.repeat(64)});
    assert.ok(command,'J7_BROWSER_FIXTURE_COMMAND');
    const input=selectedAiInput(command);
    return {section,field,source,target,body:serializeResponseRequest(model,input),suggestion:mockSuggestion(input)};
  });
  const observed=[];
  let rejected=0;
  return {
    async fetch(request){
      const fixture=cases[observed.length];
      if(!fixture||request.url!==targetURL||request.method!=='POST'||request.headers.has('authorization')||
        request.headers.has('cookie')||request.headers.get('content-type')!=='application/json'||
        request.signal.aborted||await request.text()!==fixture.body){
        rejected++;
        return Response.json({code:'J7_BROWSER_FIXTURE_REJECTED'},{status:400,headers:{'Cache-Control':'no-store'}});
      }
      const {section,field,source,target,body,suggestion}=fixture;
      const reply={status:'completed',model,usage:{input_tokens:512,output_tokens:64},
        output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(suggestion)}]}]};
      assert.equal(cases[observed.length],fixture,'J7_BROWSER_REQUEST_OVERLAP');
      observed.push({section,field,source,target,requestSHA256:sha256(body),responseSHA256:sha256(JSON.stringify(reply))});
      return Response.json(reply,{headers:{'Cache-Control':'no-store'}});
    },
    verify(){
      assert.equal(rejected,0,'J7_BROWSER_UNEXPECTED_PROVIDER_REQUEST');
      assert.equal(observed.length,cases.length,'J7_BROWSER_PROVIDER_COVERAGE');
      return {model,externalCalls:0,responses:structuredClone(observed)};
    },
  };
}
