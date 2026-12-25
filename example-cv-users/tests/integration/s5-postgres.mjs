// Explicit opt-in integration suite. Neither the database nor its API listens on TCP.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {TEST_ORIGIN,TEST_PASSWORD} from '../auth-fixture.mjs';
import {request} from '../helpers.mjs';
import {persistentApp} from '../fixtures/s5-pg/app.mjs';
import {openPublication} from '../fixtures/s5-pg/install.mjs';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {postgresRepository} from '../../scripts/s5/postgres-repository.mjs';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {resumeTextPath,textSections} from '../../lib/editor/resume-text.ts';
import {introductionPath,prepareIntroduction,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {j6OwnerPath as owner} from '../../lib/publication/j6-release-contract.ts';
import {textReviewPath as review,rehearsalOrigin} from '../../lib/publication/text-review.ts';

async function login(app,id){
  const ctx={mf:app,jar:new Map()};
  const reply=await request(ctx,'login',{email:'user-'+id+'@example.invalid',password:TEST_PASSWORD});
  assert.equal(reply.status,200);
  const cookie=[...ctx.jar].map(row=>row.join('=')).join('; ');
  const head=await app.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{cookie}});
  const scope=head.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[0-9a-f]{64}$/);
  async function call(path,body,code=200,extra={}){
    const response=await app.dispatchFetch(TEST_ORIGIN+path,{method:body?'POST':'GET',
      headers:{cookie,[workspaceScopeHeader]:scope,Origin:TEST_ORIGIN,'Content-Type':'application/json',...extra},
      body:body?JSON.stringify(body):undefined});
    assert.match(response.headers.get('cache-control'),/no-store/);
    const value=await response.json();
    if(code===null)return {code:response.status,value};
    assert.equal(response.status,code,path+' expected '+code+' got '+response.status+' '+(value?.code??''));
    return value;
  }
  const {siteId}=await call(resumeTextPath+'/profile');
  const save=(section,content,expectedRevision=0,code)=>call(resumeTextPath+'/save',
    {section,siteId,content,expectedRevision,requestId:randomUUID()},code);
  const profile=(name,revision,code)=>{
    const data=sampleText('profile');
    data.translations.en.name=name;
    return save('profile',data,revision,code);
  };
  const prepare=(slug,revision=0,options={},code)=>call(review,{siteId,slug,revision,contact:false,links:false,email:false,...options},code);
  const command=(revision,source)=>({siteId,action:source?'publish':'withdraw',requestId:randomUUID(),
    publicationRevision:revision,sourceVersionId:source?.versionId??null});
  return {siteId,scope,call,save,profile,prepare,command,logout:()=>request(ctx,'logout',{})};
}

async function visit(app,slug,code=200){
  const result=await app.dispatchFetch(rehearsalOrigin(slug),{headers:{Accept:'application/json'}});
  assert.equal(result.status,code);
  for(const key of ['cache-control','cloudflare-cdn-cache-control','cdn-cache-control'])assert.equal(result.headers.get(key),'no-store');
  if(code===200)return result.json();
  assert.equal(await result.text(),'');
}

