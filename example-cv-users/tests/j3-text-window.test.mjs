import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadSql,nativeBinaries,safeEnv} from '../scripts/j1-a/inputs.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';
import {issuer,project} from '../scripts/j1-a/sql.mjs';
import {observeJ3Receipts,verifyJ3Receipts} from '../scripts/j3/observe-receipts.mjs';
import {clearTextSessions,closeJ3BrowserRegistrar,closeTextWindow,exposeJ3BrowserRegistrar,exposeTextTransport,observeClosedText,openTextWindow,retireJ3BrowserSession,revokeJ3Subjects,textRpcSignatures} from '../scripts/j3/text-window.mjs';

const run='j3-'+randomBytes(8).toString('hex');
const owner=()=>Object.fromEntries(['uid','sid','site','grant','proof'].map(name=>[name,randomUUID()]));
const generation='native-'+run;
const fixtureTarget={run,identity:'a'.repeat(64)};
const witness={owners:[owner(),owner()],generation,deadlineEpochSeconds:Math.floor(Date.now()/1000)+120};

test('J3 text authority is restricted to a bound target and distinct Owners',()=>{
  assert.throws(()=>exposeTextTransport({...fixtureTarget,run:'j4-'+'0'.repeat(16)}),/J3_WINDOW_RUN/);
  assert.throws(()=>closeTextWindow({...fixtureTarget,identity:'foreign'}),/J3_WINDOW_CLUSTER/);
  assert.throws(()=>openTextWindow(fixtureTarget,{...witness,owners:[witness.owners[0],witness.owners[0]]}),/J3_WINDOW_DISTINCT_UID/);
  assert.throws(()=>openTextWindow(fixtureTarget,{...witness,generation:'native-other'}),/J3_WINDOW_GENERATION/);
  assert.throws(()=>openTextWindow(fixtureTarget,{...witness,deadlineEpochSeconds:Infinity}),/J3_WINDOW_TIME/);
  for(const sql of [exposeTextTransport(fixtureTarget),closeTextWindow(fixtureTarget),clearTextSessions(fixtureTarget),
    observeClosedText(fixtureTarget),openTextWindow(fixtureTarget,witness)]){
    assert.ok(sql.indexOf('J3_WINDOW_TARGET_DRIFT')<sql.lastIndexOf('END $target$'));
    assert.match(sql,/system_identifier.*\|\|/);
    assert.match(sql,/inet_server_addr\(\) IS NOT NULL/);
    assert.match(sql,/data_directory/);
  }
  assert.doesNotMatch(exposeTextTransport(fixtureTarget),/GRANT EXECUTE.*(?:publish|outbox|create_site)/);
  assert.match(observeClosedText(fixtureTarget),/^BEGIN READ ONLY;/);
});

const nativeConfig=process.env.J3_TEST_PG_TOOLS;

