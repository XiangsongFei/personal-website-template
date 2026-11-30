import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {replayPublication} from '../scripts/s411/acceptance-replay.mjs';
import {limits,reserves,publicationBudget,preflightPublicationBudget} from '../scripts/s411/budget.mjs';
import {openPublicationIngress,publicationHosts} from '../scripts/s411/public-ingress.mjs';
import {openPublicationReceiver} from '../scripts/s411/outbox-receiver.mjs';
import {callPublicationOutbox,outboxRole,runPublicationOutbox} from '../scripts/s411/outbox-flow.mjs';
import {bindPublicationRpc} from '../scripts/s411/native-rpc.mjs';
import {installBoundPublicationSql,bindPublicationOwners} from '../scripts/s411/native-scope.mjs';
import {publicationSources,publicationTargets} from '../scripts/s411/preflight.mjs';
import {preparePublication} from '../lib/publication/transaction.ts';
import {publicationFixture} from './fixtures/publication-rpc.mjs';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {request} from './helpers.mjs';

const scopeHeader='X-Workspace-Draft-Scope';
const hostnameFor=actor=>actor.name+'.sites.example.test';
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
  const root=await mkdtemp(join(tmpdir(),'ecv-s411-offline-'));
  t.after(()=>rm(root,{recursive:true}));
  const publicRequests=[];
  const ingress=await openPublicationIngress({root,dispatch:(...args)=>miniflare.dispatchFetch(...args),
    take:()=>meter.charge(current,{http:1,publicRead:1}),
    record:entry=>publicRequests.push(entry)});
  let ingressClosed=false;
  t.after(async()=>{if(!ingressClosed)await ingress.close();});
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
      return inPhase('publicHistory',()=>ingress.read(hostnameFor(actor),{headers}));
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
    async close(){
      await inPhase('cleanup',async()=>{
        const wrongHost=await ingress.read(publicationHosts[0],{headers:{Host:publicationHosts[1]}});
        assert.equal(wrongHost.status,421);
        assert.deepEqual(publicRequests.at(-1),{status:421,forwarded:false});
      });
      await ingress.close();
      ingressClosed=true;
      await miniflare.dispose();
      closed=true;
    },
  });
  assert.equal(remaining.size,0);
  assert.equal(receipt.checks.length,19);
  const evidence=meter.evidence();
  assert.ok(evidence.counts.http>evidence.counts.ownerMutation+evidence.counts.publicRead);
  assert.equal(evidence.counts.lookup,4);
  assert.equal(evidence.counts.publicRead,publicRequests.length);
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

test('native budgets count combined qualifications and individual Outbox actions before dispatch',()=>{
  const meter=publicationBudget();
  meter.charge('startup',{publicationGrant:4,historyGrant:4});
  assert.throws(()=>meter.charge('security',{publicationGrant:1}),/S411_REQUEST_QUALIFICATION/);
  assert.throws(()=>meter.charge('outbox',{outboxClaim:limits.outboxClaim+1}),/S411_REQUEST_OUTBOXCLAIM/);
  assert.throws(()=>meter.charge('outbox',{outbox:1}),/USE_SPECIFIC/);
  meter.charge('outbox',{outboxClaim:2,outboxStart:1,outboxUnknown:1,loopback:1});
  const {counts}=meter.evidence();
  assert.equal(counts.outbox,4);
  assert.equal(counts.loopback,1);
  assert.equal(counts.qualification,8);
});

test('closed installation dispatches only ordered and hash-bound publication candidates',()=>{
  const sql=publicationSources.map(file=>{
    const path='supabase/candidates/'+file;
    return {path,database:publicationTargets.publication,role:'supabase_admin',
      sha256:createHash('sha256').update(readFileSync(path)).digest('hex')};
  });
  let installed=0;
  installBoundPublicationSql({sql},(content,role)=>{
    assert.equal(role,'supabase_admin');
    assert.equal(content,readFileSync(sql[installed++].path,'utf8'));
  });
  assert.equal(installed,4);
  assert.throws(()=>installBoundPublicationSql({sql:[...sql].reverse()},()=>assert.fail('misordered install')));
  assert.throws(()=>installBoundPublicationSql({sql:[{...sql[0],sha256:'bad'},...sql.slice(1)]},
    ()=>assert.fail('unbound install')));

  const actor=()=>Object.fromEntries(['site','uid','sid','grant'].map(key=>[key,crypto.randomUUID()]));
  const actors=[actor(),actor()];
  const meter=publicationBudget();
  bindPublicationOwners({actors,charge:allocation=>meter.charge('startup',allocation),sql:statement=>{
    assert.ok(statement.includes("('"+actors[0].site+"'::uuid,'alice.sites.example.test')"));
    assert.ok(statement.includes("('"+actors[1].site+"'::uuid,'bob.sites.example.test')"));
    assert.equal(statement.includes('outbox_enabled=true'),false);
  }});
  assert.equal(meter.evidence().counts.qualification,4);
});