test('PostgreSQL release transactions and isolated compiled Worker',{timeout:150000},async t=>{
  const app=await persistentApp(t,{closed:true});
  const {db}=app;
  const a=await login(app,'a'),b=await login(app,'b');
  const details=()=>a.call(review);
  await t.test('closed until activated; anonymous and gateway roles have no direct draft or J6 write rights',async()=>{
    await a.call(review,null,503);
    await visit(app,'alice',404);
    for(const role of ['s5_visitor','s5_gateway']){
      assert.equal(await db.sql('SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user',role),'f');
      await assert.rejects(db.sql('SELECT count(*) FROM site_private.resume_text_revisions',role),{code:'42501'});
      await assert.rejects(db.sql("SELECT site_api.j6_owner_release(NULL,'status',NULL)",role),{code:'42501'});
    }
    await assert.rejects(db.sql("SELECT site_api.s5_text_release(NULL,'details',NULL)",'s5_visitor'),{code:'42501'});
    await assert.rejects(db.sql("SELECT site_api.s5_text_release(NULL,'details',NULL)",'s5_gateway'),{code:'42501'});
    await openPublication(db);
    assert.equal((await details()).revision,0);
    await a.prepare('alice',0,{},400);
  });
  await t.test('owner and session scope stay private even when the target is supplied explicitly',async()=>{
    assert.notEqual(a.siteId,b.siteId);
    await a.call(savedPreviewPath,null,401,{cookie:''});
    await a.call(savedPreviewPath,null,409,{[workspaceScopeHeader]:b.scope});
    await b.call(review,null,409,{[workspaceScopeHeader]:a.scope});
    await a.prepare('alice',0,{siteId:b.siteId},403);
    await b.call('/api/appearance',{siteId:a.siteId,appearance:defaultPreviewAppearance,requestId:randomUUID(),expectedRevision:0},403);
    await a.prepare('alice',0,{payload:'not from a saved version'},400);
    for(const slug of ['admin','www','Abc','abc-','-abc','aa','a'.repeat(49),'abc.123','xn--opaque','user@abc','中英混排'])
      await a.prepare(slug,0,{},400);
    const sid=await db.sql(`SELECT sid FROM site_private.local_sessions WHERE uid='${app.auth.ids.A}'`);
    const repository=postgresRepository(db);
    await assert.rejects(repository.ownerQuery({uid:app.auth.ids.A,sid},'j6_owner_release',
      {target:b.siteId,view_key:'details',command:null}),{code:'42501'});
    await assert.rejects(repository.ownerQuery({uid:app.auth.ids.B,sid},'get_my_site',{}),{code:'42501'});
  });
  await t.test('all ten real saved sections round-trip; original save receipts survive a new Worker',async()=>{
    const intro=await a.call(introductionPath);
    const attempt=prepareIntroduction(intro,{zh:'地图 <script> & 你好','en':'English + 中文'},randomUUID());
    await a.call(introductionPath,attempt.body);
    for(const section of textSections){
      const content=sampleText(section);
      const result=await a.save(section,content);
      assert.deepEqual(result.snapshot.content,content);
    }
    const profile=sampleText('profile');
    profile.translations.en.name='Alice Owner';
    const op={section:'profile',siteId:a.siteId,content:profile,expectedRevision:1,requestId:randomUUID()};
    const reply=await a.call(resumeTextPath+'/save',op);
    await app.restart(false);
    assert.deepEqual(await a.call(resumeTextPath+'/save',op),reply);
    assert.deepEqual(await a.call(resumeTextPath+'/operation',{siteId:a.siteId,section:'profile',
      expectedRevision:1,requestId:op.requestId,digest:reply.digest}),reply);
    const {snapshot}=await a.call(savedPreviewPath);
    assert.equal(snapshot.introduction.record.translations.zh,'地图 <script> & 你好');
    assert.equal(snapshot.sections.length,9);
    assert.equal((await b.call(savedPreviewPath)).snapshot.sections.every(row=>row.revision===0),true);
    await b.save('projects',snapshot.sections.find(row=>row.section==='projects').content,0,403);
    await b.profile('Bob Owner');
    await a.prepare('abc');
    await a.prepare('a'.repeat(48));
    await visit(app,'alice',404);
  });
  await t.test('review pin is invalid after draft or appearance changes, or under another session',async()=>{
    const prior=await a.prepare('alice');
    await a.profile('Alice New',2);
    await a.profile('Alice Stale',2,409);
    await a.call(owner,a.command(0,prior),409);
    const fresh=await a.prepare('alice');
    await b.call(owner,a.command(0,fresh),403);
    await b.call(owner,b.command(0,fresh),403);
    const second=await login(app,'a');
    await second.call(owner,a.command(0,fresh),403);
    await a.call('/api/appearance',{siteId:a.siteId,requestId:randomUUID(),expectedRevision:0,
      appearance:{...defaultPreviewAppearance,hidden:['projects','introduction']}});
    await a.call(owner,a.command(0,fresh),409);
    assert.equal((await details()).slug,null);
  });
  await t.test('competing first publications can reserve a slug only once; losing transaction is empty',async()=>{
    const accounts=[a,b];
    const attempts=await Promise.all(accounts.map(async user=>user.command(0,await user.prepare('shared'))));
    const results=await Promise.all(accounts.map((user,index)=>user.call(owner,attempts[index],null)));
    assert.deepEqual(results.map(r=>r.code).sort(),[200,409]);
    const winner=results.findIndex(r=>r.code===200),loser=1-winner;
    assert.equal((await accounts[loser].call(review)).revision,0);
    assert.equal(await db.sql('SELECT count(*) FROM site_data.site_domains'),'1');
    assert.equal(await db.sql('SELECT count(*) FROM site_data.published_snapshots'),'1');
    assert.equal((await visit(app,'shared')).sections.profile.translations.en.name,winner?'Bob Owner':'Alice New');
    const other=accounts[loser];
    await other.call(owner,other.command(0,await other.prepare('second')));
    assert.equal(await db.sql('SELECT count(*) FROM site_data.site_domains'),'2');
  });
  const slug=(await details()).slug;
  const bStatus=await b.call(review);
  await t.test('anonymous output excludes hidden material, metadata, contacts, private history and files',async()=>{
    const result=await visit(app,slug);
    assert.deepEqual(result.files,[]);
    assert.equal(result.sections.projects,undefined);
    assert.equal(result.sections.introduction,undefined);
    assert.doesNotMatch(JSON.stringify(result),/public-resume|private-|github.com|<script>|欢迎联系|projectHeading|kaggleLabel|siteId|actor_|requestId|versionId/);
    const raw=await postgresRepository(db).visitorQuery(slug+'.sites.example.test');
    for(const section of ['projects','contact','links'])assert.equal(raw.snapshot.material.sections[section],null);
    assert.deepEqual(raw.snapshot.material.introduction.entries,[]);
    assert.equal(raw.snapshot.basis.files,0);
    assert.equal((await details()).pendingChanges,false);
    assert.match(JSON.stringify((await a.call(savedPreviewPath)).snapshot),/public-resume/);
  });
  await t.test('competing updates have exactly one winner, concurrent original keys return identical receipts',async()=>{
    await a.profile('Next Version',3);
    const left=a.command(1,await a.prepare(slug,1,{links:true,email:true}));
    const right=a.command(1,await a.prepare(slug,1,{contact:true}));
    const answers=await Promise.all([left,right].map(cmd=>a.call(owner,cmd,null)));
    assert.deepEqual(answers.map(r=>r.code).sort(),[200,409]);
    const i=answers.findIndex(r=>r.code===200);
    const cmd=[left,right][i];
    await app.restart(true);
    assert.deepEqual(await a.call(owner+'/receipt',cmd),answers[i].value);
    assert.deepEqual(await a.call(owner,cmd),answers[i].value);
    const next=await visit(app,slug);
    assert.equal(JSON.stringify(next).includes('public-resume'),i===0);
    assert.equal(JSON.stringify(next).includes('欢迎联系'),i===1);
    await a.call(owner,{...cmd,publicationRevision:2},409);
    await a.profile('After Restart',4);
    const duplicate=a.command(2,await a.prepare(slug,2));
    const pair=await Promise.all([a.call(owner,duplicate),a.call(owner,duplicate)]);
    assert.deepEqual(pair[0],pair[1]);
    assert.equal((await details()).revision,3);
    assert.deepEqual(await b.call(review),bStatus);
  });
  await t.test('late transaction failure rolls back snapshot, audit, pointer, receipt and outbox together',async()=>{
    await a.profile('Failure Case',5);
    const cmd=a.command(3,await a.prepare(slug,3));
    const counts=()=>db.sql(`SELECT jsonb_build_array(
      (SELECT count(*) FROM site_data.published_snapshots),(SELECT count(*) FROM site_private.operation_requests),
      (SELECT count(*) FROM site_private.j6_release_material),(SELECT count(*) FROM site_private.text_publication_audit),
      (SELECT count(*) FROM site_private.publication_revisions),(SELECT count(*) FROM site_private.publication_outbox))`);
    const before=await counts(),old=await visit(app,slug);
    // A database fault in the last append of the real J6 transaction.
    await db.sql(`CREATE FUNCTION site_private.s5_test_fault() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE SQLSTATE 'PT503'; END $$;
      CREATE TRIGGER s5_test_fault BEFORE INSERT ON site_private.publication_outbox
        FOR EACH ROW EXECUTE FUNCTION site_private.s5_test_fault();`);
    try{await a.call(owner,cmd,503);}
    finally{await db.sql('DROP TRIGGER s5_test_fault ON site_private.publication_outbox; DROP FUNCTION site_private.s5_test_fault()');}
    assert.equal(await counts(),before);
    assert.deepEqual(await visit(app,slug),old);
    assert.equal((await a.call(owner+'/receipt',cmd)).state,'unknown');
    assert.equal((await a.call(owner,cmd)).receipt.pointer.revision,4);
  });
  await t.test('withdrawal persists across restart, blocks both languages and preserves ownership and drafts',async()=>{
    const withdraw=a.command(4);
    const receipt=await a.call(owner,withdraw);
    await app.restart(true);
    await visit(app,slug,404);
    const en=await app.dispatchFetch(rehearsalOrigin(slug)+'/en');
    assert.equal(en.status,404);
    assert.doesNotMatch(await en.text(),/Failure Case|Alice New/);
    assert.deepEqual(await a.call(owner+'/receipt',withdraw),receipt);
    assert.equal((await details()).slug,slug);
    assert.equal((await app.inspect('a')).profile.en,'Failure Case');
    await b.prepare(slug,1,{},409);
    await a.prepare('other-slug',5,{},409);
    await a.profile('Republished',6);
    const current=a.command(5,await a.prepare(slug,5));
    await a.call(owner,current);
    assert.equal((await visit(app,slug)).sections.profile.translations.en.name,'Republished');
    assert.deepEqual(await b.call(review),bStatus);
    assert.equal((await visit(app,bStatus.slug)).sections.profile.translations.en.name,'Bob Owner');
    assert.equal((await details()).revision,6);
  });
  await t.test('revoked and expired owner sessions cannot publish or read another private state',async()=>{
    const c=await login(app,'b');
    const proposal=await b.prepare(bStatus.slug,1,{links:true});
    await b.logout();
    await b.call(owner,b.command(1,proposal),401);
    await c.call(owner,c.command(1,proposal),403);
    const sid=await db.sql(`SELECT sid FROM site_private.local_sessions WHERE uid='${app.auth.ids.B}'`);
    app.auth.expireSession(sid);
    await c.call(review,null,401);
    assert.equal((await app.inspect('b')).revision,1);
  });
});