test('J4 closed transport binds different source and restore markers', {skip:!nativeConfig},async()=>{
  const {closedTransport}=await import('../scripts/j3-j4/closed-transport.mjs');
  const {text}=JSON.parse(readFileSync(nativeConfig));
  const {entries}=loadSql(text);
  const j4='j4-'+randomBytes(8).toString('hex');
  const root='/private/tmp/ecv-'+j4;
  const source=closedTransport(entries,j4,root+'/pgsock');
  const restore=closedTransport(entries,j4,root+'-restore/pgsock','restore');
  assert.equal(source.marker,j4);
  assert.equal(restore.marker,j4+'-restore');
  assert.match(restore.sql,/restore\/pgsock/);
  assert.equal(source.basis,restore.basis);
  assert.notEqual(source.sha256,restore.sha256);
  assert.throws(()=>closedTransport(entries,j4,root+'/pgsock','restore'),/JOINT_BRIDGE_SOCKET/);
  assert.throws(()=>closedTransport(entries,run,'/private/tmp/ecv-'+run+'-restore/pgsock','restore'),/JOINT_BRIDGE_TARGET/);
});
// A catalog-only unit test: no production SQL, app fixtures, Worker, HTTP, GoTrue, or PostgREST.
test('J3 authority SQL compiles and fails closed on a disposable PostgreSQL catalog',
  {skip:process.platform!=='darwin'||!nativeConfig,timeout:60_000},()=>{
    const tools=nativeBinaries(JSON.parse(readFileSync(nativeConfig)).tools);
    const owned=dbTarget(run,tools,{sql(){}});
    const {root,data,socket:sock}=owned;
    const call=(key,args,input)=>execFileSync(tools[key].path,args,{
      cwd:root,env:safeEnv,input,encoding:'utf8',timeout:12_000,stdio:['pipe','pipe','pipe'],
    });
    const sql=input=>call('psql',['-XqAtw','-v','ON_ERROR_STOP=1','-h',sock,'-p','55473','-d','postgres','-U','supabase_admin'],input);
    const denied=(action,label)=>assert.throws(action,error=>String(error.stderr).includes(label),label);
    try{
      const identity=owned.start();
      const target={run,identity};
      denied(()=>sql(exposeTextTransport(fixtureTarget)),'J3_WINDOW_TARGET_DRIFT');
      const roles=['anon','authenticated','authenticator','service_role','postgres','supabase_auth_admin',
        'ecv_s3_internal_api_login','ecv_s3_registration_login'];
      sql(`
        ${roles.map(role=>'CREATE ROLE '+role+' NOLOGIN;').join('\n')}
        CREATE SCHEMA site_api;
        CREATE SCHEMA site_private;
        CREATE SCHEMA site_data;
        CREATE SCHEMA auth;
        CREATE TABLE site_private.business_runtime(singleton boolean, enabled boolean, proof_verifier_ready boolean,
          project_ref text, auth_issuer text, CHECK (NOT proof_verifier_ready));
        INSERT INTO site_private.business_runtime VALUES(true,false,false,'${project}','${issuer}');
        CREATE TABLE site_private.resume_text_runtime(singleton boolean, enabled boolean CHECK (NOT enabled));
        INSERT INTO site_private.resume_text_runtime VALUES(true,false);
        CREATE TABLE site_private.text_publication_runtime(singleton boolean,write_enabled boolean,public_read_enabled boolean,outbox_enabled boolean);
        INSERT INTO site_private.text_publication_runtime VALUES(true,false,false,false);
        CREATE TABLE auth.users(id uuid,user_confirmed boolean DEFAULT true,email_confirmed_at timestamptz DEFAULT now(),
          is_anonymous boolean DEFAULT false,banned_until timestamptz);
        CREATE TABLE auth.sessions(id uuid,user_id uuid,not_after timestamptz DEFAULT now()+interval '10 minutes');
        CREATE TABLE auth.refresh_tokens(session_id uuid,revoked boolean DEFAULT false);
        CREATE TABLE site_data.sites(id uuid,owner_auth_user_id uuid,status text DEFAULT 'active',deleted_at timestamptz);
        CREATE TABLE site_data.site_members(site_id uuid,auth_user_id uuid,role text DEFAULT 'owner',state text DEFAULT 'active');
        CREATE TABLE site_private.business_session_grants(id uuid,auth_user_id uuid,auth_session_id uuid,
          security_epoch bigint DEFAULT 0,purpose text DEFAULT 'business',revoked_at timestamptz,last_renewed_at timestamptz DEFAULT now(),
          expires_at timestamptz DEFAULT now()+interval '10 minutes',absolute_expires_at timestamptz DEFAULT now()+interval '10 minutes',
          issuer_version text DEFAULT 'r3-ticket-v1:${generation}',reason text);
        CREATE TABLE site_private.user_security_state(auth_user_id uuid,security_epoch bigint DEFAULT 0,
          business_enabled boolean DEFAULT true,security_hold boolean DEFAULT false,hold_reason text DEFAULT 'none');
        CREATE TABLE site_private.grant_proofs(proof_id uuid,auth_user_id uuid,auth_session_id uuid,security_epoch bigint DEFAULT 0,
          key_id text DEFAULT '${generation}',action text DEFAULT 'issue',consumed_at timestamptz DEFAULT now(),
          project_ref text DEFAULT '${project}',grant_result jsonb);
        CREATE TABLE site_private.proof_generations(key_id text,revoked_at timestamptz,not_before timestamptz DEFAULT now(),
          verify_until timestamptz DEFAULT now()+interval '10 minutes',sign_until timestamptz DEFAULT now()+interval '8 minutes');
        ${[...textRpcSignatures,'site_api.publish_site(uuid,jsonb,text)','public.read_public_text(text,text)']
          .map(f=>`CREATE FUNCTION ${f} RETURNS boolean LANGUAGE sql AS 'SELECT false'; REVOKE EXECUTE ON FUNCTION ${f} FROM PUBLIC;`).join('\n')}
      `);
      sql(exposeTextTransport(target));
      denied(()=>sql(openTextWindow(target,witness)),'J3_WINDOW_QUALIFICATION');
      sql(`INSERT INTO site_private.proof_generations(key_id) VALUES('${generation}');`);
      for(const {uid,sid,site,grant,proof} of witness.owners)sql(`
        INSERT INTO auth.users(id) VALUES('${uid}');
        INSERT INTO auth.sessions(id,user_id) VALUES('${sid}','${uid}');
        INSERT INTO auth.refresh_tokens VALUES('${sid}');
        INSERT INTO site_data.sites(id,owner_auth_user_id) VALUES('${site}','${uid}');
        INSERT INTO site_data.site_members(site_id,auth_user_id) VALUES('${site}','${uid}');
        INSERT INTO site_private.business_session_grants(id,auth_user_id,auth_session_id) VALUES('${grant}','${uid}','${sid}');
        INSERT INTO site_private.user_security_state(auth_user_id) VALUES('${uid}');
        INSERT INTO site_private.grant_proofs(proof_id,auth_user_id,auth_session_id,grant_result)
          VALUES('${proof}','${uid}','${sid}',jsonb_build_object('grant_id','${grant}'));
      `);
      sql('GRANT EXECUTE ON FUNCTION site_api.publish_site(uuid,jsonb,text) TO authenticated;');
      denied(()=>sql(openTextWindow(target,witness)),'J3_WINDOW_CLOSED_SCOPE');
      sql('REVOKE EXECUTE ON FUNCTION site_api.publish_site(uuid,jsonb,text) FROM authenticated;');
      const scope={...witness,deadlineEpochSeconds:Math.floor(Date.now()/1000)+120};
      sql(openTextWindow(target,scope));
      assert.equal(sql('SELECT enabled FROM site_private.resume_text_runtime;').trim(),'t');
      const receiptRequest=randomUUID();
      const {uid,sid,site:siteId}=witness.owners[0];
      const digest='9'.repeat(64),historyOperation=randomUUID(),introductionRequest=randomUUID();
      const expected=[
        {uid,sid,siteId,digest,requestId:receiptRequest,section:'profile',expectedRevision:0},
        {uid,sid,siteId,digest,requestId:introductionRequest,section:'introduction',expectedRevision:0},
      ];
      sql(`
        CREATE TABLE site_private.operation_requests(id uuid,site_id uuid,request_id uuid,actor_auth_user_id uuid,
          actor_session_id uuid,payload_digest text,operation text,state text);
        CREATE TABLE site_data.draft_revisions(site_id uuid,operation_id uuid,section_key text,site_revision bigint,actor_auth_user_id uuid);
        CREATE TABLE site_private.text_publication_audit(site_id uuid,operation_id uuid,actor_auth_user_id uuid,
          actor_session_id uuid,draft_revision bigint,action text);
        CREATE TABLE site_private.resume_text_receipts(site_id uuid,section text,request_id uuid,actor_uid uuid,
          actor_sid uuid,basis_revision bigint,digest text,revision bigint);
        CREATE TABLE site_private.resume_text_revisions(site_id uuid,section text,request_id uuid,actor_uid uuid,
          revision bigint,occurred_at timestamptz);
        CREATE TABLE site_private.publication_outbox(id uuid);
        CREATE TABLE site_data.site_publications(state text,snapshot_id uuid,publication_revision bigint);
        INSERT INTO site_private.resume_text_receipts VALUES('${siteId}','profile','${receiptRequest}','${uid}','${sid}',0,'${digest}',1);
        INSERT INTO site_private.resume_text_revisions VALUES('${siteId}','profile','${receiptRequest}','${uid}',1,now());
        INSERT INTO site_private.operation_requests VALUES('${historyOperation}','${siteId}','${introductionRequest}',
          '${uid}','${sid}','${digest}','save_text_draft','succeeded');
        INSERT INTO site_data.draft_revisions VALUES('${siteId}','${historyOperation}','introduction',1,'${uid}');
        INSERT INTO site_private.text_publication_audit VALUES('${siteId}','${historyOperation}','${uid}','${sid}',1,'save_text_draft');
      `);
      const observation=keys=>JSON.parse(sql(observeJ3Receipts(target,keys)));
      assert.equal(verifyJ3Receipts(expected,observation(expected)),true);
      const wrongSession=[expected[0],{...expected[1],sid:witness.owners[1].sid}];
      assert.equal(verifyJ3Receipts(wrongSession,observation(wrongSession)),false);
      sql(revokeJ3Subjects(target,{revoked:witness.owners[0],expired:witness.owners[1]}));
      const revoked=sql('SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NOT NULL;').trim();
      const expired=sql('SELECT count(*) FROM auth.sessions WHERE not_after<clock_timestamp();').trim();
      assert.deepEqual([revoked,expired],['1','1']);
      const previous=witness.owners[0];
      const replacement={...previous,sid:randomUUID(),generation,deadlineEpochSeconds:scope.deadlineEpochSeconds};
      denied(()=>sql(retireJ3BrowserSession(target,previous)),'J3_BROWSER_OLD_SESSION_LIVE');
      sql(`DELETE FROM auth.sessions WHERE id='${previous.sid}';`);
      denied(()=>sql(retireJ3BrowserSession(target,previous)),'J3_BROWSER_OLD_SESSION_LIVE');
      sql(`UPDATE auth.refresh_tokens SET revoked=true WHERE session_id='${previous.sid}';`);
      sql(retireJ3BrowserSession(target,previous));
      denied(()=>sql(exposeJ3BrowserRegistrar(target,replacement)),'J3_BROWSER_NEW_SESSION_SCOPE');
      sql(`INSERT INTO auth.sessions(id,user_id) VALUES('${replacement.sid}','${replacement.uid}');`);
      denied(()=>sql(exposeJ3BrowserRegistrar(target,{...replacement,site:witness.owners[1].site})),'J3_BROWSER_NEW_SESSION_SCOPE');
      sql(exposeJ3BrowserRegistrar(target,replacement));
      assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname='ecv_s3_registration_login';`).trim(),'t');
      denied(()=>sql(exposeJ3BrowserRegistrar(target,replacement)),'J3_BROWSER_NEW_SESSION_SCOPE');
      sql(closeJ3BrowserRegistrar(target));
      assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname='ecv_s3_registration_login';`).trim(),'f');
      sql(closeTextWindow(target));
      sql(closeTextWindow(target));
      sql(clearTextSessions(target));
      assert.deepEqual(JSON.parse(sql(observeClosedText(target))),{
        businessAndTextClosed:true,validatedLatches:2,activeGrants:0,activeGenerations:0,sessions:0,refreshTokens:0,
        otherConnections:0,openLoginRoles:0,textPublicCallable:false,rpcExecuteGrants:0,
      });
    }finally{
      owned.stop();
      assert.ok(!existsSync(join(data,'postmaster.pid'))&&!existsSync(join(sock,'.s.PGSQL.55473')));
      owned.remove();
    }
  });