test('local mTLS Outbox receiver durably records acknowledgement and reply loss without redelivery',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'ecv-s411-outbox-'));
  const meter=publicationBudget();
  let receiver;
  try{
    receiver=await openPublicationReceiver({root,journal:root,take:()=>meter.charge('outbox',{http:1,loopback:1})});
    const event={event_id:crypto.randomUUID(),site_id:crypto.randomUUID(),publication_revision:1,event_type:'published'};
    const removed={...event,event_id:crypto.randomUUID(),publication_revision:2,event_type:'unpublished'};
    receiver.admit(event);
    receiver.admit(removed,{loseReply:true});
    const reply=await receiver.send(event.event_id);
    assert.equal(reply.accepted,true);
    await assert.rejects(receiver.send(removed.event_id));
    assert.throws(()=>receiver.send(removed.event_id),/NOT_UNIQUELY_ADMITTED/);
    const verified=JSON.parse(await readFile(join(root,'outbox-'+event.event_id+'.json')));
    const lost=JSON.parse(await readFile(join(root,'outbox-'+removed.event_id+'.json')));
    for(const [receipt,input] of [[verified,event],[lost,removed]]){
      assert.equal(receipt.mutualTLS,true);
      assert.deepEqual(Object.fromEntries(Object.keys(input).map(key=>[key,receipt[key]])),input);
    }
    assert.equal(verified.bodySHA256,reply.bodySHA256);
    assert.equal(verified.replyInterrupted,false);
    assert.equal(lost.replyInterrupted,true);
    assert.equal(meter.evidence().counts.loopback,2);
  }finally{
    try{await receiver?.close();}
    finally{await rm(root,{recursive:true});}
  }
});

test('Outbox flow rehearses native DTOs, budgets, stale events, lease expiry and receipt loss',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'ecv-s411-outbox-flow-'));
  const meter=publicationBudget(),record=[];
  const a=crypto.randomUUID(),b=crypto.randomUUID();
  const event=(site_id,publication_revision,event_type)=>({id:crypto.randomUUID(),site_id,publication_revision,
    event_type,state:'pending',lease_generation:0,attempt_count:0,operation_id:crypto.randomUUID()});
  const events={old:event(a,1,'published'),retry:event(a,2,'unpublished'),
    current:event(a,3,'published'),discardedReply:event(b,2,'unpublished')};
  const known=Object.values(events),rows=structuredClone(known);
  const code=sqlstate=>Object.assign(Error('native-shaped denial'),{stderr:'ERROR:  '+sqlstate+': simulated'});
  const call=callPublicationOutbox((sql,role)=>{
    assert.equal(role,outboxRole);
    const name=/SELECT site_private\.([a-z_]+)\(/.exec(sql)?.[1];
    const [target,,token]=[...sql.matchAll(/'([a-f0-9-]{36})'::uuid/g)].map(match=>match[1]);
    if(name==='read_text_outbox_publication'){
      const current=known.filter(row=>row.site_id===target).at(-1);
      return JSON.stringify({publication_revision:current.publication_revision,state:current.event_type});
    }
    const row=rows.find(candidate=>candidate.id===target);
    assert.ok(row);
    let result=row;
    switch(name){
      case 'claim_text_outbox': {
        const leaseMs=Number(/,([0-9]+)::integer\)/.exec(sql)[1]);
        if(row.state==='leased'&&row.lease_until<=Date.now())row.state='failed';
        const allowed=row.state==='pending'||(row.state==='failed'&&sql.includes('true::boolean'));
        if(allowed)Object.assign(row,{state:'leased',lease_token:token,lease_until:Date.now()+leaseMs,
          lease_generation:row.lease_generation+1,attempt_count:row.attempt_count+1,dispatch_started_at:null});
        result={claimed:allowed,record:row};
        break;
      }
      case 'start_text_outbox':
        if(token!==row.lease_token||row.lease_until<=Date.now())throw code('PT409');
        if(row.dispatch_started_at!==null)throw code('PT503');
        row.dispatch_started_at=Date.now();
        break;
      case 'finish_text_outbox': row.state=sql.includes("'superseded'")?'superseded':'delivered';break;
      case 'fail_text_outbox': row.state='failed';break;
      case 'unknown_text_outbox': row.state='unknown';break;
      default: assert.fail(name);
    }
    return JSON.stringify(result);
  },(allocation)=>meter.charge('outbox',allocation),entry=>record.push(entry));
  let receiver;
  try{
    receiver=await openPublicationReceiver({root,journal:root,take:()=>meter.charge('outbox',{http:1,loopback:1})});
    await runPublicationOutbox({call,receiver,events,
      observe:ids=>rows.filter(row=>ids.includes(row.id)),
      received:id=>JSON.parse(readFileSync(join(root,'outbox-'+id+'.json')))});
    const {counts}=meter.evidence();
    assert.equal(counts.outboxClaim,8);
    assert.equal(counts.outbox,counts.sql);
    assert.equal(counts.loopback,2);
    assert.deepEqual(record.filter(row=>row.code).map(row=>row.code),['PT409','PT409','PT503']);
  }finally{
    try{await receiver?.close();}
    finally{await rm(root,{recursive:true});}
  }
});

