import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {apiLogin,authLogin,bootstrap,issuer,literal} from '../scripts/j1-a/sql.mjs';
import {dbTarget,portClosed,unixRpc} from '../scripts/j1-a/target.mjs';
import {authMigrationEnv} from '../scripts/j2/native.mjs';
import {backupShape,recoveryTools,stageVerifiedBackup} from '../scripts/j2/native-recovery.mjs';
import {createJ4RestoreIdentity,j4RestoreIdentitySql} from '../scripts/j4/restore-identity.mjs';

const database='ecv_s49_r02';
const config=process.env.J3_TEST_PG_TOOLS;

test('J4 identity teardown requires a closed restore proof and drains only the pinned target',()=>{
  const run='j4-'+'a'.repeat(16);
  const owners=['alice','bob'].map(name=>({uid:randomUUID(),email:run+'-'+name+'@example.invalid'}));
  const sql=j4RestoreIdentitySql({run,identity:'b'.repeat(64),owners});
  for(const statement of Object.values(sql)){
    assert.match(statement,/current_database\(\)<>'ecv_s49_r02'/);
    assert.match(statement,/pg_control_system\(\)/);
    assert.match(statement,/-restore\/pgsock/);
    assert.doesNotMatch(statement,/BYPASSRLS|GRANT EXECUTE|DISABLE ROW LEVEL SECURITY/);
  }
  assert.match(sql.openAuth,/J4_RESTORE_IDENTITY_NOT_CLOSED/);
  assert.match(sql.openRest,/J4_RESTORE_CATALOG_NOT_QUALIFIED/);
  assert.match(sql.clearSessions,/J4_RESTORE_IDENTITY_NOT_DRAINED/);
  assert.match(sql.clearSessions,/DELETE FROM auth.refresh_tokens;\s+DELETE FROM auth.sessions/);
});

