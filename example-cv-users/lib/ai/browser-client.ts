import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {aiFailures,aiPath,parseSuggestion,selectedAiInput,type AiCommand,type AiFailure,type AiSuggestion} from './contract.ts';
import {aiFingerprint} from './fingerprint.ts';
import {parseForbiddenHeader,type ForbiddenDiagnostic} from './forbidden-diagnostic.ts';
import {readAiRequest,rememberAiRequest,type PendingAiRequest} from './pending.ts';

type BrowserResult={state:'ready';data:AiSuggestion}|{state:AiFailure;forbidden?:ForbiddenDiagnostic};
const active=new Set<string>();

export function forgetAiRequest(scope:string,item:PendingAiRequest){
  if(readAiRequest(scope)?.requestId===item.requestId)rememberAiRequest(scope);
}
function post(scope:string,signal:AbortSignal,body:unknown,path=aiPath,inline=false){
  return fetch(path,{method:'POST',signal,credentials:'same-origin',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope,...(inline?{'x-ecv-ai-interaction':'inline-v1'}:{})},body:JSON.stringify(body)});
}
export async function verifyAiWorkspace(scope:string,signal:AbortSignal){
  const check=await fetch('/dashboard/ai',{method:'HEAD',signal,cache:'no-store',redirect:'manual'});
  signal.throwIfAborted();
  return check.ok&&check.headers.get(workspaceScopeHeader)===scope;
}
export async function submitAi(scope:string,signal:AbortSignal,command:AiCommand,synthetic=true,inline=false):Promise<BrowserResult>{
  if(readAiRequest(scope))return {state:'pending'};
  if(active.has(scope))return {state:'concurrent'};
  active.add(scope);
  let item:PendingAiRequest|undefined;
  try{
    const fingerprint=await aiFingerprint(command);
    signal.throwIfAborted();
    item={requestId:command.requestId,fingerprint};
    rememberAiRequest(scope,item);
    const reply=await post(scope,signal,command,aiPath,inline);
    const body=await reply.json() as {state?:unknown;requestId?:unknown;synthetic?:unknown;data?:unknown}|null;
    signal.throwIfAborted();
    if(reply.headers.get(workspaceScopeHeader)!==scope){
      if([400,401,403,404,409].includes(reply.status)){forgetAiRequest(scope,item);return {state:'denied'};}
      return {state:'unknown'};
    }
    if(!reply.ok){
      const state=aiFailures.find(value=>value===body?.state)??'unknown';
      if(!['unknown','timeout','unavailable','pending'].includes(state))forgetAiRequest(scope,item);
      const forbidden=!synthetic&&reply.status===502&&state==='provider-error'?parseForbiddenHeader(reply.headers.get('X-ECV-AI-Diagnostic')):undefined;
      return forbidden?{state,forbidden}:{state};
    }
    const data=body?.state==='ready'&&body.requestId===item.requestId&&body.synthetic===synthetic?parseSuggestion(body.data,selectedAiInput(command)):undefined;
    if(!data)return {state:'output-invalid'};
    if(!await verifyAiWorkspace(scope,signal))return {state:'workspace-changed'};
    forgetAiRequest(scope,item);
    return {state:'ready',data};
  }catch{return {state:item?'unknown':'unavailable'};}
  finally{active.delete(scope);}
}
export async function reconcileAi(scope:string,signal:AbortSignal,pending:PendingAiRequest):Promise<AiFailure>{
  try{
    const reply=await post(scope,signal,pending,aiPath+'/receipt');
    const body=await reply.json() as {state?:unknown;requestId?:unknown}|null;
    signal.throwIfAborted();
    if(reply.headers.get(workspaceScopeHeader)!==scope||!reply.ok||body?.requestId!==pending.requestId)
      return [401,403].includes(reply.status)?'denied':'unknown';
    if(body.state==='complete'||body.state==='failed'){
      forgetAiRequest(scope,pending);return 'result-unavailable';
    }
    return body.state==='pending'?'pending':'unknown';
  }catch{return 'unknown';}
}
