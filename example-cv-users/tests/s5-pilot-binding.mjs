// Local-only isolated fixture. The application roles and the release gate
// are real; Auth accounts and sessions here are synthetic.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {TARGET} from '../lib/config.ts';
import {assembleClosedInstall} from '../scripts/s5/assemble-closed-install.mjs';
import {startPostgres} from '../scripts/s5/local-postgres.mjs';
import {jsonSQL} from '../scripts/s5/postgres-repository.mjs';
import {prepareManagedFixture} from './fixtures/s5-managed/install.mjs';

const candidate=name=>readFileSync(new URL('../supabase/candidates/'+name+'.sql',import.meta.url),'utf8');

export async function setupPilot(t){
  const project=process.env.S5_ISOLATED_REF;
  assert.ok(project&&/^[a-z0-9]{20}$/.test(project)&&project!==TARGET);
  const base=await socketPredecessor(t,project);
  const {sql,actorHash,dispatchHash}=base;
  await sql(assembleClosedInstall({project,actorHash}));
  const prefix=`SET ecv.s5_target='isolated-managed-release-closed';
    SET ecv.s5_project='${project}'; SET ecv.s5_actor_sha256='${actorHash}'; SET ecv.s5_dispatch_sha256='${dispatchHash}';\n`;
  return {...base,prefix};
}

// Can emulate either issuer, but never connects to a remote host.
export async function socketPredecessor(t,project,extraCases='',filesFixture){
  assert.match(project,/^[a-z0-9]{20}$/);
  const db=await startPostgres({roleFixture:true});
  t.after(()=>db.close());
  const {sql}=db;
  await prepareManagedFixture({sql:async text=>{
    if(!text.includes('SET LOCAL ROLE ecv_product_writer;'))return sql(text);
    const grant='GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA cv_product_api TO s5_gateway;';
    assert.equal(text.split(grant).length,2);
    return sql(text.replace('BEGIN;','BEGIN; GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;')
      .replace(grant,'SET LOCAL ROLE ecv_product_writer; '+grant+' RESET ROLE; REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;'));
  }});
  // Only reuse the original routine body. Preserve verification and dispatch,
  // changing the project pin to the independently validated test input.
  const managed=candidate('admin-session/managed');
  const start=managed.indexOf('CREATE FUNCTION cv_product_gate.dispatch(');
  const end=managed.indexOf('GRANT EXECUTE ON FUNCTION cv_product_gate.dispatch(',start);
  assert.ok(start>0&&end>start);
  const body=managed.slice(start,end);
  assert.equal(body.split(TARGET).length,2);
  const dispatcher=filesFixture?.dispatcher??body.replace(TARGET,project).replace('   ELSE RAISE insufficient_privilege;',()=>extraCases+'\n   ELSE RAISE insufficient_privilege;');
  if(filesFixture)assert.equal(project,TARGET,'local composition must match the current compiled target');
  const fileSetup=filesFixture?`GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
    ${filesFixture.closedObjects}
    REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;`:
    'CREATE SCHEMA cv_v41_files; CREATE TABLE cv_v41_files.runtime(singleton boolean PRIMARY KEY,enabled boolean NOT NULL); INSERT INTO cv_v41_files.runtime VALUES(true,false);';
  await sql(`BEGIN;
    UPDATE cv_product_private.runtime SET project_ref='${project}',auth_issuer='https://${project}.supabase.co/auth/v1';
    ALTER TABLE cv_product_private.runtime ADD COLUMN activated_at timestamptz DEFAULT clock_timestamp(),
      ADD COLUMN enabled_since timestamptz, ADD COLUMN retired_at timestamptz, ADD COLUMN trigger_definition text;
    CREATE FUNCTION cv_product_private.advance_fence() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
      BEGIN
        IF NEW.enabled AND NOT OLD.enabled THEN NEW.enabled_since:=clock_timestamp(); END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER product_runtime_fence BEFORE UPDATE ON cv_product_private.runtime
      FOR EACH ROW EXECUTE FUNCTION cv_product_private.advance_fence();
    CREATE TABLE cv_product_private.sessions(sid uuid PRIMARY KEY,uid uuid NOT NULL,started timestamptz NOT NULL,
      global_epoch bigint,revoked_at timestamptz);
    ALTER TABLE cv_product_private.sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE cv_product_private.sessions FORCE ROW LEVEL SECURITY;
    CREATE POLICY local_sessions ON cv_product_private.sessions TO postgres USING(true) WITH CHECK(true);
    ALTER TABLE cv_product_private.runtime ENABLE ROW LEVEL SECURITY;
    ALTER TABLE cv_product_private.runtime FORCE ROW LEVEL SECURITY;
    CREATE POLICY local_runtime ON cv_product_private.runtime TO postgres USING(singleton) WITH CHECK(singleton);
    CREATE POLICY local_read ON cv_product_private.workspaces FOR SELECT TO postgres USING(true);
    CREATE POLICY local_identity ON cv_product_private.workspaces FOR INSERT TO postgres
      WITH CHECK(session_user='s5_identity');
    CREATE POLICY local_slot ON cv_product_gate.signing_key TO postgres USING(singleton) WITH CHECK(singleton);
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,encrypted_password text,email text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean DEFAULT false,
      role text DEFAULT 'authenticated');
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,created_at timestamptz DEFAULT clock_timestamp());
    CREATE FUNCTION cv_product_private.record_credential_change() RETURNS trigger LANGUAGE plpgsql SET search_path=''
      AS $$ BEGIN RAISE insufficient_privilege; END $$;
    CREATE TRIGGER ecv_owner_credential_changed AFTER UPDATE OF encrypted_password ON auth.users
      FOR EACH ROW EXECUTE FUNCTION cv_product_private.record_credential_change();
    UPDATE cv_product_private.runtime SET trigger_definition=pg_get_triggerdef(t.oid)
       FROM pg_trigger t WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed';
${fileSetup}
    GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
    GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
    SET LOCAL ROLE ecv_product_request;
    ${dispatcher}
    RESET ROLE;
    REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
    REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
    CREATE FUNCTION public.ecv_account_text_v1(payload text,proof text) RETURNS jsonb
      LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
       SELECT cv_product_gate.dispatch(payload,proof);
      $$;
    REVOKE ALL ON FUNCTION public.ecv_account_text_v1(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
    COMMIT;`);
  await db.enableInstallerTLS();
  const hash=signature=>sql(`SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='${signature}'::regprocedure`);
  const actorHash=await hash('cv_product_private.actor(boolean)');
  const dispatchHash=await hash('cv_product_gate.dispatch(text,text)');
  return {db,sql,project,actorHash,dispatchHash};

}

