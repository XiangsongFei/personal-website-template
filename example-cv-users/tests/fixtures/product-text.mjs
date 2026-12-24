import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {TARGET} from '../../lib/config.ts';
import {productMode,productOrigin} from '../../lib/site/product-text.ts';
import {productService} from '../../ops/product/text-service.mjs';
import {createOwnerAuth} from '../../lib/business/owner-auth.node.mjs';
import {workspaceScopeHeader as scopeHeader} from '../../lib/editor/introduction-dto.ts';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {realAuthority,TEST_PASSWORD,TEST_KEY} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

const app='https://admin.example-cv.com',url='https://'+TARGET+'.supabase.co';
export const env={USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:app,
  USERS_SUPABASE_URL:url,USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PUBLISHABLE_KEY:TEST_KEY,
  USERS_PRODUCT_TEXT_MODE:productMode};

// In-process Auth, PostgREST and data are synthetic. Worker bundle, admission
// request, identity adapter, receiver parsing, response matching are real.
export async function setup(t,now=Date.now,managed){
  const auth=await realAuthority({url,now}),sites=new Map(),allowed=new Set(),errors=[],calls=[];
  const gate=productService(),pin=Array(32).fill('AD').join(':');
  const {identity}=createOwnerAuth({publishableKey:TEST_KEY,fetcher:auth.fetch});
  const db=createResumeTextRpc(auth,sites);
  let unavailable=false;
  async function database(opts,body){
    assert.equal(opts.socketPath,'/run/ecv-product-api/rpc/postgrest.sock');
    assert.equal(opts.headers['Content-Profile'],'cv_product_api');
    const request=new Request('https://users.resume.example.invalid'+opts.path,
      {method:'POST',headers:opts.headers,body});
    return operation(request,opts.path);
  }
  async function operation(request,path){
    const actor=auth.principal(request);
    assert.ok(actor);
    calls.push(path);
    const {id,sid}=actor;
    if(path==='/rpc/prepare_private_workspace'){
      assert.deepEqual(await request.json(),{});
      if(unavailable)return Response.json({code:'PT503'},{status:503});
      if(!sites.has(id))sites.set(id,randomUUID());
      allowed.add(sid);
      return Response.json({siteId:sites.get(id)});
    }
    if(!allowed.has(sid))return Response.json({code:'42501'},{status:403});
    if(path==='/rpc/get_my_site')return Response.json({schema_version:1,site:{id:sites.get(id),draft_revision:0},
      capabilities:{read:true,edit:false,publish:false}});
    if(path==='/rpc/read_introduction')return Response.json({schema_version:1,site_id:sites.get(id),draft_revision:0,section_revision:0,entries:[]});
    return db.rpc(request);
  }
  function openUnixRequest(opts,receive){
    const wire=new EventEmitter();
    wire.end=body=>void database(opts,body).then(async response=>{
      receive(Object.assign(Readable.from([Buffer.from(await response.arrayBuffer())]),
        {complete:true,statusCode:response.status,headers:{'content-type':'application/json'}}));
    }).catch(e=>{errors.push(e.message);wire.emit('error',e);});
    return wire;
  }
  const mf=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],bindings:managed?.bindings??env,
    outboundService:async r=>{
      if(managed?.provider&&r.url==='https://api.openai.com/v1/responses')return managed.provider(r);
      if(!managed||!new URL(r.url).pathname.startsWith('/rest/'))return auth.fetch(r);
      try{return await managed.invoke(r,auth,operation);}
      catch(error){errors.push(error.message);throw error;}
    },serviceBindings:managed?{}:{async USERS_PRODUCT_TEXT_RPC(request){
      const u=new URL(request.url);
      assert.equal(u.origin,productOrigin);
      assert.ok(!request.headers.has('cookie'));
      const input=Object.assign(Readable.from([Buffer.from(await request.arrayBuffer())]),{
        method:request.method,url:u.pathname+u.search,complete:true,
        rawHeaders:['host',u.host,...[...request.headers].filter(([key])=>key!=='host').flat()]});
      const {status,json}=await gate.handle(input,{identity,peerFingerprint:pin,trustedFingerprint:pin,
        signal:AbortSignal.timeout(5000),openUnixRequest});
      return Response.json(json,{status});
    }}});
  t.after(async()=>{await mf.dispose();assert.deepEqual(errors,[]);});
  function client(){
    const jar=new Map();
    let scope;
    async function visit(path,data,method=data?'POST':'GET',headers={}){
      const r=await mf.dispatchFetch(app+path,{method,redirect:'manual',
        headers:{Cookie:[...jar].map(([n,v])=>n+'='+v).join('; '),...(scope?{[scopeHeader]:scope}:{}),
          ...(data?{Origin:app,'Content-Type':'application/json'}:{}),...headers},...(data?{body:JSON.stringify(data)}:{})});
      for(const line of r.headers.getSetCookie()){
        const [pair]=line.split(';'),i=pair.indexOf('=');
        if(/Max-Age=0(;|$)/.test(line))jar.delete(pair.slice(0,i));
        else jar.set(pair.slice(0,i),pair.slice(i+1));
      }
      return r;
    }
    async function login(email,expected='ready'){
      const login=await visit('/api/account/login',{email,password:TEST_PASSWORD});
      assert.equal(login.status,200);
      assert.equal((await login.json()).workspace,expected);
      const head=await visit('/dashboard/editor',undefined,'HEAD');
      scope=head.headers.get(scopeHeader);
      assert.match(scope,/^[0-9a-f]{64}$/);
      return scope;
    }
    return {visit,login,check:()=>visit('/dashboard/editor',undefined,'HEAD',{'X-Product-Text-Check':'1'})};
  }
  return {mf,auth,client,sites,allowed,calls,db,fail:()=>{unavailable=true;}};
}
