import {productionBuild} from '../production-build.ts';
import {bytes,maxInputTokens,maxOutputTokens,parseSuggestion,suggestionSchema,type AiInput,type AiResult,type AiFailure} from './contract.ts';
import {generationEvidence} from './generation-evidence.ts';
import {mockSuggestion} from './mock.ts';
import {ownerAiFastMeter,ownerAiMeter,type OwnerAiMeter} from './owner-wire.ts';
import {promptFor} from './prompts.ts';
import {diagnoseForbidden,type ForbiddenDiagnostic} from './forbidden-diagnostic.ts';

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
// Diagnostics are bounded, categorical, and do not contain prompts, response
// text, identifiers, headers, credentials, or raw exception messages. The 403 detail contains only a locally
// generated opaque attempt UUID, never an upstream or user identifier.
const knownErrorCodes=['insufficient_quota','rate_limit_exceeded','api_key_spend_limit_exceeded',
  'invalid_api_key','invalid_request_error','invalid_parameter','unsupported_parameter',
  'unknown_parameter','model_not_found','permission_denied','billing_hard_limit_reached'] as const;
type ProviderCode=typeof knownErrorCodes[number]|'unclassified';
type ProviderReason='input-limit'|'transport-timeout'|'transport-error'|'http-error'|'missing-body'|
  'response-size'|'incomplete'|'response-status'|'refusal'|'tier-mismatch'|'usage-missing'|
  'usage-invalid'|'response-shape'|'model-mismatch'|'suggestion-invalid'|'response-decode';
export type AiProviderDiagnostic={reason:ProviderReason;httpStatus?:number;providerCode?:ProviderCode;forbidden?:ForbiddenDiagnostic};

async function diagnosticCode(response:Response):Promise<ProviderCode>{
  // Never return arbitrary upstream strings. Bound extraction even for a
  // hostile error response. The original request deadline remains in force.
  const reader=response.body?.getReader();
  if(!reader)return 'unclassified';
  let timer:ReturnType<typeof setTimeout>|undefined;
  const extract=async():Promise<ProviderCode>=>{
    try{
      let count=0,raw='';
      const decoder=new TextDecoder('utf-8',{fatal:true});
      for(;;){
        const read=await reader.read();
        if(read.done)break;
        count+=read.value.length;
        if(count>4096)return 'unclassified';
        raw+=decoder.decode(read.value,{stream:true});
      }
      raw+=decoder.decode();
      const code=(JSON.parse(raw) as {error?:{code?:unknown}})?.error?.code;
      return knownErrorCodes.find(value=>value===code)??'unclassified';
    }catch{return 'unclassified';}
  };
  try{
    return await Promise.race([extract(),new Promise<ProviderCode>(resolve=>{
      timer=setTimeout(()=>resolve('unclassified'),500);
    })]);
  }finally{
    clearTimeout(timer);
    // Cancellation is best-effort; an upstream error body must not delay
    // settlement or change its conservative accounting.
    void reader.cancel().catch(()=>{});
  }
}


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