// Only ephemeral local test keys. Do not reuse a user keyring or log the
// decrypted value. The result goes straight from the child to a short check.
function recipient(t){
  const home=mkdtempSync(join(tmpdir(),'s5-test-'));
  const env={PATH:process.env.PATH,HOME:home,GNUPGHOME:home};
  const gpg=(args,input)=>execFileSync('gpg',['--no-options','--batch','--quiet',...args],
    {env,input,stdio:['pipe','pipe','pipe'],timeout:20000});
  t.after(()=>{
    try{execFileSync('gpgconf',['--kill','gpg-agent'],{env,timeout:6000});}
    finally{rmSync(home,{recursive:true,force:true});}
  });
  // pgcrypto expects a dedicated encryption subkey.
  const batch=['--pinentry-mode','loopback','--passphrase',''];
  gpg([...batch,'--quick-generate-key','S5 Synthetic <no-reply@example.invalid>','rsa3072','cert','1d']);
  const fingerprint=gpg(['--with-colons','--list-keys']).toString('ascii').split('\n')
    .find(line=>line.startsWith('fpr:')).split(':')[9];
  gpg([...batch,'--quick-add-key',fingerprint,'rsa3072','encr','1d']);
  return {
    armor:gpg(['--armor','--export']).toString('ascii'),
    verify(sealed){
      assert.ok(/^[a-f0-9]{512,}$/.test(sealed));
      const value=gpg(['--decrypt'],Buffer.from(sealed,'hex'));
      try{assert.ok(value.length===64&&value.every(c=>c>=48&&c<=57||c>=97&&c<=102));}
      finally{value.fill(0);}
    },
  };
}