test('blank names, rollback at first publish and database session revocation',{timeout:45000},async t=>{
  const app=await persistentApp(t);
  const {db,auth}=app;
  const a=await login(app,'a'),b=await login(app,'b');
  const blank=sampleText('profile');
  blank.translations.zh.name='\u3000\u00a0';
  blank.translations.en.name='\u2003\uFEFF\t';
  await a.save('profile',blank);
  await a.prepare('reserved-on-commit',0,{},400);
  await a.profile('First',1);
  await b.profile('Second');
  const cmd=a.command(0,await a.prepare('reserved-on-commit'));
  await db.sql(`CREATE FUNCTION site_private.fail_first() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE SQLSTATE 'PT503'; END $$;
    CREATE TRIGGER fail_first BEFORE INSERT ON site_private.publication_outbox FOR EACH ROW EXECUTE FUNCTION site_private.fail_first();`);
  try{await a.call(owner,cmd,503);}
  finally{await db.sql('DROP TRIGGER fail_first ON site_private.publication_outbox; DROP FUNCTION site_private.fail_first()');}
  assert.equal(await db.sql(`SELECT (SELECT count(*) FROM site_data.site_domains)
    +(SELECT count(*) FROM site_private.operation_requests)+(SELECT count(*) FROM site_data.published_snapshots)
    +(SELECT count(*) FROM site_private.publication_revisions)+(SELECT count(*) FROM site_private.j6_release_material)`),'0');
  assert.equal((await a.call(owner+'/receipt',cmd)).state,'unknown');
  await b.call(owner,b.command(0,await b.prepare('reserved-on-commit')));
  await a.call(owner,cmd,409);
  const sid=await db.sql(`SELECT sid FROM site_private.local_sessions WHERE uid='${auth.ids.A}'`);
  const repository=postgresRepository(db);
  const direct=()=>repository.ownerQuery({uid:auth.ids.A,sid},'j6_owner_release',
    {target:a.siteId,view_key:'details',command:null});
  assert.equal((await direct()).status.revision,0);
  await a.logout();
  await assert.rejects(direct(),{code:'42501'});
  const second=await db.sql(`SELECT sid FROM site_private.local_sessions WHERE uid='${auth.ids.B}'`);
  await db.sql(`UPDATE site_private.local_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE sid='${second}'`);
  await assert.rejects(repository.ownerQuery({uid:auth.ids.B,sid:second},'get_my_site',{}),{code:'42501'});
  await b.call(review,null,403);
});

