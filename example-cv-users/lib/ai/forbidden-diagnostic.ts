// Only fixed categorical values and a locally generated, opaque attempt UUID.
// Never serialize upstream messages, headers, body contents or user identifiers.
export const forbiddenCodes=['unsupported_country_region_territory','permission_denied','model_not_found',
  'invalid_api_key','invalid_request_error','insufficient_quota','rate_limit_exceeded',
  'api_key_spend_limit_exceeded','billing_hard_limit_reached','invalid_parameter','unsupported_parameter',
  'unknown_parameter','unclassified'] as const;
const bodyStates=['json-error','json-no-error','malformed','empty','missing-body','oversize','read-timeout','read-error'] as const;
const fieldStates=['allowlisted','missing','null','unclassified'] as const;
const errorTypes=['invalid_request_error','authentication_error','permission_error','permission_denied',
  'insufficient_quota','rate_limit_error','server_error','unclassified','missing','null'] as const;
const mimeTypes=['json','html','text','other','missing'] as const;
const idStates=['present','missing'] as const;
type Member<T extends readonly string[]>=T[number];
export type ForbiddenDiagnostic={
  providerCode:Member<typeof forbiddenCodes>;bodyState:Member<typeof bodyStates>;
  codeState:Member<typeof fieldStates>;errorType:Member<typeof errorTypes>;
  mime:Member<typeof mimeTypes>;requestId:Member<typeof idStates>;attemptId:string;
};
const uuid=(value:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const member=<T extends readonly string[]>(list:T,value:unknown):value is Member<T>=>list.some(x=>x===value);
const record=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const mime=(header:string|null):ForbiddenDiagnostic['mime']=>{
  const type=header?.split(';',1)[0].trim().toLowerCase();
  return !type?'missing':type==='application/json'||/^application\/[a-z0-9.+-]+\+json$/.test(type)?'json':
    type==='text/html'?'html':type.startsWith('text/')?'text':'other';
};
export async function diagnoseForbidden(response:Response,attemptId:string):Promise<ForbiddenDiagnostic>{
  const base:ForbiddenDiagnostic={providerCode:'unclassified',bodyState:'missing-body',codeState:'missing',errorType:'missing',
    mime:mime(response.headers.get('content-type')),requestId:response.headers.has('x-request-id')?'present':'missing',attemptId};
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  try{reader=response.body?.getReader();}catch{return {...base,bodyState:'read-error'};}
  if(!reader)return base;
  const source=reader;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const read=async():Promise<ForbiddenDiagnostic>=>{
    let count=0,chunks=0,raw='';
    const decoder=new TextDecoder('utf-8',{fatal:true});
    try{
      for(;;){
        const part=await source.read();
        if(part.done)break;
        count+=part.value.byteLength;
        if(count>4096||++chunks>128)return {...base,bodyState:'oversize'};
        raw+=decoder.decode(part.value,{stream:true});
      }
      raw+=decoder.decode();
    }catch{return {...base,bodyState:'read-error'};}
    if(!raw.trim())return {...base,bodyState:'empty'};
    let data:unknown;
    try{data=JSON.parse(raw);}catch{return {...base,bodyState:'malformed'};}
    if(!record(data)||!record(data.error))return {...base,bodyState:'json-no-error'};
    const {code,type}=data.error;
    const providerCode=member(forbiddenCodes,code)&&code!=='unclassified'?code:'unclassified';
    return {...base,bodyState:'json-error',providerCode,
      codeState:providerCode!=='unclassified'?'allowlisted':code===undefined?'missing':code===null?'null':'unclassified',
      errorType:type===undefined?'missing':type===null?'null':member(errorTypes,type)&&type!=='missing'&&type!=='null'?type:'unclassified'};
  };
  try{return await Promise.race([read(),new Promise<ForbiddenDiagnostic>(resolve=>{
    timer=setTimeout(()=>resolve({...base,bodyState:'read-timeout'}),500);
  })]);}
  finally{clearTimeout(timer);void source.cancel().catch(()=>{});}
}
export function forbiddenHeader(event:ForbiddenDiagnostic):string{
  return ['http-error','403',event.providerCode,event.bodyState,event.codeState,event.errorType,event.mime,event.requestId,event.attemptId].join(':');
}
export function parseForbiddenHeader(value:string|null):ForbiddenDiagnostic|undefined{
  if(!value||value.length>240)return;
  const parts=value.split(':');
  if(parts.length!==9||parts[0]!=='http-error'||parts[1]!=='403')return;
  const [,,providerCode,bodyState,codeState,errorType,mime,requestId,attemptId]=parts;
  if(!member(forbiddenCodes,providerCode)||!member(bodyStates,bodyState)||!member(fieldStates,codeState)||
    !member(errorTypes,errorType)||!member(mimeTypes,mime)||!member(idStates,requestId)||!uuid(attemptId))return;
  if((providerCode!=='unclassified')!==(codeState==='allowlisted')||
    (bodyState!=='json-error'&&(codeState!=='missing'||errorType!=='missing')))return;
  return {providerCode,bodyState,codeState,errorType,mime,requestId,attemptId};
}