export async function fixture(t){
  const {sql,prefix}=await setupPilot(t);
  await sql(prefix+candidate('s5-managed/07-pilot-draft'));
  const a=randomUUID(),b=randomUUID();
  const email=()=>'s5pilot-'+randomBytes(12).toString('hex')+'@example.invalid';
  await sql(`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
    ('${a}','${email()}',clock_timestamp()),('${b}','${email()}',clock_timestamp())`);
  const scope=prefix+`SET ecv.s5_target='isolated-managed-binding';
    SET ecv.s5_uid_a='${a}'; SET ecv.s5_uid_b='${b}';\n`;
  const {armor,verify}=recipient(t);
  const bind=scope+`SET ecv.s5_deadline='${new Date(Date.now()+2*3600_000).toISOString()}';
    SET ecv.s5_ephemeral_pgp=$pub$${armor}$pub$;\n`+candidate('s5-managed/08-bind');
  const close=scope+candidate('s5-managed/09-unbind');
  const ready=()=>sql(`SELECT
   (SELECT enabled FROM cv_product_private.runtime),
   EXISTS(SELECT FROM cv_product_gate.signing_key),
   EXISTS(SELECT FROM cv_s5_gate.pilot WHERE enabled),
   (SELECT enabled FROM cv_product_private.s5_runtime),
   (SELECT enabled FROM cv_v41_files.runtime),
   has_schema_privilege('authenticated','cv_product_gate','USAGE'),
   has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE'),
   has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')`);
  return {sql,a,b,bind,close,ready,verify,prefix,armor};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  test('one-shot managed binding, guards, ciphertext and scoped teardown',async t=>{
    const {sql,a,b,bind,close,ready,verify,prefix}=await fixture(t);
    const closed='f|f|f|f|f|f|f|f',bound='t|t|t|f|f|f|f|f';
    await t.test('wrong account, busy file gate, existing business session and short deadline fail closed',async()=>{
      assert.equal(await ready(),closed);
      await assert.rejects(sql(bind.replace(a,randomUUID())),{code:'42501'});
      await sql('UPDATE cv_v41_files.runtime SET enabled=true;');
      await assert.rejects(sql(bind),{code:'42501'});
      await sql("UPDATE cv_v41_files.runtime SET enabled=false; INSERT INTO cv_product_private.sessions(sid,uid,started) VALUES(gen_random_uuid(),gen_random_uuid(),clock_timestamp());");
      await assert.rejects(sql(bind),{code:'42501'});
      await sql('UPDATE cv_product_private.sessions SET revoked_at=clock_timestamp();');
      await assert.rejects(sql(bind.replace(/SET ecv.s5_deadline='[^']+'/,"SET ecv.s5_deadline='now'")),{code:'22023'});
      assert.equal(await ready(),closed);
    });
    await t.test('receiver can decrypt the one returned field; no other gateway reopens',async()=>{
      verify(await sql(bind));
      assert.equal(await ready(),bound);
      assert.equal(await sql(`SELECT p.starts_at=r.enabled_since,p.ends_at-p.starts_at=interval '80 minutes',
        p.xmin=r.xmin,p.xmin=k.xmin FROM cv_s5_gate.pilot p,cv_product_private.runtime r,cv_product_gate.signing_key k`),'t|t|t|t');
      await assert.rejects(sql(bind),{code:'42501'});
      await assert.rejects(sql(close.replace(b,randomUUID())),{code:'42501'});
      assert.equal(await ready(),bound);
    });
    await t.test('publication must fit the exact draft binding and follow preparation logout',async()=>{
      const site=uid=>sql(`SELECT cv_product_private.s5_test_session('${uid}','${randomUUID()}',true)`,'s5_identity');
      const one=await site(a),two=await site(b);
      const start=(minutes,flip=false)=>prefix+`SET ecv.s5_target='isolated-managed-window';
        SET ecv.s5_deadline='${new Date(Date.now()+7200000).toISOString()}'; SET ecv.s5_minutes='${minutes}';
        SET ecv.s5_uid_a='${flip?b:a}'; SET ecv.s5_site_a='${flip?two:one}';
        SET ecv.s5_uid_b='${flip?a:b}'; SET ecv.s5_site_b='${flip?one:two}';`+candidate('s5-managed/04-window');
      await assert.rejects(sql(start(81)),{code:'42501'});
      await assert.rejects(sql(start(60,true)),{code:'42501'});
      await sql(`INSERT INTO auth.sessions(id,user_id) VALUES(gen_random_uuid(),'${a}')`);
      await assert.rejects(sql(start(60)),{code:'42501'});
      await sql(`DELETE FROM auth.sessions WHERE user_id='${a}'`);
      assert.match(await sql(start(60)),/^t[|].*[|]t$/);
      await assert.rejects(sql(close),{code:'42501'});
    });
    await t.test('03 then 09 revokes only these two owners and the exact trial epoch, including preparation sessions',async()=>{
      await sql(`INSERT INTO cv_product_private.sessions(sid,uid,started,global_epoch)
        SELECT gen_random_uuid(),x.id,p.starts_at+x.age,(extract(epoch FROM p.starts_at)*1000000)::bigint
        FROM cv_s5_gate.pilot p CROSS JOIN (VALUES ('${a}'::uuid,interval '0 seconds'),
           ('${b}'::uuid,interval '0 seconds'),('${a}'::uuid,interval '-1 minute'),
           (gen_random_uuid(),interval '0 seconds')) x(id,age)`);
      await sql(prefix+candidate('s5-managed/03-stop'));
      assert.equal(await sql(close),'t|t|t|t|t');
      assert.equal(await ready(),closed);
      assert.equal(await sql(`SELECT count(*) FILTER (WHERE revoked_at IS NOT NULL),
        count(*) FILTER (WHERE revoked_at IS NULL) FROM cv_product_private.sessions`),'3|2');
      assert.equal(await sql(close),'t|t|t|t|t');
      await assert.rejects(sql(bind),{code:'42501'});
    });
  });
  test('replacement signing row survives and cleanup flags the outstanding slot',async t=>{
    const {sql,bind,close,verify}=await fixture(t);
    verify(await sql(bind));
    await sql("UPDATE cv_product_gate.signing_key SET secret=encode(extensions.gen_random_bytes(32),'hex')");
    assert.equal(await sql(close),'t|t|t|f|t');
    assert.equal(await sql('SELECT count(*) FROM cv_product_gate.signing_key'),'1');
  });
}