test('email and social opt-ins are independent, immutable and private by default',{timeout:45000},async t=>{
  const app=await persistentApp(t);
  const a=await login(app,'a');
  await a.profile('Privacy Check');
  await a.save('links',sampleText('links'));
  const slug='privacy-check';
  for(const [revision,flags] of [{email:true},{links:true},{email:true,links:true},{}].entries()){
    const proposal=await a.prepare(slug,revision,flags);
    const repeat=await a.prepare(slug,revision,flags);
    assert.equal(repeat.versionId,proposal.versionId);
    const before=await a.call(review);
    assert.equal(before.revision,revision);
    await a.call(owner,a.command(revision,proposal));
    const result=await visit(app,slug);
    const publicRaw=JSON.stringify(await postgresRepository(app.db).visitorQuery(slug+'.sites.example.test'));
    for(const body of [JSON.stringify(result),publicRaw]){
      assert.equal(body.includes('public-resume@example.invalid'),!!flags.email);
      assert.equal(body.includes('github.com/example-cv-fixture'),!!flags.links);
      assert.equal(body.includes('linkedin.com/in/synthetic-fixture'),!!flags.links);
    }
    const saved=await a.call(review);
    assert.equal(saved.email,!!flags.email);
    assert.equal(saved.links,!!flags.links);
    assert.equal(saved.pendingChanges,false);
  }
  assert.equal(await app.db.sql('SELECT count(*) FROM site_private.s5_text_reviews'),'4');
  assert.match(JSON.stringify(await a.call(savedPreviewPath)),/public-resume/);
  await a.call(review,{siteId:a.siteId,revision:4,slug,links:true,contact:false},400);
});

