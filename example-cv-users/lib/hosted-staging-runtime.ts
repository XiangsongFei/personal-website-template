// Offline Worker and receiver composition. No fetch, session, listener or live
// business binding can be supplied. Auth, R3 and mTLS remain mandatory at dispatch.
import {composeClosedStaging} from './hosted-staging-offline.ts';
import {deny} from './business/protocol.mjs';
import {ownerSetupPath} from './site/owner-setup-contract.ts';

type Policy<T> = {
  routine:string;requestLimit:number;responseLimit:number;
  readCall(value:unknown):T;
  readReply(value:unknown,call:T):unknown;
};

const size=(value:string)=>new TextEncoder().encode(value).length;
function decode(raw:string,limit:number,reply=false){
  const reject=()=>reply?deny('RESULT_UNKNOWN',503):deny('INVALID_INPUT',400);
  if(typeof raw!=='string'||!raw.length||raw.length>limit||size(raw)>limit)return reject();
  try{return JSON.parse(raw);}
  catch{return reject();}
}

export function composeClosedRuntime(...args:Parameters<typeof composeClosedStaging>){
  const draft=composeClosedStaging(...args);
  const {database,qualification}=draft;
  const receivers=draft.channels.map(({service,binding,origin,trustedFingerprint})=>Object.freeze({
    enabled:false as const,service,binding,origin,trustedFingerprint,
    project:draft.project,authIssuer:draft.issuer,registrarHost:database.databaseHost,
    socketPath:database.socketPath,profile:database.profile,
  }));
  const receiver=(service:typeof receivers[number]['service'])=>receivers.find(r=>r.service===service)!;
  const login=receiver('qualification');

  // Validate the serialized copy and retain it for the matching reply. A caller
  // cannot change the request ID or response policy by mutating the input later.
  function prepare<T>(service:'setup'|'text',policy:Policy<T>,input:unknown){
    const target=receiver(service);
    const body=JSON.stringify(input);
    const call=policy.readCall(decode(body,policy.requestLimit));
    const path='/rpc/'+policy.routine;
    return Object.freeze({
      enabled:false as const,binding:target.binding,url:target.origin+path,method:'POST' as const,
      body,postgrest:Object.freeze({socketPath:target.socketPath,path,
        headers:Object.freeze({'Accept-Profile':target.profile,'Content-Profile':target.profile})}),
      readReply(status:number,raw:string){
        const value=decode(raw,policy.responseLimit,true);
        if(status===200)return policy.readReply(value,call);
        if(status===403&&value?.code==='42501')return deny('BUSINESS_DENIED',403);
        if(status===409&&value?.code==='PT409')return deny('REQUEST_CONFLICT',409);
        if(status===400&&value?.code==='22023')return deny('INVALID_INPUT',400);
        if(status===503&&value?.code==='PT503')return deny('NOT_CONFIGURED',503);
        return deny('RESULT_UNKNOWN',503);
      },
    });
  }

  return Object.freeze({
    enabled:false as const,
    worker:Object.freeze({name:draft.worker,origin:draft.appOrigin,recoveryNamespace:draft.recoveryNamespace,
      accountId:draft.accountId,authOrigin:draft.authOrigin,issuer:draft.issuer,jwks:draft.jwks}),
    receivers:Object.freeze(receivers),
    qualification:Object.freeze({...qualification,enabled:false as const,
      binding:login.binding,url:login.origin+qualification.login,method:'POST' as const,
      phaseOne:true,phaseOneActivity:false,
      registrarSocket:'/run/ecv-staging/registrar.sock',
      verifierRole:'goal_c_r3_probe_verifier',registrarRole:'goal_c_r3_probe_registrar'}),
    database:Object.freeze({...database,loginRole:'goal_c_r3_probe_api',requestRole:'goal_c_r3_probe_request'}),
    status:()=>prepare('setup',draft.setup,{action:'status',args:{}}),
    // Internal calls after the existing Owner handler's origin, session and
    // workspace checks. Only the private status call may omit the application path.
    setup(path:string,args:unknown){
      const action=path===ownerSetupPath?'create':path===ownerSetupPath+'/receipt'?'resolve':undefined;
      if(!action)return deny('INVALID_INPUT',400);
      return prepare('setup',draft.setup,{action,args});
    },
    text(routine:string,input:unknown){
      const policy=draft.text.find(item=>item.routine===routine);
      if(!policy)return deny('INVALID_INPUT',400);
      return prepare('text',policy,input);
    },
  });
}
