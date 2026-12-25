// Worker-only transport for the private pilot. No browser-selected RPC names,
// project identifiers, signing material, or caller-supplied identity fields.
import {decodeJwt} from 'jose';
import {type UsersEnv,configuration,usesOwnerText} from '../config.ts';
import {exact,uuid} from '../business/protocol.mjs';
import {readManagedResult,managedMode,managedSigner,managedTextPolicies} from './managed-product.ts';
import {rehearsalOrigin} from '../publication/text-review.ts';

const fail=()=>Response.json({code:'RESULT_UNKNOWN'},{status:503});
const outcomes=new Map([['42501',403],['22023',400],['PT409',409],['PT404',404],['PT503',503]]);
const encoder=new TextEncoder();

const allowed=new Set(['USERS_MODE','USERS_PROJECT_REF','USERS_APP_ORIGIN','USERS_SUPABASE_URL',
  'USERS_PUBLISHABLE_KEY','USERS_CURRENT_PASSWORD_POLICY','USERS_PRODUCT_TEXT_MODE','USERS_PRODUCT_RPC_SECRET',
  'USERS_S5_MANAGED_MODE','USERS_S5_OWNER_PINS','USERS_S5_PRIVATE_UNTIL','USERS_RECOVERY_STATE',
  'USERS_AI_MODE','USERS_AI_ADMISSION']);

export function managedPublishing(env:UsersEnv){
  if(!['isolated','s5-private'].includes(env.USERS_MODE)||env.USERS_S5_MANAGED_MODE!=='signed-v1'||
     env.USERS_PRODUCT_TEXT_MODE!==managedMode||env.USERS_CURRENT_PASSWORD_POLICY!=='ON'||
     !env.USERS_PUBLISHABLE_KEY?.startsWith('sb_publishable_')||
     typeof env.USERS_PRODUCT_RPC_SECRET!=='string'||!/^[a-f0-9]{64}$/.test(env.USERS_PRODUCT_RPC_SECRET)||
     Object.keys(env).some(name=>name.startsWith('USERS_')&&!allowed.has(name))||
     env.USERS_AI_MODE!==undefined&&env.USERS_AI_MODE!=='mock'||
     env.USERS_MODE==='s5-private'&&(env.USERS_AI_MODE!==undefined||env.USERS_AI_ADMISSION!==undefined)&&
       (env.USERS_AI_MODE!=='mock'||typeof env.USERS_AI_ADMISSION?.fetch!=='function')||
     env.USERS_S5_OWNER_PINS!==undefined&&!/^[a-f0-9]{64}(,[a-f0-9]{64})?$/.test(env.USERS_S5_OWNER_PINS))return;
  // Configuration pins the issuer, database endpoint and local application.
  let config;
  try{config=configuration(env);}catch{return;}
  const {url:endpoint,project,key}=config;
  const sign=managedSigner(env.USERS_PRODUCT_RPC_SECRET);
  // The lab exposes a separately gated draft gateway. Never fall back to the
  // existing account facade if that gateway is unavailable or denies a call.
  const draftRoutine=env.USERS_MODE==='s5-private'?'ecv_s5_draft_v1':'ecv_account_text_v1';

  async function post(routine:string,op:string,args:unknown,identity:object,limit:number,signal:AbortSignal,auth?:string){
    const payload=JSON.stringify({v:1,project,...identity,at:Math.floor(Date.now()/1000),nonce:crypto.randomUUID(),op,args});
    const proof=await sign(payload);
    signal.throwIfAborted();
    const response=await fetch(endpoint+'/rest/v1/rpc/'+routine,{method:'POST',redirect:'manual',signal,
      headers:{apikey:key,'content-type':'application/json','content-profile':'public','accept-profile':'public',
        ...(auth?{Authorization:auth}:{})},body:JSON.stringify({payload,proof})});
    const data=await readManagedResult(response,response.status===200?limit:4096);
    signal.throwIfAborted();
    if(response.status===200)return Response.json(data);
    if(data?.code==='42501'&&response.status===401)return Response.json({code:'42501'},{status:403});
    if(outcomes.get(data?.code)===response.status)return Response.json({code:data.code},{status:response.status});
    return fail();
  }

  const mtls:Pick<Fetcher,'fetch'>={async fetch(input,init){
    try{
      const headers=new Headers(init?.headers);
      const auth=headers.get('authorization');
      if(!auth||!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)||auth.length>16384||!init?.signal||
         init.method!=='POST'||init.redirect!=='manual'||headers.get('content-type')!=='application/json'||
         typeof init.body!=='string'||headers.has('cookie'))return fail();
      const policy=managedTextPolicies.find(p=>input===endpoint+'/rpc/'+p.routine);
      const op=input===endpoint+'/rpc/s5_release'?'s5_release':
        input===endpoint+'/rpc/s5_appearance'?'s5_appearance':policy?.routine;
      if(!op||encoder.encode(init.body).length>(policy?.requestLimit??4096))return fail();
      const args=JSON.parse(init.body);
      if(JSON.stringify(args)!==init.body)return fail();
      const {sub,session_id,iat,iss,aud,role}=decodeJwt(auth.slice(7));
      if(!uuid(sub)||!uuid(session_id)||!Number.isSafeInteger(iat)||iss!==endpoint+'/auth/v1'||
         aud!=='authenticated'||role!=='authenticated'||!await usesOwnerText(env,String(sub)))return fail();
      const actor={uid:sub,sid:session_id,iat};
      if(policy){
        const call=policy.readCall(args);
        const reply=await post(draftRoutine,op,args,actor,policy.responseLimit,init.signal,auth);
        return reply.ok?Response.json(policy.readReply(await reply.json(),call)):reply;
      }
      // The J5 and J6 handlers validate each inner command and verify the
      // returned site, revision and receipt before anything reaches the UI.
      const release=op==='s5_release';
      const row=exact(args,['target',release?'view_key':'action','command']);
      if(!uuid(row.target)||!(release?['details','status','source','review','submit','receipt'].includes(row.view_key):
        ['read','save','receipt'].includes(row.action)))return fail();
      return await post('ecv_s5_text_v1',op,args,actor,(row.view_key==='review'||row.view_key==='source')?2_000_000:4096,init.signal,auth);
    }catch{return fail();}
  }};
  const visitor:Pick<Fetcher,'fetch'>={async fetch(input,init){
    try{
      if(input!==endpoint+'/current'||init?.method!=='POST'||!init.signal||init.redirect!=='manual'||
        typeof init.body!=='string'||init.body.length>200)return fail();
      const {hostname}=exact(JSON.parse(init.body),['hostname']);
      if(typeof hostname!=='string'||rehearsalOrigin(hostname.split('.')[0])!=='https://'+hostname)return fail();
      return await post('ecv_s5_public_v1','s5_public',{hostname},{},2_000_000,init.signal);
    }catch{return fail();}
  }};
  return {endpoint,mtls,visitor};
}