test('a session row stays locked until the authorized transaction ends',{timeout:30000},async t=>{
  const app=await persistentApp(t);
  await login(app,'a');
  const {db}=app,uid=app.auth.ids.A;
  const sid=await db.sql(`SELECT sid FROM site_private.local_sessions WHERE uid='${uid}'`);
  const held=db.sql(`BEGIN;
    SET LOCAL application_name='s5_session_probe';
    SET LOCAL request.jwt.claims='{"sub":"${uid}","session_id":"${sid}"}';
    SELECT site_api.s5_draft('get_my_site','{}');
    SELECT pg_sleep(2);
    COMMIT;`,'s5_gateway');
  try{
    let waiting=false;
    for(let i=0;i<12&&!waiting;i++){
      waiting=await db.sql("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='s5_session_probe' AND wait_event='PgSleep')")==='t';
    }
    assert.ok(waiting,'database did not reach the post-authorization checkpoint');
    await assert.rejects(db.sql(`SET lock_timeout='150ms'; DELETE FROM site_private.local_sessions WHERE sid='${sid}'`,
      's5_identity'),{code:'55P03'});
  }finally{await held;}
  await postgresRepository(db).revoke({id:uid,sid});
  await assert.rejects(postgresRepository(db).ownerQuery({uid,sid},'get_my_site',{}),{code:'42501'});
});
