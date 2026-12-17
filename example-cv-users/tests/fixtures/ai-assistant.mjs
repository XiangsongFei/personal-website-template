import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realAuthority,TEST_KEY} from '../auth-fixture.mjs';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {runtime} from '../runtime.mjs';

export async function aiFixture({origin='https://localhost:8795',production=false,now,sessionLifetime,withEditor=false,textSeed,jointRehearsal=false,targetedRehearsal=false,history,withRuntime={},providerRehearsal,ownerProvider,artifact}={}){
  const project=production?'makwjnbubmrmopjhzror':'isolated-users';
  if(ownerProvider&&!production)throw Error('Expected production-shaped test bindings');
  const testProjectKey='sk-proj-SYNTHETIC_OWNER_WIRE_TEST';
  const meter='gpt-6.2-sol-standard-30m-v1';
  const authUrl=production?'https://'+project+'.supabase.co':'https://users.auth.example.invalid';
  const auth=await realAuthority({url:authUrl,now,sessionLifetime});
  const sites=new Map(Object.values(auth.ids).map(uid=>[uid,{id:randomUUID(),record:randomUUID(),revision:1}]));
  if(targetedRehearsal)sites.get(auth.ids.A).sibling=randomUUID();
  const controls={closed:false,revoked:false,eligible:true,quota:false,unknown:false,holdFinish:null,expiredSites:new Set(),agedRequests:new Set(),meter};
  const editor=withEditor?createResumeTextRpc(auth,new Map([...sites].map(([uid,site])=>[uid,site.id])),
    undefined,textSeed?.(sites)??[...sites.values()].map((site,index)=>({siteId:site.id,section:'projects',revision:site.revision,
      content:{entries:[{id:site.record,position:0,translations:{zh:{title:jointRehearsal&&index===1?'':'初始项目'},
        en:{title:jointRehearsal&&index===1?'Original project':''}},methods:{zh:[],en:[]}},
      ...(site.sibling?[{id:site.sibling,position:1,translations:{zh:{title:'路线目录'},en:{title:'Route index'}},methods:{zh:[],en:[]}}]:[])]}}))):undefined;
  const events=[],receipts=new Map(),providerErrors=[];
  const pending=row=>row.state==='pending'&&!controls.agedRequests.has(row.requestId);
  const reply=state=>Response.json({state});
  const runtimeOptions={
    bindings:{USERS_MODE:production?'production':'isolated',USERS_PROJECT_REF:project,USERS_AI_MODE:ownerProvider?'owner-meter-v1':providerRehearsal?'mock-wire':'mock',
      USERS_SUPABASE_URL:authUrl,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
      ...(ownerProvider?{USERS_OWNER_AI_OPENAI_KEY:testProjectKey}:{}),
      USERS_CURRENT_PASSWORD_POLICY:'ON',...(editor?{USERS_RESUME_TEXT_MODE:'synthetic'}:{}),
      ...(history?{USERS_HISTORY_MODE:'synthetic',USERS_PUBLICATION_HISTORY_MODE:'candidate'}:{})},
    serviceBindings:{...(providerRehearsal?{USERS_AI_PROVIDER_REHEARSAL:providerRehearsal}:{}),...(editor?{USERS_RESUME_TEXT_RPC:editor.rpc}:{}),...(history?{USERS_HISTORY_RPC:history(auth)}:{}),[ownerProvider?'USERS_OWNER_AI_ADMISSION':'USERS_AI_ADMISSION']:async request=>{
      assert.equal(request.url,ownerProvider?'https://owner-ai.internal.example-cv.com/rpc/owner_ai_admission':
        'https://users.ai-admission.example.invalid/rpc/s412_ai_admission');
      const identity=auth.principal(request),{action,args}=await request.json();
      events.push({action,requestId:args.requestId});
      if(controls.closed)return reply('closed');
      if(!identity||controls.revoked||!controls.eligible)return reply('denied');
      const site=sites.get(identity.id),key=site.id+args.requestId,existing=receipts.get(key);
      if(controls.expiredSites.has(site.id))return Response.json({code:'42501'},{status:403});
      if(existing&&existing.sid!==identity.sid)return reply('denied');
      if(existing&&existing.fingerprint!==args.fingerprint)return reply('conflict');
      const state=existing?.state==='pending'&&!pending(existing)?'unknown':existing?.state;
      if(action===(ownerProvider?'resolve':'receipt'))return Response.json({state:state??'unknown',requestId:args.requestId});
      if(ownerProvider)assert.equal(args.meter,meter);
      if(action==='finish'){
        if(!existing)return reply('unknown');
        if(existing.permit!==args.permit)return reply('denied');
        if(typeof controls.holdFinish==='function')await controls.holdFinish(args.requestId);
        else if(controls.holdFinish)await controls.holdFinish;
        if(!pending(existing))return reply('unknown');
        if(controls.unknown==='before')return new Response(null,{status:503});
        existing.state=args.state;
        if(ownerProvider){
          assert.equal(args.units,undefined);
          existing.usage=args.inputTokens===null&&args.outputTokens===null?null:{input:args.inputTokens,output:args.outputTokens};
        }else existing.units=args.units;
        return controls.unknown?new Response(null,{status:503}):reply('settled');
      }
      assert.equal(action,'reserve');
      if(existing)return ownerProvider?Response.json({state,requestId:args.requestId}):reply(state);
      if(args.binding&&(args.binding.siteId!==site.id||
        args.binding.recordId!==(jointRehearsal&&args.binding.section==='profile'?null:site.record)))return reply('denied');
      const revision=editor&&args.binding?
        editor.previewSections(site.id).find(row=>row.section===args.binding.section)?.revision:site.revision;
      if(args.binding&&args.binding.revision!==revision)return reply('stale');
      if([...receipts.values()].some(row=>row.siteId===site.id&&pending(row)))return reply('concurrent');
      if(controls.quota)return reply('quota');
      const permit=randomUUID();
      receipts.set(key,{requestId:args.requestId,siteId:site.id,sid:identity.sid,permit,state:'pending',units:31500,fingerprint:args.fingerprint});
      return Response.json({state:'reserved',permit,...(ownerProvider?{meter:controls.meter}:{})});
    }},
    outboundService:async request=>{
      if(ownerProvider&&request.url==='https://api.openai.com/v1/responses'){
        try{
          assert.ok(request.headers.get('authorization')==='Bearer '+testProjectKey,'synthetic provider credential missing');
          assert.equal(request.headers.get('cookie'),null);
          return await ownerProvider(request);
        }catch(error){providerErrors.push(error);throw error;}
      }
      assert.equal(new URL(request.url).origin,authUrl);
      return auth.fetch(request);
    },
    ...withRuntime,
  };
  const mf=runtime(runtimeOptions,artifact);
  return {mf,auth,sites,controls,events,receipts,editor,providerErrors,
    withoutOwnerProviderKey(){
      const {USERS_OWNER_AI_OPENAI_KEY,...bindings}=runtimeOptions.bindings;
      assert.ok(USERS_OWNER_AI_OPENAI_KEY);
      return runtime({...runtimeOptions,bindings},artifact);
    },
  };
}
