// In-process isolated pilot only. No admin client, credential files or public listener.
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {decodeJwt} from 'jose';
import {runtime} from '../../tests/runtime.mjs';
import {configuration,usesOwnerText} from '../../lib/config.ts';
import {managedMode} from '../../lib/site/managed-product.ts';
import {managedPublishing} from '../../lib/site/managed-publishing.ts';

const origin='https://localhost:8795';
const hash=s=>createHash('sha256').update(s).digest('hex');
const assert=(ok,label)=>{if(!ok)throw Error(label);};
const routes=new Set(['POST /auth/v1/token?grant_type=password','POST /auth/v1/token?grant_type=refresh_token',
  'GET /auth/v1/.well-known/jwks.json','GET /auth/v1/user','POST /auth/v1/logout?scope=local',
  ...['draft','text','public'].map(name=>'POST /rest/v1/rpc/ecv_s5_'+name+'_v1')]);
const codes=/^(42501|22023|23505|PT[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/;
export async function privateWorker({project,key,secret,until,accounts,directory='dist',report=()=>{}}){
  assert(accounts.length===2&&new Set(accounts.map(a=>a.id)).size===2&&
    accounts.every(a=>/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a.id)&&
      /^s5pilot-[0-9a-f]{24}@example\.invalid$/.test(a.email)),'pilot pair');
  const endpoint='https://'+project+'.supabase.co';
  const pins=accounts.map(a=>hash(project+'\0s5-owner\0'+a.id)).join(',');
  const admissions=new Map(),sessions=new Map(),stats=new Map(),calls=[],controls={};
  const bindings={USERS_MODE:'s5-private',USERS_PROJECT_REF:project,USERS_APP_ORIGIN:origin,
    USERS_SUPABASE_URL:endpoint,USERS_PUBLISHABLE_KEY:key,USERS_CURRENT_PASSWORD_POLICY:'ON',
    USERS_S5_OWNER_PINS:pins,USERS_AI_MODE:'mock',USERS_S5_MANAGED_MODE:'signed-v1',
    USERS_S5_PRIVATE_UNTIL:String(until),USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:secret};
  const guard=()=>{configuration(bindings);assert(until<=Date.now()+90*60000,'pilot deadline');};
  guard();
  const headers={apikey:key,'content-type':'application/json'};
  const timed=()=>AbortSignal.timeout(15000);
  let worker,failures=0;
  async function outboundService(req){
    try{
      guard();
      const url=new URL(req.url),route=req.method+' '+url.pathname+url.search;
      assert(url.origin===endpoint&&!url.username&&!url.password&&routes.has(route)&&
        req.headers.get('apikey')===key&&!req.headers.has('cookie'),'endpoint');
      const body=req.method==='POST'?await req.text():undefined;
      const auth=req.headers.get('authorization');
      const password=route.endsWith('=password'),refresh=route.endsWith('=refresh_token');
      const logout=route.endsWith('scope=local');
      const publicRpc=route.endsWith('ecv_s5_public_v1');
      const rpc=route.includes('/rest/v1/');
      if(password){
        const input=JSON.parse(body);
        assert(accounts.some(a=>a.email===input.email&&a.password===input.password),'account');
      }else if(refresh){
        const {refresh_token}=JSON.parse(body);
        assert([...sessions.values()].some(s=>s.refresh===refresh_token),'session');
      }else if(!publicRpc&&!route.endsWith('/jwks.json')){
        assert(auth&&[...sessions.values()].some(s=>'Bearer '+s.access===auth),'session');
      }
      if(publicRpc)assert(!auth,'anonymous');
      const h=new Headers(req.headers);
      for(const k of ['host','connection','content-length','accept-encoding','transfer-encoding','cf-connecting-ip','x-forwarded-for'])h.delete(k);
      let trace;
      if(rpc){
        const {op,args}=JSON.parse(JSON.parse(body).payload);
        trace={op,view:args.view_key};
        calls.push(trace);
        if(controls.before)await controls.before({op,args:{view_key:args.view_key}});
      }
      const start=Date.now();
      const r=await fetch(req.url,{method:req.method,headers:h,redirect:'error',body,signal:timed()});
      const data=r.status===204?null:await r.text();
      const tag=route+' '+r.status;
      const metric=stats.get(tag)??{count:0,ms:0,max:0};
      const elapsed=Date.now()-start;
      if(trace)Object.assign(trace,{status:r.status,elapsed});
      metric.count++;metric.ms+=elapsed;metric.max=Math.max(metric.max,elapsed);stats.set(tag,metric);
      if(r.ok&&(password||refresh)){
        const value=JSON.parse(data);
        assert(accounts.some(a=>a.id===value.user.id&&a.email===value.user.email)&&value.refresh_token&&value.access_token,'verified account');
        sessions.set(value.user.id,{access:value.access_token,refresh:value.refresh_token});
      }
      if(r.ok&&logout)for(const [id,s] of sessions)if('Bearer '+s.access===auth)sessions.delete(id);
      if(!r.ok){
        const code=JSON.parse(data)?.code;
        report([route,r.status,codes.test(String(code))?code:'unclassified']);
      }
      if(rpc&&r.ok)assert(r.headers.get('content-type')?.startsWith('application/json'),'rpc response');
      return new Response(data,{status:r.status,headers:{'content-type':r.headers.get('content-type')??'',
        'x-supabase-api-version':r.headers.get('x-supabase-api-version')??''}});
    }catch(error){
      failures++;
      report(['egress_failure',['endpoint','account','session','anonymous','verified account','rpc response'].includes(error.message)?error.message:'transport']);
      return Response.json({code:'UNAVAILABLE'},{status:503});
    }
  }
  async function draft(access,op){
    guard();
    assert(['prepare_private_workspace','get_my_site'].includes(op),'operation');
    const {sub:uid,session_id:sid,iat}=decodeJwt(access);
    assert(sessions.get(uid)?.access===access&&await usesOwnerText(bindings,uid),'session');
    const payload=JSON.stringify({v:1,project,uid,sid,iat,at:Math.floor(Date.now()/1000),nonce:randomUUID(),op,args:{}});
    const proof=createHmac('sha256',secret).update(payload).digest('hex');
    const r=await outboundService(new Request(endpoint+'/rest/v1/rpc/ecv_s5_draft_v1',{
      headers:{...headers,authorization:'Bearer '+access},method:'POST',body:JSON.stringify({payload,proof})}));
    assert(r.ok,'draft '+r.status);
    return r.json();
  }
  async function admission(req){
    guard();
    const denied=()=>Response.json({state:'denied'});
    if(req.url!=='https://users.ai-admission.example.invalid/rpc/s412_ai_admission'||req.method!=='POST'||req.headers.has('cookie'))return denied();
    const auth=req.headers.get('authorization');
    if(!auth||![...sessions.values()].some(s=>'Bearer '+s.access===auth))return denied();
    const token=auth.slice(7),{session_id:sid,sub}=decodeJwt(token);
    const {action,args}=await req.json();
    const id=sub+':'+sid+':'+args.requestId;
    const prior=admissions.get(id);
    if(prior&&prior.fingerprint!==args.fingerprint)return Response.json({state:'conflict'});
    if(action==='receipt')return Response.json({state:prior?.state??'unknown',requestId:args.requestId});
    if(action==='reserve'&&!prior){
      const {site}=await draft(token,'get_my_site');
      if(!site||args.binding?.siteId!==site.id||args.binding.section!=='introduction')return denied();
      if(args.binding.revision!==site.draft_revision)return Response.json({state:'stale'});
      if(admissions.has(id))return denied();
      const permit=randomUUID();
      admissions.set(id,{state:'pending',permit,fingerprint:args.fingerprint});
      return Response.json({state:'reserved',permit});
    }
    if(action==='finish'&&prior?.state==='pending'&&prior.permit===args.permit){
      prior.state=args.state;
      return Response.json({state:'settled'});
    }
    return denied();
  }
  async function boot(){
    guard();
    assert(managedPublishing({...bindings,USERS_AI_ADMISSION:{fetch:admission}}),'invalid pilot');
    worker=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],bindings,
      serviceBindings:{USERS_AI_ADMISSION:admission},outboundService},directory);
    await worker.ready;
  }
  // Exercise the server's session check on a credential just logged out by
  // this harness. No token is returned to the test caller or recorded.
  async function verifyLogout(account){
    guard();
    assert(accounts.includes(account)&&!sessions.size,'pilot pair');
    const r=await outboundService(new Request(endpoint+'/auth/v1/token?grant_type=password',{headers,
      body:JSON.stringify({email:account.email,password:account.password}),method:'POST'}));
    assert(r.ok,'password '+r.status);
    const token=sessions.get(account.id).access;
    try{
      await draft(token,'prepare_private_workspace');
      const mine=await draft(token,'get_my_site');
      assert(mine.site?.id,'workspace confirmation');
    }finally{await logoutAll();}
    const {sub:uid,session_id:sid,iat}=decodeJwt(token);
    const payload=JSON.stringify({v:1,project,uid,sid,iat,at:Math.floor(Date.now()/1000),
      nonce:randomUUID(),op:'get_my_site',args:{}});
    const proof=createHmac('sha256',secret).update(payload).digest('hex');
    const result=await fetch(endpoint+'/rest/v1/rpc/ecv_s5_draft_v1',{method:'POST',redirect:'error',
      headers:{...headers,authorization:'Bearer '+token},body:JSON.stringify({payload,proof}),signal:timed()});
    report(['old-session',result.status]);
    assert([401,403].includes(result.status),'previous session accepted');
  }
  async function logoutAll(){
    let errors=0;
    for(const [id,s] of sessions){
      try{
        const r=await fetch(endpoint+'/auth/v1/logout?scope=local',{headers:{...headers,authorization:'Bearer '+s.access},
          method:'POST',redirect:'error',signal:timed()});
        if(!r.ok)errors++;else sessions.delete(id);
      }catch{errors++;}
    }
    assert(!errors,'logout unconfirmed');
  }
  return {
    async prepare(account){
      assert(!sessions.size&&accounts.includes(account),'workspace scope');
      const r=await outboundService(new Request(endpoint+'/auth/v1/token?grant_type=password',{headers,
        body:JSON.stringify({email:account.email,password:account.password}),method:'POST'}));
      assert(r.ok,'password '+r.status);
      try{
        const token=sessions.get(account.id).access;
        const {siteId}=await draft(token,'prepare_private_workspace');
        const {site}=await draft(token,'get_my_site');
        assert(siteId&&site.id===siteId&&site.draft_revision===0,'workspace confirmation');
      }finally{await logoutAll();}
    },
    calls,controls,boot,verifyLogout,dispatchFetch:(...args)=>worker.dispatchFetch(...args),
    async restart(database){assert(database===false&&!sessions.size,'restart');await worker.dispose();worker=undefined;await boot();},
    async close(){
      try{await logoutAll();}finally{
        if(worker)await worker.dispose();
        report({stats:Object.fromEntries(stats),failures,remaining:sessions.size});
      }
      assert(!failures,'egress failures');
    }
  };
}
