import {createSession} from '../auth/session';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import {BusinessError,uuid} from '../business/protocol.mjs';
import type {UsersEnv} from '../config';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {authorizeDraft,readDraftCommand} from '../site/introduction-server';
import {aiFailures,aiPath,parseAiCommand,type AiFailure,type AiReceipt} from './contract';
import {suggest,type Admission,type Reservation} from './service';
import {mockProvider,responsesProvider,type AiProvider} from './provider';

const privateHeaders={'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
export function aiMode(env:UsersEnv){
  if(env.USERS_MODE==='production')return 'example';
  if(env.USERS_MODE==='isolated'&&env.USERS_PROJECT_REF==='isolated-users'&&(env.USERS_AI_MODE==='mock'||(env.USERS_AI_MODE==='mock-wire'&&
      typeof env.USERS_AI_PROVIDER_REHEARSAL?.fetch==='function'))&&typeof env.USERS_AI_ADMISSION?.fetch==='function')
    return 'mock';
  return 'closed';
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
  if(aiMode(env)!=='mock'||request.method!=='POST'||url.origin!==env.USERS_APP_ORIGIN||url.search||
    !checking&&url.pathname!==aiPath)return fail('closed');
  if(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
    request.headers.get('content-type')!=='application/json')return fail('denied');
  try{
    const session=createSession(env,request.headers.get('cookie')??'','account',{allowRefresh:false});
    const auth=await authorizeDraft(env,session);
    if(request.headers.get(workspaceScopeHeader)!==auth.scope)return fail('workspace-changed');
    headers.set(workspaceScopeHeader,auth.scope);
    const endpoint='https://users.ai-admission.example.invalid';
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:endpoint,registrarHost:new URL(endpoint).hostname,testOnly:true};
    const binding=createBusinessBinding(settings);
    const rpc=createS36RpcTransport({scope:businessBinding(binding),enabled:true,project:auth.project,
      endpoint,mtls:env.USERS_AI_ADMISSION!,identity:auth.identity,timeoutMs:5000,rpcResponseLimit:()=>1024,
      checkRpc(name:string){if(name!=='s412_ai_admission')throw Error('AI_ADMISSION_INVALID');},
    });
    const wire=(action:string,args:unknown)=>rpc(auth.handle,'s412_ai_admission',{action,args}) as
      Promise<{state?:unknown;permit?:unknown;requestId?:unknown}>;
    const admission:Admission={
      async reserve(input):Promise<Reservation>{
        const outcome=await wire('reserve',input);
        if(outcome.state==='reserved'&&uuid(outcome.permit))return {state:'reserved',permit:outcome.permit as string};
        if(isFailure(outcome.state))return {state:outcome.state};
        for(const state of receiptStates)if(outcome.state===state)return {state};
        throw Error('AI_ADMISSION_INVALID');
      },
      async finish(input){return (await wire('finish',input)).state==='settled';},
      async receipt(input){
        const outcome=await wire('receipt',input);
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
    const provider=isolatedProvider(env);
    const result=await suggest(admission,async input=>{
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