export function responsesProvider(options:{model:Model;apiKey:string;transport:typeof fetch;outputLimit?:number;meter?:OwnerAiMeter;requireDefaultTier?:boolean;diagnostic?:(event:AiProviderDiagnostic)=>void}):AiProvider{
  const {model,apiKey,transport,outputLimit=maxOutputTokens,meter,requireDefaultTier,diagnostic}=options;
  const result=(state:AiFailure,reason:ProviderReason,extra?:Pick<AiProviderDiagnostic,'httpStatus'|'providerCode'|'forbidden'>):AiResult=>{
    // A logging failure must never change the actual outcome or settlement.
    try{diagnostic?.({reason,...extra});}catch{}
    return {state};
  };
  if(!allowedModels.includes(model)||!apiKey)throw Error('AI_PROVIDER_CONFIGURATION');
  return async input=>{
    const {version}=promptFor(input.mode,input.mode==='translate'?input.format:undefined);
    const body=serializeResponseRequest(model,input,outputLimit,meter);
    // UTF-8 bytes upper-bound text tokens for these models. Leave space for
    // API framing, and recheck actual usage for every completed response.
    if(bytes(body)+512>maxInputTokens)return result('invalid','input-limit');
    const deadline=AbortSignal.timeout(20_000);
    let response:Response;
    const attemptId=diagnostic?crypto.randomUUID():undefined;
    try{
      // Workerd provides manual redirect handling. Reject 3xx below without
      // ever forwarding the project key to the Location target.
      response=await transport('https://api.openai.com/v1/responses',{method:'POST',redirect:meter?'manual':'error',
        headers:{authorization:'Bearer '+apiKey,'content-type':'application/json',...(attemptId?{'X-Client-Request-Id':attemptId}:{})},body,signal:deadline});
    }catch(error){const timedOut=deadline.aborted||error instanceof Error&&error.name==='TimeoutError';return result(timedOut?'timeout':'unknown',timedOut?'transport-timeout':'transport-error');}
    if(!response.ok){
      if(response.status===403&&attemptId){
        const forbidden=await diagnoseForbidden(response,attemptId);
        return result('provider-error','http-error',{httpStatus:403,forbidden});
      }
      const providerCode=diagnostic?await diagnosticCode(response):undefined;
      if(!diagnostic)await response.body?.cancel().catch(()=>{});
      return result(response.status===429?'provider-rate':response.status>=500?'unknown':'provider-error','http-error',{httpStatus:response.status,providerCode});
    }
    try{
      const reader=response.body?.getReader();
      if(!reader)return result('output-invalid','missing-body');
      let received=0,raw='';
      const decoder=new TextDecoder('utf-8',{fatal:true});
      try{
        for(;;){
          const read=await reader.read();
          if(read.done)break;
          received+=read.value.length;
          if(received>48_000)return result('output-invalid','response-size');
          raw+=decoder.decode(read.value,{stream:true});
        }
        raw+=decoder.decode();
      }finally{await reader.cancel().catch(()=>{});}
      const reply=JSON.parse(raw) as WireResponse;
      if(reply.status==='incomplete')return result('incomplete','incomplete');
      if(reply.status!=='completed')return result('provider-error','response-status');
      const parts=reply.output?.filter(item=>item.type==='message').flatMap(item=>item.content??[]);
      if(parts?.some(part=>part.type==='refusal'))return result('provider-error','refusal');
      const out=parts?.filter(part=>part.type==='output_text');
      const usage=reply.usage;
      if(requireDefaultTier&&reply.service_tier!=='default'||meter&&!(meter===ownerAiFastMeter?(reply.service_tier==='fast'||reply.service_tier==='priority'):reply.service_tier==='default'))
        return result('output-invalid','tier-mismatch');
      if(!usage)return result('output-invalid','usage-missing');
      if(meter&&(usage.input_tokens<1||usage.output_tokens<1)||!safeUsage(usage.input_tokens,maxInputTokens)||
        !safeUsage(usage.output_tokens,outputLimit))return result('output-invalid','usage-invalid');
      if(reply.output?.some(item=>!['message','reasoning'].includes(item.type))||out?.length!==1||typeof out[0].text!=='string')
        return result('output-invalid','response-shape');
      if(typeof reply.model!=='string'||
        !(reply.model===model||new RegExp('^'+model.replaceAll('.','\\.')+'-\\d{4}-\\d{2}-\\d{2}$').test(reply.model)))return result('output-invalid','model-mismatch');
      const data=parseSuggestion(JSON.parse(out[0].text),input);
      return data?{state:'ready',data,promptVersion:version,model:reply.model,usage:{input:usage.input_tokens,output:usage.output_tokens},synthetic:false}:
        result('output-invalid','suggestion-invalid');
    }catch(error){return result(deadline.aborted?'timeout':error instanceof TypeError?'unknown':'output-invalid',deadline.aborted?'transport-timeout':'response-decode');}
  };
}
