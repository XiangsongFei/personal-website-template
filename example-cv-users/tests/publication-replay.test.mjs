import assert from 'node:assert/strict';
import test from 'node:test';
import {replayPublication} from '../scripts/s411/acceptance-replay.mjs';
import {limits,reserves,publicationBudget,preflightPublicationBudget} from '../scripts/s411/budget.mjs';
import {publicationFixture} from './fixtures/publication-rpc.mjs';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {request} from './helpers.mjs';

const scopeHeader='X-Workspace-Draft-Scope';
const originFor=actor=>'https://'+actor.name+'.sites.example.test/';
const ownerPath=TEST_ORIGIN+'/api/sites/publication';
const historyPath=TEST_ORIGIN+'/api/sites/history/';

test('offline acceptance replay drives the built Worker through publication, anonymous reads, history and fail-closed cases',async t=>{
  const meter=publicationBudget();
  let current='startup',depth=0;
  async function inPhase(name,run){
    if(depth>0&&current!==name)throw Error('Overlapping replay phases');
    current=name;
    depth++;
    try{return await run();}
    finally{depth--;}
  }
  const fixture=await publicationFixture({combined:true,onRequest(kind){
    if(kind==='nativeSave')meter.charge(current,{nativeSave:1});
    else if(kind==='nativeMutation')meter.charge(current,{nativeMutation:1});
    else if(kind==='nativeLookup')meter.charge(current,{lookup:1});
    else meter.charge(current,{http:1});
  }});
  const {miniflare,controls}=fixture;
  let closed=false;
  const remaining=new Set();
  t.after(async()=>{if(!closed)await miniflare.dispose();});
  function dispatch(current,url,{headers={},...init}={},extra={}){
    return inPhase(current,()=>{
      meter.charge(current,{http:1,...extra});
      return miniflare.dispatchFetch(url,{headers,...init});
    });
  }
  const receipt=await replayPublication({
    async login(name){
      const ctx={mf:miniflare,jar:new Map()};
      await inPhase('startup',async()=>{
        meter.charge('startup',{http:1,login:1});
        const reply=await request(ctx,'login',{email:'user-'+(name==='alice'?'a':'b')+'@example.invalid',password:TEST_PASSWORD});
        assert.equal(reply.status,200);
      });
      const cookie=[...ctx.jar].map(row=>row.join('=')).join('; ');
      const head=await dispatch('startup',TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
      const scope=head.headers.get(scopeHeader);
      assert.ok(scope);
      const actor={name,siteId:name==='alice'?fixture.siteA:fixture.siteB,ctx,cookie,scope};
      remaining.add(actor);
      return actor;
    },
    owner(actor,{command,lookup=false,target=actor?.siteId}={}){
      const headers={Cookie:actor?.cookie??'',[scopeHeader]:actor?.scope??''};
      if(!command)return dispatch('business',ownerPath,{headers});
      return dispatch(lookup?'reconcile':'business',ownerPath+(lookup?'/receipt':''),{method:'POST',
        headers:{...headers,Origin:TEST_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({siteId:target,command})},
      lookup?{lookup:1}:{ownerMutation:1});
    },
    publicSite(actor,headers={}){
      return dispatch('publicHistory',originFor(actor),{headers},{publicRead:1});
    },
    history(actor,view){
      return dispatch('publicHistory',historyPath+view,{headers:{Cookie:actor.cookie,[scopeHeader]:actor.scope}});
    },
    observed(actor){
      meter.charge('business',{sql:1});
      return fixture.state(actor.siteId);
    },
    async saveSource(actor){
      const draft=fixture.drafts.get(actor.siteId);
      const profile=structuredClone(draft.sections.find(row=>row.section==='profile'));
      profile.content.translations.en.name='Updated saved name';
      const project=crypto.randomUUID();
      for(const {section,revision,content} of [profile,{section:'projects',revision:0,content:{entries:[
        {id:project,position:0,translations:{zh:{title:'项目甲'},en:{title:'Private project'}},methods:{zh:[],en:[]}},
      ]}}]){
        const response=await dispatch('business',TEST_ORIGIN+'/api/sites/resume-text/save',{method:'POST',
          headers:{Cookie:actor.cookie,Origin:TEST_ORIGIN,'Content-Type':'application/json',[scopeHeader]:actor.scope},
          body:JSON.stringify({siteId:actor.siteId,section,requestId:crypto.randomUUID(),expectedRevision:revision,content})},{save:1});
        assert.equal(response.status,200);
        const saved=await response.json();
        assert.equal(saved.snapshot.revision,revision+1);
      }
      assert.equal(fixture.texts.writes,2);
    },
    async checkJoint(actor){
      const headers={Cookie:actor.cookie,[scopeHeader]:actor.scope};
      const texts=await dispatch('business',TEST_ORIGIN+'/api/sites/resume-text/projects',{headers});
      const files=await dispatch('business',TEST_ORIGIN+'/api/files',{headers});
      assert.equal(texts.status,200);
      assert.equal(files.status,200);
      assert.equal((await texts.json()).siteId,actor.siteId);
      assert.equal((await files.json()).siteId,actor.siteId);
    },
    setFault(flag){controls.lose=flag==='lose';controls.failAfterWrite=flag==='failAfterWrite';},
    deny(service,value){controls[{history:'historyDenied',publication:'deny',public:'publicDisabled'}[service]]=value;},
    logout(actor){
      return inPhase('cleanup',async()=>{
        if(!remaining.has(actor))return;
        meter.charge('cleanup',{http:1});
        assert.equal((await request(actor.ctx,'logout',{})).status,200);
        remaining.delete(actor);
      });
    },
    async close(){await miniflare.dispose();closed=true;},
  });
  assert.equal(remaining.size,0);
  assert.equal(receipt.checks.length,19);
  const evidence=meter.evidence();
  assert.ok(evidence.counts.http>evidence.counts.ownerMutation+evidence.counts.publicRead);
  assert.equal(evidence.counts.lookup,4);
  assert.ok(evidence.counts.ownerMutation>0);
  assert.ok(evidence.counts.nativeMutation>0);
  t.diagnostic(JSON.stringify({kind:'offline-replay',productionWrites:0,checks:receipt.checks,...evidence}));
});

test('budget preflight checks every nested counter and keeps recovery headroom independent of the business clock',()=>{
  const plan=preflightPublicationBudget();
  for(const [key,count] of Object.entries(plan))assert.ok(count+(reserves[key]??0)<=limits[key],key);
  let time=0;
  const meter=publicationBudget({clock:()=>time,windowMs:10});
  meter.charge('business',{http:limits.http-reserves.http,lookup:limits.lookup-reserves.lookup});
  assert.throws(()=>meter.charge('business',{lookup:1}),/S411_REQUEST_LOOKUP/);
  assert.throws(()=>meter.charge('business',{http:1}),/S411_REQUEST_HTTP/);
  assert.throws(()=>meter.charge('business',{ownerMutation:limits.ownerMutation+1}),/S411_REQUEST_OWNERMUTATION/);
  time=10;
  assert.throws(()=>meter.charge('security',{publicRead:1}),/BUSINESS_WINDOW_EXPIRED/);
  meter.charge('reconcile',{http:1,lookup:1});
  meter.charge('cleanup',{sql:1});
  assert.equal(meter.evidence().counts.lookup,limits.lookup-reserves.lookup+1);
});

test('public Worker binding rejects unknown, malformed, conditional and noncanonical access without forwarding private headers',async t=>{
  const fixture=await publicationFixture();
  t.after(()=>fixture.miniflare.dispose());
  const fetch=(url,options)=>fixture.miniflare.dispatchFetch(url,options);
  const origin='https://alice.sites.example.test';
  for(const [url,init] of [[origin+'/?private=1',{}],[origin+'/dashboard',{}],[origin+'/',{method:'POST'}],['http://alice.sites.example.test/',{}]]){
    assert.equal((await fetch(url,init)).status,404);
  }
  assert.equal(fixture.publicHits.length,0);
  assert.equal((await fetch('https://unknown.sites.example.test/')).status,404);
  const optional=await fetch(origin+'/',{headers:{Cookie:'owner=private',Authorization:'Bearer synthetic',
    'If-None-Match':'"old"', 'If-Modified-Since':'Sat, 28 Nov 2026 10:00:00 GMT'}});
  assert.equal(optional.status,404);
  assert.equal(optional.headers.get('cache-control'),'no-store');
  fixture.controls.publicMalformed=true;
  assert.equal((await fetch(origin+'/')).status,503);
  assert.equal((await fetch('https://outside.example.invalid/')).status,421);
});
