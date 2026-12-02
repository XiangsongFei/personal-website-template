import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realAuthority,TEST_KEY} from '../auth-fixture.mjs';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {runtime} from '../runtime.mjs';

export async function aiFixture({origin='https://localhost:8795',production=false,now,sessionLifetime,withEditor=false,textSeed,jointRehearsal=false,targetedRehearsal=false,history,withRuntime={},providerRehearsal,artifact}={}){
  const project=production?'makwjnbubmrmopjhzror':'isolated-users';
  const authUrl=production?'https://'+project+'.supabase.co':'https://users.auth.example.invalid';
  const auth=await realAuthority({url:authUrl,now,sessionLifetime});
  const sites=new Map(Object.values(auth.ids).map(uid=>[uid,{id:randomUUID(),record:randomUUID(),revision:1}]));
  if(targetedRehearsal)sites.get(auth.ids.A).sibling=randomUUID();
  const controls={closed:false,revoked:false,eligible:true,quota:false,unknown:false,holdFinish:null,expiredSites:new Set(),agedRequests:new Set()};
  const editor=withEditor?createResumeTextRpc(auth,new Map([...sites].map(([uid,site])=>[uid,site.id])),
    undefined,textSeed?.(sites)??[...sites.values()].map((site,index)=>({siteId:site.id,section:'projects',revision:site.revision,
      content:{entries:[{id:site.record,position:0,translations:{zh:{title:jointRehearsal&&index===1?'':'初始项目'},
        en:{title:jointRehearsal&&index===1?'Original project':''}},methods:{zh:[],en:[]}},
      ...(site.sibling?[{id:site.sibling,position:1,translations:{zh:{title:'路线目录'},en:{title:'Route index'}},methods:{zh:[],en:[]}}]:[])]}}))):undefined;
  const events=[],receipts=new Map();
  const pending=row=>row.state==='pending'&&!controls.agedRequests.has(row.requestId);
  const reply=state=>Response.json({state});
  const mf=runtime({
    bindings:{USERS_MODE:production?'production':'isolated',USERS_PROJECT_REF:project,USERS_AI_MODE:providerRehearsal?'mock-wire':'mock',
      USERS_SUPABASE_URL:authUrl,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',...(editor?{USERS_RESUME_TEXT_MODE:'synthetic'}:{}),
      ...(history?{USERS_HISTORY_MODE:'synthetic',USERS_PUBLICATION_HISTORY_MODE:'candidate'}:{})},
    serviceBindings:{...(providerRehearsal?{USERS_AI_PROVIDER_REHEARSAL:providerRehearsal}:{}),...(editor?{USERS_RESUME_TEXT_RPC:editor.rpc}:{}),...(history?{USERS_HISTORY_RPC:history(auth)}:{}),USERS_AI_ADMISSION:async request=>{
      assert.equal(new URL(request.url).href,'https://users.ai-admission.example.invalid/rpc/s412_ai_admission');
      const identity=auth.principal(request),{action,args}=await request.json();
      events.push({action,requestId:args.requestId});
      if(controls.closed)return reply('closed');
      if(!identity||controls.revoked||!controls.eligible)return reply('denied');
      const site=sites.get(identity.id),key=site.id+args.requestId,existing=receipts.get(key);
      if(controls.expiredSites.has(site.id))return Response.json({code:'42501'},{status:403});
      if(existing&&existing.sid!==identity.sid)return reply('denied');
      if(existing&&existing.fingerprint!==args.fingerprint)return reply('conflict');
      const state=existing?.state==='pending'&&!pending(existing)?'unknown':existing?.state;
      if(action==='receipt')return Response.json({state:state??'unknown',requestId:args.requestId});
      if(action==='finish'){
        if(!existing)return reply('unknown');
        if(existing.permit!==args.permit)return reply('denied');
        if(typeof controls.holdFinish==='function')await controls.holdFinish(args.requestId);
        else if(controls.holdFinish)await controls.holdFinish;
        if(!pending(existing))return reply('unknown');
        if(controls.unknown==='before')return new Response(null,{status:503});
        existing.state=args.state;
        existing.units=args.units;
        return controls.unknown?new Response(null,{status:503}):reply('settled');
      }
      assert.equal(action,'reserve');
      if(existing)return reply(state);
      if(args.binding&&(args.binding.siteId!==site.id||
        args.binding.recordId!==(jointRehearsal&&args.binding.section==='profile'?null:site.record)))return reply('denied');
      const revision=editor&&args.binding?
        editor.previewSections(site.id).find(row=>row.section===args.binding.section)?.revision:site.revision;
      if(args.binding&&args.binding.revision!==revision)return reply('stale');
      if([...receipts.values()].some(row=>row.siteId===site.id&&pending(row)))return reply('concurrent');
      if(controls.quota)return reply('quota');
      const permit=randomUUID();
      receipts.set(key,{requestId:args.requestId,siteId:site.id,sid:identity.sid,permit,state:'pending',units:31500,fingerprint:args.fingerprint});
      return Response.json({state:'reserved',permit});
    }},
    outboundService:request=>auth.fetch(request),
    ...withRuntime,
  },artifact);
  return {mf,auth,sites,controls,events,receipts,editor};
}