test('publication RPC binding freezes further writes until the same session and key have an independently observed receipt',async()=>{
  const site=crypto.randomUUID(),actor={uid:crypto.randomUUID(),sid:crypto.randomUUID()};
  const operation={action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:2};
  const attempt=await preparePublication({siteId:site,...actor},operation);
  const receipt={site_id:site,requestId:operation.requestId,digest:attempt.digest,
    pointer:{revision:3,snapshotId:null},changed:true};
  const records=[],native=[];
  let independentlyObserved=false;
  const binding=bindPublicationRpc({
    actorForToken:token=>token==='old'?actor:token==='new'?{...actor,sid:site}:null,
    privateRpc(args,token){
      native.push([args.view_key,token]);
      return {status:200,value:{state:'confirmed',receipt}};
    },
    anonymousRpc(args){
      assert.deepEqual(args,{hostname:'alice.sites.example.test'});
      return {status:404,value:{code:'PT404'}};
    },
    independentReceipt(evidence,row){
      assert.equal(evidence.digest,attempt.digest);
      assert.deepEqual(row,receipt);
      return independentlyObserved;
    },
    record:entry=>records.push(entry),
  });
  const call=(view,token='old',command=operation)=>binding.owner(new Request(
    'https://users.publication.example.invalid/rpc/s411_owner_publication',
    {method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({target:site,view_key:view,command})},
  ));
  binding.loseNextReply(site);
  assert.equal((await call('submit')).status,503);
  assert.equal(binding.pending().length,1);
  assert.equal((await call('submit')).status,503);
  assert.equal((await call('receipt','new')).status,403);
  assert.equal((await call('receipt','old',{...operation,requestId:site})).status,403);
  assert.deepEqual(native,[['submit','old']]);
  assert.equal((await call('receipt')).status,503);
  assert.equal(binding.pending().length,1);
  independentlyObserved=true;
  assert.equal((await call('receipt')).status,200);
  assert.equal(binding.pending().length,0);
  assert.ok(records.some(record=>record.state==='reconciled'));
  assert.equal(binding.submission(attempt.digest).receipt.requestId,operation.requestId);
  const publicRequest=headers=>new Request('https://users.public-projection.example.invalid/rpc/s411_public_snapshot',{
    method:'POST',headers,body:JSON.stringify({hostname:'alice.sites.example.test'}),
  });
  await assert.rejects(binding.publicSnapshot(publicRequest({Cookie:'private=fixture'})));
  assert.equal((await binding.publicSnapshot(publicRequest({}))).status,404);
});

test('a failed concurrency observer drains started submits before reading their original keys',async()=>{
  const site=crypto.randomUUID(),actor={uid:crypto.randomUUID(),sid:crypto.randomUUID()};
  const original={action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:2};
  const attempt=await preparePublication({siteId:site,...actor},original);
  const receipt={site_id:site,requestId:original.requestId,digest:attempt.digest,
    pointer:{revision:3,snapshotId:null},changed:true};
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const binding=bindPublicationRpc({
    actorForToken:()=>actor,
    async privateRpc({view_key:view}){
      if(view==='submit'){
        started.resolve();
        await release.promise;
      }
      return {status:200,value:{state:'confirmed',receipt}};
    },
    anonymousRpc(){assert.fail('unexpected anonymous RPC');},
    record(){},
    independentReceipt({digest},observed){
      assert.equal(digest,attempt.digest);
      assert.deepEqual(observed,receipt);
      return true;
    },
  });
  const send=(view,command=original)=>binding.owner(new Request(
    'https://users.publication.example.invalid/rpc/s411_owner_publication',{
      method:'POST',headers:{Authorization:'Bearer fixture'},
      body:JSON.stringify({target:site,view_key:view,command}),
    },
  ));
  binding.loseNextReply(site);
  const dispatched=send('submit');
  await started.promise;
  const drained=binding.freezeAndDrain();
  assert.deepEqual(binding.pending(),[]);
  assert.equal((await send('submit',{...original,requestId:crypto.randomUUID()})).status,503);
  release.resolve();
  assert.equal(await drained,true);
  assert.equal((await dispatched).status,503);
  const [pending]=binding.pending();
  assert.equal(pending.requestId,original.requestId);
  assert.deepEqual(binding.original(pending.digest),{command:original,scope:attempt.scope});
  assert.equal((await send('receipt')).status,200);
  assert.deepEqual(binding.pending(),[]);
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
