// The pin narrows Worker routing only. SQL independently requires an active
// admission for the verified actor, password session, site and exact hostname.
import {decodeJwt} from 'jose';
import {configuration,digest,TARGET,type UsersEnv} from '../config.ts';
import {exact,uuid} from '../business/protocol.mjs';
import {businessBinding,createBusinessBinding} from '../business/binding.mjs';
import {createS36RpcTransport} from '../business/s36-rpc-transport.mjs';
import type {Session} from '../auth/session';
import {authorizeDraft,introductionService} from './introduction-server';
import {managedMode,managedSigner,readManagedResult} from './managed-product.ts';
import {productText} from './product-text.ts';

export const ownerHost='xiangsongfei.sites.example-cv.com';
const fields=new Set(['USERS_APP_ORIGIN','USERS_CURRENT_PASSWORD_POLICY','USERS_MODE','USERS_PROJECT_REF',
  'USERS_RECOVERY_STATE','USERS_SUPABASE_URL','USERS_AI_AUDIENCE','USERS_AI_INLINE_FAST','USERS_AI_MODE',
  'USERS_PRIVATE_TEXT_HISTORY','USERS_PRODUCT_TEXT_MODE','USERS_OWNER_AI_OPENAI_KEY','USERS_PRODUCT_RPC_SECRET',
  'USERS_PUBLISHABLE_KEY','USERS_S5_OWNER_PIN']);
const unavailable=()=>Response.json({code:'RESULT_UNKNOWN'},{status:503});
export const ownerPin=(uid:string)=>digest(TARGET+'\0private-review-v1\0'+uid);

export function privateOwner(env:UsersEnv){
  if(env.USERS_MODE!=='production'||env.USERS_PROJECT_REF!==TARGET||env.USERS_PRODUCT_TEXT_MODE!==managedMode||
    typeof env.USERS_S5_OWNER_PIN!=='string'||!/^[0-9a-f]{64}$/.test(env.USERS_S5_OWNER_PIN)||
    Object.keys(env).some(k=>k.startsWith('USERS_')&&!fields.has(k))||!productText(env))return;
  const {url:endpoint,key}=configuration(env);
  const eligible=async(uid:string)=>uuid(uid)&&await ownerPin(uid)===env.USERS_S5_OWNER_PIN;
  const sign=managedSigner(env.USERS_PRODUCT_RPC_SECRET!);
  const mtls:Pick<Fetcher,'fetch'>={async fetch(input,init){
    try{
      const op=input===endpoint+'/rpc/s5_appearance'?'s5_appearance':input===endpoint+'/rpc/s5_release'?'s5_release':null;
      const headers=new Headers(init?.headers),auth=headers.get('authorization');
      if(!op||!auth||!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)||auth.length>16384||
        init?.method!=='POST'||!init.signal||init.redirect!=='manual'||typeof init.body!=='string'||
        headers.has('cookie')||headers.get('content-type')!=='application/json'||new TextEncoder().encode(init.body).length>4096)
        return unavailable();
      const release=op==='s5_release';
      const args=exact(JSON.parse(init.body),['target',release?'view_key':'action','command']);
      if(!uuid(args.target)||!(release?['source','status','details','review','receipt'].includes(args.view_key):
        ['save','receipt','read'].includes(args.action))||args.view_key==='review'&&args.command?.slug!=='xiangsongfei')
        return unavailable();
      const {sub,session_id,iat,iss,aud,role}=decodeJwt(auth.slice(7));
      if(!sub||!await eligible(sub)||!uuid(session_id)||!Number.isSafeInteger(iat)||
        iss!==endpoint+'/auth/v1'||aud!=='authenticated'||role!=='authenticated')return unavailable();
      const payload=JSON.stringify({v:1,project:TARGET,uid:sub,sid:session_id,iat,at:Math.floor(Date.now()/1000),
        nonce:crypto.randomUUID(),op,args});
      const proof=await sign(payload);
      init.signal.throwIfAborted();
      const result=await fetch(endpoint+'/rest/v1/rpc/ecv_s5_owner_v1',{method:'POST',redirect:'manual',signal:init.signal,
        headers:{apikey:key,Authorization:auth,'Content-Type':'application/json','Accept-Profile':'public','Content-Profile':'public'},
        body:JSON.stringify({payload,proof})});
      const value=await readManagedResult(result,result.status===200&&['source','review'].includes(args.view_key)?2_000_000:4096);
      if(result.status===200)return Response.json(value);
      if(value?.code==='42501'&&[401,403].includes(result.status))return Response.json({code:'42501'},{status:403});
      if((value?.code==='22023'&&result.status===400)||(value?.code==='PT409'&&result.status===409))
        return Response.json({code:value.code},{status:result.status});
      return unavailable();
    }catch{return unavailable();}
  }};
  return {endpoint,mtls,eligible};
}

// Failed or expired S5 admission must leave the existing product usable.
export async function privateDashboard(env:UsersEnv,session:Session,uid:string,scope:string){
  try{
    const owner=privateOwner(env);
    if(!owner||!await owner.eligible(uid))return false;
    const auth=await authorizeDraft(env,session);
    if(auth.uid!==uid||auth.scope!==scope)return false;
    const target=await introductionService(env,auth).mine(auth.handle);
    if(!target)return false;
    const settings={project:auth.project,authIssuer:auth.authIssuer,privateOrigin:owner.endpoint,
      registrarHost:new URL(owner.endpoint).hostname,testOnly:false};
    const rpc=createS36RpcTransport({scope:businessBinding(createBusinessBinding(settings)),project:auth.project,
      enabled:true,endpoint:owner.endpoint,identity:auth.identity,mtls:owner.mtls,timeoutMs:4500,
      rpcResponseLimit:()=>4096,checkRpc(name:string,input:unknown){
        const row=exact(input,['target','view_key','command']);
        if(name!=='s5_release'||row.target!==target||row.view_key!=='status'||row.command!==null)throw Error('invalid scope');
      }});
    const status=await rpc(auth.handle,'s5_release',{target,view_key:'status',command:null});
    return status?.siteId===target&&status.revision===0&&status.snapshotId===null&&status.verifiedOrigin===null;
  }catch{return false;}
}
