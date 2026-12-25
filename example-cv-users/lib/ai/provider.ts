import {productionBuild} from '../production-build.ts';
import {bytes,maxInputTokens,maxOutputTokens,parseSuggestion,suggestionSchema,type AiInput,type AiResult,type AiFailure} from './contract.ts';
import {generationEvidence} from './generation-evidence.ts';
import {mockSuggestion} from './mock.ts';
import {ownerAiFastMeter,ownerAiMeter,type OwnerAiMeter} from './owner-wire.ts';
import {promptFor} from './prompts.ts';

export type AiProvider=(input:AiInput)=>Promise<AiResult>;
export const mockProvider:AiProvider=productionBuild?async()=>({state:'closed'}):async input=>{
  const data=parseSuggestion(mockSuggestion(input),input);
  if(!data)return {state:'output-invalid'};
  return {state:'ready',data,promptVersion:promptFor(input.mode,input.mode==='translate'?input.format:undefined).version,model:'mock-s412-v1',usage:{input:0,output:0},synthetic:true};
};
type WireResponse={status?:string; model?:string;service_tier?:string;output?:{type:string;content?:{type:string;text?:string}[]}[];
  usage?:{input_tokens:number;output_tokens:number}};
const allowedModels=['gpt-6-luna','gpt-6.2-sol','gpt-5.6-luna'] as const;
type Model=typeof allowedModels[number];
const safeUsage=(value:unknown,max:number):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=max;
const result=(state:AiFailure):AiResult=>({state});

export function serializeResponseRequest(model:Model,input:AiInput,outputLimit=maxOutputTokens,meter?:OwnerAiMeter){
  if(!Number.isSafeInteger(outputLimit)||outputLimit<128||outputLimit>maxOutputTokens)throw Error('AI_PROVIDER_OUTPUT_LIMIT');
  if(meter!==undefined&&(meter!==ownerAiMeter&&meter!==ownerAiFastMeter||meter===ownerAiFastMeter&&input.mode!=='translate'||model!=='gpt-6.2-sol'||outputLimit!==maxOutputTokens))
    throw Error('AI_PROVIDER_METER_CONFIGURATION');
  const {instructions}=promptFor(input.mode,input.mode==='translate'?input.format:undefined);
  const selected=input.mode==='generate'?{mode:input.mode,section:input.section,source:input.source,target:input.target,
    ...generationEvidence(input.facts)}:input;
  return JSON.stringify({model,instructions,input:JSON.stringify(selected),store:false,service_tier:meter===ownerAiFastMeter?'fast':'default',
    ...(meter?{prompt_cache_options:{mode:'explicit',ttl:'30m'}}:{}),
    reasoning:{effort:'low'},max_output_tokens:outputLimit,
    text:{format:{type:'json_schema',name:'resume_suggestion',strict:true,schema:suggestionSchema}}});
}

export function responsesProvider(options:{model:Model;apiKey:string;transport:typeof fetch;outputLimit?:number;meter?:OwnerAiMeter}):AiProvider{
  const {model,apiKey,transport,outputLimit=maxOutputTokens,meter}=options;
  if(!allowedModels.includes(model)||!apiKey)throw Error('AI_PROVIDER_CONFIGURATION');
  return async input=>{
    const {version}=promptFor(input.mode,input.mode==='translate'?input.format:undefined);
    const body=serializeResponseRequest(model,input,outputLimit,meter);
    // UTF-8 bytes upper-bound text tokens for these models. Leave space for
    // API framing, and recheck actual usage for every completed response.
    if(bytes(body)+512>maxInputTokens)return result('invalid');
    const deadline=AbortSignal.timeout(20_000);
    let response:Response;
    try{
      // Workerd provides manual redirect handling. Reject 3xx below without
      // ever forwarding the project key to the Location target.
      response=await transport('https://api.openai.com/v1/responses',{method:'POST',redirect:meter?'manual':'error',
        headers:{authorization:'Bearer '+apiKey,'content-type':'application/json'},body,signal:deadline});
    }catch(error){return result(deadline.aborted||error instanceof Error&&error.name==='TimeoutError'?'timeout':'unknown');}
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      return result(response.status===429?'provider-rate':response.status>=500?'unknown':'provider-error');
    }
    try{
      const reader=response.body?.getReader();
      if(!reader)return result('output-invalid');
      let received=0,raw='';
      const decoder=new TextDecoder('utf-8',{fatal:true});
      try{
        for(;;){
          const read=await reader.read();
          if(read.done)break;
          received+=read.value.length;
          if(received>48_000)return result('output-invalid');
          raw+=decoder.decode(read.value,{stream:true});
        }
        raw+=decoder.decode();
      }finally{await reader.cancel().catch(()=>{});}
      const reply=JSON.parse(raw) as WireResponse;
      if(reply.status==='incomplete')return result('incomplete');
      if(reply.status!=='completed')return result('provider-error');
      const parts=reply.output?.filter(item=>item.type==='message').flatMap(item=>item.content??[]);
      if(parts?.some(part=>part.type==='refusal'))return result('provider-error');
      const out=parts?.filter(part=>part.type==='output_text');
      const usage=reply.usage;
      if(meter&&(!(meter===ownerAiFastMeter?(reply.service_tier==='fast'||reply.service_tier==='priority'):reply.service_tier==='default')||!usage||usage.input_tokens<1||usage.output_tokens<1))
        return result('output-invalid');
      if(reply.output?.some(item=>!['message','reasoning'].includes(item.type))||out?.length!==1||typeof out[0].text!=='string'||!usage||!safeUsage(usage.input_tokens,maxInputTokens)||
        !safeUsage(usage.output_tokens,outputLimit)||typeof reply.model!=='string'||
        !(reply.model===model||new RegExp('^'+model.replaceAll('.','\\.')+'-\\d{4}-\\d{2}-\\d{2}$').test(reply.model)))return result('output-invalid');
      const data=parseSuggestion(JSON.parse(out[0].text),input);
      return data?{state:'ready',data,promptVersion:version,model:reply.model,usage:{input:usage.input_tokens,output:usage.output_tokens},synthetic:false}:
        result('output-invalid');
    }catch(error){return result(deadline.aborted?'timeout':error instanceof TypeError?'unknown':'output-invalid');}
  };
}
