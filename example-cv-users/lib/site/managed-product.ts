// Worker only. The in-process transport accepts the existing product protocol;
// the only network destination is the fixed Supabase project RPC below.
import {decodeJwt} from 'jose';
import {TARGET} from '../config.ts';
import {exact,uuid} from '../business/protocol.mjs';
import {ownerAiRoutine,readOwnerAiCall,readOwnerAiReply} from '../ai/owner-wire.ts';
import {privateTextHistoryPolicy} from '../history/v41-contract.ts';
import {ownerTextPolicies} from './owner-text-contract.ts';

export const managedMode='account-text-managed-v1';
export const managedOrigin='https://'+TARGET+'.supabase.co';
const url=managedOrigin+'/rest/v1/rpc/ecv_account_text_v1';
const encoder=new TextEncoder();
const known=new Map([['42501',403],['22023',400],['PT404',404],['PT409',409],['PT429',429],['PT503',503]]);
const prepare={
  routine:'prepare_private_workspace',requestLimit:2,responseLimit:128,
  readCall(value:unknown){exact(value,[]);return {};},
  readReply(value:unknown){
    if(!uuid(exact(value,['siteId']).siteId))throw Error('INVALID_WORKSPACE');
    return value;
  }
};
const allowed=new Set(['get_my_site','read_introduction','save_text_draft','read_text_publication_operation',
  'read_resume_text','save_resume_text','read_resume_text_operation','read_introduction_receipt']);
const policies=[prepare,...ownerTextPolicies.filter(p=>allowed.has(p.routine))];
const ownerAiPolicy={
  routine:ownerAiRoutine,requestLimit:1024,responseLimit:1024,
  readCall:readOwnerAiCall,
  readReply:readOwnerAiReply,
};
const unknown=()=>Response.json({code:'RESULT_UNKNOWN'},{status:503});

async function readResult(response:Response,limit:number){
  if(!response.body||response.redirected||response.headers.get('content-type')?.split(';')[0]!=='application/json'){
    await response.body?.cancel();
    throw Error('INVALID_RPC_RESPONSE');
  }
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let raw='',size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)throw Error('RPC_RESPONSE_LIMIT');
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  }finally{await reader.cancel();}
}

export function managedTransport(publishable:string,secret:string,{ownerAi=false,history=false}:{ownerAi?:boolean;history?:boolean}={}):Pick<Fetcher,'fetch'>{
  let key:Promise<CryptoKey>|undefined;
  return {async fetch(input,init){
    try{
      const ai=ownerAi&&input===managedOrigin+'/rpc/'+ownerAiPolicy.routine;
      const isHistory=history&&input===managedOrigin+'/rpc/'+privateTextHistoryPolicy.routine;
      const policy=ai?ownerAiPolicy:isHistory?privateTextHistoryPolicy:policies.find(p=>input===managedOrigin+'/rpc/'+p.routine);
      const headers=new Headers(init?.headers),auth=headers.get('authorization');
      if(!policy||init?.method!=='POST'||init.redirect!=='manual'||!init.signal||init.signal.aborted||
        headers.get('content-type')!=='application/json'||!auth||auth.length>16384||
        !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)||typeof init.body!=='string'||
        encoder.encode(init.body).length>policy.requestLimit)return unknown();
      const args=JSON.parse(init.body);
      if(JSON.stringify(args)!==init.body)return unknown();
      const call=policy.readCall(args);
      // Extract binding fields only. Auth has already checked the login/account.
      // Supabase verifies this same JWT and SQL compares the verified claims.
      const {sub,session_id,iat,iss,aud,role}=decodeJwt(auth.slice(7));
      if(!uuid(sub)||!uuid(session_id)||!Number.isSafeInteger(iat)||iss!==managedOrigin+'/auth/v1'||
        aud!=='authenticated'||role!=='authenticated')return unknown();
      const payload=JSON.stringify({v:1,project:TARGET,uid:sub,sid:session_id,iat,
        at:Math.floor(Date.now()/1000),nonce:crypto.randomUUID(),op:policy.routine,args});
      key??=crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const signature=await crypto.subtle.sign('HMAC',await key,encoder.encode(payload));
      const proof=Array.from(new Uint8Array(signature),x=>x.toString(16).padStart(2,'0')).join('');
      init.signal.throwIfAborted();
      const response=await globalThis.fetch(url,{method:'POST',redirect:'manual',signal:init.signal,
        headers:{apikey:publishable,Authorization:auth,'Content-Type':'application/json',
          'Content-Profile':'public','Accept-Profile':'public'},body:JSON.stringify({payload,proof})});
      const data=await readResult(response,response.status===200?policy.responseLimit:4096);
      init.signal.throwIfAborted();
      if(response.status===200)return Response.json(ai?ownerAiPolicy.readReply(data,readOwnerAiCall(args)):
        isHistory?privateTextHistoryPolicy.readReply(data,privateTextHistoryPolicy.readCall(args)):
        (policy as typeof policies[number]).readReply(data,call));
      if(response.status===401&&data?.code==='42501')return Response.json({code:'42501'},{status:403});
      if(known.get(data?.code)===response.status)
        return Response.json({code:data.code},{status:response.status});
      return unknown();
    }catch{
      // A failed response may follow a commit. Do not retry or forward provider details.
      return unknown();
    }
  }};
}
