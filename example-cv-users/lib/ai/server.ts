import {productionBuild} from '../production-build.ts';
import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {BusinessError,uuid} from '../business/protocol.mjs';
import {digest,TARGET,usesOwnerText,type UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {aiFailures,aiPath,parseAiCommand,reservationTokens,type AiAccessMode,type AiFailure,type AiReceipt} from './contract';
import {suggest,type Admission,type Reservation} from './service';
import {mockProvider,responsesProvider,type AiProvider} from './provider';
import {forbiddenHeader} from './forbidden-diagnostic.ts';
import {ownerAiFastMeter,ownerAiMeter,type OwnerAiMeter,ownerAiOrigin,ownerAiRoutine,readOwnerAiCall,readOwnerAiReply} from './owner-wire';
import {productSelected,productText} from '../site/product-text.ts';
import {managedMode} from '../site/managed-product.ts';
import {managedPublishing} from '../site/managed-publishing.ts';

const privateHeaders={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
const isProjectKey=(key:unknown):key is string=>typeof key==='string'&&/^sk-proj-[A-Za-z0-9_-]{20,512}$/.test(key);

function aiAudience(value:unknown){
  return typeof value==='string'&&(value==='all'||value.length===77&&/^pilot-sha256:[a-f0-9]{64}$/.test(value))?value:undefined;
}

// The only identifier used is read from a verified server-side account.
async function aiAudienceAllows(env:UsersEnv,verifiedId:unknown){
  if(env.USERS_AI_MODE!=='account-text-meter-v1')return true;
  const audience=aiAudience(env.USERS_AI_AUDIENCE);
  if(!audience||!uuid(verifiedId))return false;
  return audience==='all'||audience==='pilot-sha256:'+await digest(TARGET+'\0account-text-meter-v1\0'+verifiedId);
}

export function ownerAiLedger(env:UsersEnv){
  if(env.USERS_AI_MODE==='account-text-meter-v1'&&env.USERS_PRODUCT_TEXT_MODE===managedMode&&aiAudience(env.USERS_AI_AUDIENCE)&&
      env.USERS_OWNER_AI_ADMISSION===undefined&&env.USERS_AI_ADMISSION===undefined&&env.USERS_AI_PROVIDER_REHEARSAL===undefined)
    return productText(env,{ownerAi:true});
  if(productSelected(env))return;
  return env.USERS_MODE==='production'&&env.USERS_AI_MODE==='owner-meter-v1'&&env.USERS_PROJECT_REF===TARGET&&
    typeof env.USERS_OWNER_AI_ADMISSION?.fetch==='function'?
    {endpoint:ownerAiOrigin,mtls:env.USERS_OWNER_AI_ADMISSION}:undefined;
}

function mockAiEnabled(env:UsersEnv){
  if(productionBuild)return false;
  if(env.USERS_MODE==='s5-private')return env.USERS_AI_MODE==='mock'&&
    typeof env.USERS_AI_ADMISSION?.fetch==='function'&&!!managedPublishing(env);
  return env.USERS_MODE==='isolated'&&env.USERS_PROJECT_REF==='isolated-users'&&
    (env.USERS_AI_MODE==='mock'||(env.USERS_AI_MODE==='mock-wire'&&typeof env.USERS_AI_PROVIDER_REHEARSAL?.fetch==='function'))&&
    typeof env.USERS_AI_ADMISSION?.fetch==='function';
}
export async function aiMode(env:UsersEnv,verifiedId?:string):Promise<AiAccessMode>{
  if(env.USERS_MODE==='production'){
    if(ownerAiLedger(env)&&isProjectKey(env.USERS_OWNER_AI_OPENAI_KEY)&&await aiAudienceAllows(env,verifiedId))return 'owner';
    return 'example';
  }
  if(!mockAiEnabled(env))return 'closed';
  if(env.USERS_MODE==='s5-private'&&(!verifiedId||!uuid(verifiedId)||!await usesOwnerText(env,verifiedId)))return 'closed';
  return 'mock';
}
function isolatedProvider(env:UsersEnv):AiProvider{
  if(env.USERS_AI_MODE!=='mock-wire')return mockProvider;
  const target='https://users.ai-provider.example.invalid/v1/responses';
  const service=env.USERS_AI_PROVIDER_REHEARSAL!;
  const provider=responsesProvider({model:'gpt-6.2-sol',apiKey:'local-rehearsal-placeholder',async transport(url,init){
    if(String(url)!=='https://api.openai.com/v1/responses'||init?.method!=='POST')throw Error('AI_REHEARSAL_TARGET');
    const headers=new Headers(init.headers);
    headers.delete('authorization');
    return service.fetch(new Request(target,{...init,headers,redirect:'manual'}));
  }});
  return async input=>{
    const result=await provider(input);
    return result.state==='ready'?{...result,synthetic:true}:result;
  };
}
const receiptStates=['pending','complete','failed','unknown'] as const;
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const isFailure=(value:unknown):value is AiFailure=>aiFailures.some(failure=>failure===value);
const status:Partial<Record<AiFailure,number>>={closed:404,invalid:400,denied:403,'workspace-changed':409,stale:409,
  quota:429,'rate-limited':429,concurrent:409,pending:409,conflict:409,unavailable:503,'provider-rate':503,'provider-error':502,
  incomplete:502,'output-invalid':502,timeout:504,unknown:503,'result-unavailable':409};

export async function aiAPI(request:Request,env:UsersEnv){
  const url=new URL(request.url);
  const headers=new Headers(privateHeaders);
  const fail=(state:AiFailure,code=status[state]??503)=>Response.json({state},{status:code,headers});
  const checking=url.pathname===aiPath+'/receipt';
  const ledger=ownerAiLedger(env);
  const owner=!!ledger&&(checking||isProjectKey(env.USERS_OWNER_AI_OPENAI_KEY));
  if((!owner&&!mockAiEnabled(env))||request.method!=='POST'||url.origin!==env.USERS_APP_ORIGIN||url.search||
    !checking&&url.pathname!==aiPath)return fail('closed');
  if(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
    request.headers.get('content-type')!=='application/json')return fail('denied');
  try{
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(owner&&!await aiAudienceAllows(env,auth.uid))return fail('closed');
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return fail('workspace-changed');
    headers.set(workspaceScopeHeader,auth.scope);
    const endpoint=owner?ledger!.endpoint:'https://users.ai-admission.example.invalid';
    const routine=owner?ownerAiRoutine:'s412_ai_admission';
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,registrarHost:new URL(endpoint).hostname,testOnly:!owner};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),enabled:true,project:auth.project,
      endpoint,mtls:owner?ledger!.mtls:env.USERS_AI_ADMISSION!,identity:auth.identity,timeoutMs:5000,rpcResponseLimit:()=>1024,
      checkRpc(name:string,input:unknown){
        if(name!==routine)throw Error('AI_ADMISSION_INVALID');
        if(owner)readOwnerAiCall(input);
      },
    });
    const wire=async(action:string,args:unknown)=>{
      const call={action,args};
      const response=await rpc(auth.handle,routine,call);
      return (owner?readOwnerAiReply(response,readOwnerAiCall(call)):response) as
        {state?:unknown;permit?:unknown;requestId?:unknown;meter?:unknown};
    };
    let requestMeter:OwnerAiMeter=ownerAiMeter;
    const admission:Admission={
      async reserve(input):Promise<Reservation>{
        const outcome=await wire('reserve',owner?{...input,meter:requestMeter}:input);
        if(outcome.state==='reserved'&&uuid(outcome.permit)&&(!owner||outcome.meter===requestMeter))
          return {state:'reserved',permit:outcome.permit as string};
        if(isFailure(outcome.state))return {state:outcome.state};
        for(const state of receiptStates)if(outcome.state===state)return {state};
        throw Error('AI_ADMISSION_INVALID');
      },
      async finish({usage,...input}){
        const args=owner?{...input,inputTokens:usage?.input??null,outputTokens:usage?.output??null,meter:requestMeter}:
          {...input,units:usage?usage.input+usage.output:reservationTokens};
        return (await wire('finish',args)).state==='settled';
      },
      async receipt(input){
        const outcome=await wire(owner?'resolve':'receipt',input);
        const state=receiptStates.find(state=>state===outcome.state);
        if(state&&outcome.requestId===input.requestId)return {state,requestId:input.requestId} satisfies AiReceipt;
        if(isFailure(outcome.state))return {state:outcome.state};
        throw Error('AI_ADMISSION_INVALID');
      },
    };
    const value=await readDraftCommand(request,10_000);
    if(checking){
      if(!value||Object.keys(value).length!==2||!uuid(value.requestId)||!hash(value.fingerprint))return fail('invalid');
      const reply=await admission.receipt({requestId:value.requestId,fingerprint:value.fingerprint});
      return isFailure(reply.state)&&!('requestId' in reply)?fail(reply.state):Response.json(reply,{headers});
    }
    const command=parseAiCommand(value);
    if(!command)return fail('invalid');
    if(owner&&env.USERS_AI_MODE==='account-text-meter-v1'&&env.USERS_AI_INLINE_FAST==='on'&&
      command.mode==='translate'&&request.headers.get('x-ecv-ai-interaction')==='inline-v1')requestMeter=ownerAiFastMeter;
    const provider=owner?responsesProvider({model:'gpt-6.2-sol',apiKey:env.USERS_OWNER_AI_OPENAI_KEY!,
      transport:(resource,init)=>fetch(resource,init),meter:requestMeter,
      diagnostic(event){
        // Authenticated owner route only. Keep body/settlement contract
        // unchanged and avoid turning on global invocation logging.
        const value=event.forbidden?forbiddenHeader(event.forbidden):[event.reason,event.httpStatus,event.providerCode].filter(x=>x!==undefined).join(':');
        headers.set('X-ECV-AI-Diagnostic',value);
        console.warn(JSON.stringify({event:'users_ai_provider_failure',meter:requestMeter,...event}));
      }}):
      isolatedProvider(env);
    const result=await suggest(admission,owner?provider:async input=>{
      console.log(JSON.stringify({event:'users_ai_mock_dispatch',requestId:command.requestId}));
      return provider(input);
    },command);
    return result.state==='ready'?Response.json({...result,requestId:command.requestId},{headers}):fail(result.state);
  }catch(error){
    if(error instanceof BusinessError){
      if(error.status===400)return fail('invalid');
      if([401,403].includes(error.status))return fail('denied',error.status);
    }
    return fail('unavailable');
  }
}