test('J4 restore uses native GoTrue and PostgREST over the pinned independent database',
  {skip:process.platform!=='darwin'||!config,timeout:60000},async()=>{
    const native=nativeBinaries(JSON.parse(readFileSync(config)).tools);
    const tools={...native,...recoveryTools(native.psql)};
    const run='j4-'+randomBytes(8).toString('hex');
    const owners=['alice','bob'].map(name=>({email:run+'-'+name+'@example.invalid',uid:randomUUID(),
      password:randomBytes(28).toString('base64url')}));
    const archiveRoot='/private/tmp/ecv-'+run+'-backup';
    mkdirSync(archiveRoot,{mode:0o700});
    const archive=join(archiveRoot,'foundation.dump');
    const targets=[];
    const counts={};
    const take=amounts=>{
      for(const [name,count] of Object.entries(amounts))counts[name]=(counts[name]??0)+count;
    };
    function start(marker){
      const target=dbTarget(marker,tools,{sql:()=>take({sql:1})});
      targets.push(target);
      target.start();
      target.query('BEGIN;\n'+bootstrap+`
        CREATE ROLE ${apiLogin} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        GRANT authenticated TO ${apiLogin} WITH INHERIT FALSE,SET TRUE;
        COMMIT;`);
      target.query('CREATE DATABASE '+database+';');
      return target;
    }
    let cleanCatalog,service;
    try{
      const source=start(run);
      const sql=(target,input)=>target.queryDatabase(database,input).trim();
      sql(source,`
        CREATE SCHEMA auth AUTHORIZATION ${authLogin};
        CREATE SCHEMA extensions;
        CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
        GRANT CREATE ON DATABASE ${database} TO ${authLogin};
        GRANT USAGE ON SCHEMA extensions TO ${authLogin};`);
      source.execute('auth',['migrate'],{env:{...authMigrationEnv(source),DATABASE_URL:source.dsn(authLogin,database)}});
      const users=owners.map(owner=>`('${owner.uid}','00000000-0000-0000-0000-000000000000',${literal(owner.email)},'authenticated','authenticated',
        extensions.crypt(${literal(owner.password)},extensions.gen_salt('bf',4)),now(),false,
        '', '', '', '', '', '', '', '', '{"provider":"email","providers":["email"]}', '{}', now(), now())`).join(',');
      sql(source,`
        INSERT INTO auth.users(id,instance_id,email,aud,role,encrypted_password,email_confirmed_at,is_anonymous,
          confirmation_token,recovery_token,email_change_token_new,email_change_token_current,email_change,
          phone_change,phone_change_token,reauthentication_token,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES ${users};
        CREATE SCHEMA site_private;
        CREATE SCHEMA site_api;
        REVOKE ALL ON SCHEMA site_api FROM PUBLIC;
        GRANT USAGE ON SCHEMA site_api TO authenticated;
        CREATE TABLE site_private.business_runtime AS SELECT true singleton,false enabled,false proof_verifier_ready;
        CREATE TABLE site_private.s49_asset_runtime AS SELECT true singleton,false enabled;
        CREATE TABLE site_private.text_publication_runtime AS SELECT
          true singleton,false write_enabled,false public_read_enabled,false outbox_enabled;
        CREATE TABLE site_private.business_session_grants(revoked_at timestamptz);
        CREATE TABLE site_private.proof_generations(revoked_at timestamptz);
        ALTER ROLE ${authLogin} NOLOGIN NOCREATEROLE PASSWORD NULL;`);
      const original=join(source.root,'foundation.dump');
      writeFileSync(original,'',{flag:'wx',mode:0o600});
      source.recoveryCommand('pg_dump',database,['--format=custom','--file='+original]);
      const shape=backupShape(original);
      stageVerifiedBackup(original,shape,archive);
      source.stop();
      const target=start(run+'-restore');
      const staged=join(target.root,'restore.dump');
      stageVerifiedBackup(archive,shape,staged);
      target.recoveryCommand('pg_restore',database,['--single-transaction','--exit-on-error','--clean','--if-exists',staged]);
      sql(target,`ALTER ROLE ${authLogin} NOLOGIN NOCREATEROLE PASSWORD NULL;`);
      const identify=`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
        (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`;
      const identity=sql(target,identify);
      service=createJ4RestoreIdentity({run,identity,target,tools,owners,take});
      const jwks=await service.start();
      assert.equal(jwks.keys[0].kid,run+'-restore');
      await assert.rejects(service.startCatalog(),/J1_A_NATIVE_PSQL/);
      const auth=(path,{method='GET',body,token}={})=>service.fromWorker(new Request(issuer+path,{
        method,headers:{apikey:service.publishableKey,...(token?{authorization:'Bearer '+token}:{}),
          ...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
      const tokens=[];
      for(const owner of owners){
        const {email,password}=owner;
        const reply=await auth('/token?grant_type=password',{method:'POST',body:{email,password}});
        const errorCode=reply.ok?undefined:(await reply.json()).error_code;
        assert.equal(reply.status,200,'Native GoTrue password status '+errorCode);
        const {access_token:token}=await reply.json();
        const {sid,uid}=service.session(email);
        assert.equal(uid,owner.uid);
        assert.equal((await service.auth.getClaims(token)).data.claims.session_id,sid);
        assert.equal((await service.auth.getUser(token)).data.user.id,owner.uid);
        await assert.rejects(auth('/token?grant_type=password',{method:'POST',body:{email,password}}),/J4_RESTORE_LOGIN_SLOT/);
        tokens.push({token,uid,sid});
      }
      assert.notEqual(tokens[0].sid,tokens[1].sid);
      assert.equal(sql(target,'SELECT count(*) FROM auth.sessions;'),'2');
      // A minimal catalog checks the real connection identity, signed claims,
      // and live Auth row. The full restore-window SQL has its own PG rehearsal.
      sql(target,`
        CREATE SCHEMA j4_restore_read;
        CREATE FUNCTION site_api.j4_restored_catalog() RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
        DECLARE claims jsonb:=current_setting('request.jwt.claims')::jsonb; BEGIN
          IF session_user<>'${apiLogin}' OR current_setting('role')<>'authenticated'
            OR NOT EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=((claims->>'session_id')::uuid,(claims->>'sub')::uuid))
          THEN RAISE EXCEPTION 'J4_FIXTURE_IDENTITY_REJECTED' USING ERRCODE='42501'; END IF;
          RETURN jsonb_build_object('sid',claims->>'session_id','uid',claims->>'sub',
            'login',session_user,'role',current_setting('role'));
        END $body$;
        REVOKE ALL ON FUNCTION site_api.j4_restored_catalog() FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION site_api.j4_restored_catalog() TO authenticated;`);
      cleanCatalog=()=>sql(target,`DROP FUNCTION IF EXISTS site_api.extra_fixture_rpc();
        DROP FUNCTION site_api.j4_restored_catalog(); DROP SCHEMA j4_restore_read;`);
      sql(target,"CREATE FUNCTION site_api.extra_fixture_rpc() RETURNS int LANGUAGE sql AS 'SELECT 1';");
      await assert.rejects(service.startCatalog(),/J1_A_NATIVE_PSQL/);
      sql(target,'DROP FUNCTION site_api.extra_fixture_rpc();');
      const socket=await service.startCatalog();
      assert.ok(socket.ino&&socket.dev);
      for(const {token,sid,uid} of tokens){
        assert.deepEqual(await unixRpc(target.restSocket,'j4_restored_catalog',{},token),{
          status:200,body:{sid,uid,login:apiLogin,role:'authenticated'},
        });
      }
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{})).status,401);
      const reply=await auth('/logout?scope=local',{method:'POST',token:tokens[0].token});
      assert.equal(reply.status,204);
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{},tokens[0].token)).status,403);
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{},tokens[1].token)).status,200);
      assert.equal(sql(target,'SELECT count(*) FROM auth.sessions;'),'1');
      cleanCatalog();
      cleanCatalog=undefined;
      const receipt=await service.close();
      service=undefined;
      assert.equal(receipt.logins,0);
      assert.equal(receipt.sessions,0);
      assert.equal(receipt.refreshTokens,0);
      assert.equal(receipt.clients,0);
      assert.ok(receipt.processesExited&&receipt.socketsClosed);
      assert.equal(counts.logins,2);
      assert.equal(counts.safetyMutations,2);
    }finally{
      try{try{cleanCatalog?.();}finally{await service?.close();}}
      finally{
        for(const target of targets.reverse()){
          target.stop();
          assert.ok(!existsSync(target.restSocket));
          target.remove();
        }
        rmSync(archiveRoot,{recursive:true});
      }
    }
    assert.ok(await portClosed(19442));
  });
