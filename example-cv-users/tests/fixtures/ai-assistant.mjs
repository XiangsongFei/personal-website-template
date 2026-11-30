import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realAuthority,TEST_KEY} from '../auth-fixture.mjs';
import {createResumeTextRpc} from './resume-text-rpc.mjs';
import {runtime} from '../runtime.mjs';

export async function aiFixture({origin='https://localhost:8795',production=false,now,sessionLifetime,withEditor=false,jointRehearsal=false,withRuntime={}}={}){
  const project=production?'makwjnbubmrmopjhzror':'isolated-users';
  const authUrl=production?'https://'+project+'.supabase.co':'https://users.auth.example.invalid';
  const auth=await realAuthority({url:authUrl,now,sessionLifetime});
  const sites=new Map(Object.values(auth.ids).map(uid=>[uid,{id:randomUUID(),record:randomUUID(),revision:1}]));
  const controls={closed:false,revoked:false,eligible:true,quota:false,unknown:false,holdFinish:null};
  const editor=withEditor?createResumeTextRpc(auth,new Map([...sites].map(([uid,site])=>[uid,site.id])),
    undefined,[...sites.values()].map((site,index)=>({siteId:site.id,section:'projects',revision:site.revision,
      content:{entries:[{id:site.record,position:0,translations:{zh:{title:jointRehearsal&&index===1?'':'初始项目'},
        en:{title:jointRehearsal&&index===1?'Original project':''}},methods:{zh:[],en:[]}}]}}))):undefined;
  const events=[],receipts=new Map();
  const reply=state=>Response.json({state});
  const mf=runtime({
    bindings:{USERS_MODE:production?'production':'isolated',USERS_PROJECT_REF:project,USERS_AI_MODE:'mock',
      USERS_SUPABASE_URL:authUrl,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',...(editor?{USERS_RESUME_TEXT_MODE:'synthetic'}:{})},
    serviceBindings:{...(editor?{USERS_RESUME_TEXT_RPC:editor.rpc}:{}),USERS_AI_ADMISSION:async request=>{
      assert.equal(new URL(request.url).href,'https://users.ai-admission.example.invalid/rpc/s412_ai_admission');
      const identity=auth.principal(request),{action,args}=await request.json();
      events.push({action,requestId:args.requestId});
      if(controls.closed)return reply('closed');
      if(!identity||controls.revoked||!controls.eligible)return reply('denied');
      const site=sites.get(identity.id),key=site.id+args.requestId,existing=receipts.get(key);
      if(existing&&existing.sid!==identity.sid)return reply('denied');
      if(existing&&existing.fingerprint!==args.fingerprint)return reply('conflict');
      if(action==='receipt')return Response.json({state:existing?.state??'unknown',requestId:args.requestId});
      if(action==='finish'){
        if(!existing||existing.permit!==args.permit||existing.state!=='pending')return reply('denied');
        existing.state=args.state;
        if(controls.holdFinish)await controls.holdFinish;
        return controls.unknown?new Response(null,{status:503}):reply('settled');
      }
      assert.equal(action,'reserve');
      if(existing)return reply(existing.state);
      if(args.binding&&(args.binding.siteId!==site.id||
        args.binding.recordId!==(jointRehearsal&&args.binding.section==='profile'?null:site.record)))return reply('denied');
      const revision=editor&&args.binding?
        editor.previewSections(site.id).find(row=>row.section===args.binding.section)?.revision:site.revision;
      if(args.binding&&args.binding.revision!==revision)return reply('stale');
      if(controls.quota)return reply('quota');
      const permit=randomUUID();
      receipts.set(key,{sid:identity.sid,permit,state:'pending',fingerprint:args.fingerprint});
      return Response.json({state:'reserved',permit});
    }},
    outboundService:request=>auth.fetch(request),
    ...withRuntime,
  });
  return {mf,auth,sites,controls,events,receipts,editor};
}
