import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {s49Issuer} from './grant-bootstrap.mjs';
import {nativeStorageRegistryRole} from '../../lib/assets/postgres-native-witness.node.mjs';

// Stock Storage uses this role for bucket metadata and the outer registry
// transaction, and reapplies the authenticated caller for the RLS probes.
export const s49StorageServiceRole=nativeStorageRegistryRole;
export const storageServiceAclReady=acl=>acl?.role===s49StorageServiceRole&&
  acl.scopeBound===true&&acl.schemaUsage===true&&acl.bucketMetadata===true&&
  acl.bucketLock===true&&acl.registryRead===true&&acl.registryInsert===true&&acl.registryLock===true;

const archivedS36='/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/supplement/s37-independent/historical/supabase/candidates/s36-text-only/01-text-publication.sql';
const sha=input=>createHash('sha256').update(input).digest('hex');
const read=path=>readFileSync(resolve(path),'utf8');

export function prepareClosedPolicyCatalog({run,observerEnv,socket,source,evidence,authMigrationsDirectory}){
  // These aliases, extensions and auth column grants are the prior validated
  // native S4.7 bootstrap on this fresh cluster. They are not business grants.
  const sql=(text,role='supabase_admin')=>run('psql',['-Xq','-Atw','-U',role,'-v','ON_ERROR_STOP=1'],{input:text}).trim();
  sql(`CREATE ROLE postgres LOGIN INHERIT CREATEROLE NOSUPERUSER BYPASSRLS;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE authenticator NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE ${s49StorageServiceRole} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
CREATE ROLE supabase_auth_admin LOGIN CREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
GRANT authenticated TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE GRANTED BY supabase_admin;
GRANT CREATE ON DATABASE postgres TO postgres,supabase_auth_admin;
ALTER SCHEMA public OWNER TO postgres;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO postgres WITH GRANT OPTION;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
ALTER ROLE supabase_auth_admin SET search_path=auth;
GRANT anon,authenticated TO supabase_storage_admin;
GRANT ${s49StorageServiceRole} TO supabase_storage_admin WITH INHERIT FALSE, SET TRUE;
CREATE SCHEMA storage AUTHORIZATION supabase_storage_admin;`);
  const gotrue=join(source,'toolchain/gotrue');
  assert.equal(sha(readFileSync(join(gotrue,'auth.tar.gz'))),'c28c3d67476cf1a76b0bff40fe8b839cbb8a68cc81d7b135a18c1081de3c6ba8');
  const authCwd=authMigrationsDirectory??gotrue;
  execFileSync('/usr/bin/tar',['-xzf',join(gotrue,'auth.tar.gz'),'migrations'],{cwd:authCwd,timeout:10000});
  const dsn=role=>'postgresql://'+role+'@localhost/'+observerEnv.PGDATABASE+'?host='+encodeURIComponent(socket)+'&sslmode=disable';
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const key={...privateKey.export({format:'jwk'}),kid:'s49-policy-review',alg:'ES256',use:'sig',key_ops:['sign']};
  const adminToken=()=>{
    const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
    const envelope=encode({alg:'ES256',kid:key.kid,typ:'JWT'})+'.'+encode({role:'service_role',exp:Math.floor(Date.now()/1000)+30});
    return envelope+'.'+sign('sha256',Buffer.from(envelope),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
  };
  const authEnv=()=>({
    PATH:'/usr/bin:/bin',GOTRUE_JWT_SECRET:jwtSecret,
    GOTRUE_JWT_KEYS:JSON.stringify([key]),GOTRUE_JWT_ISSUER:s49Issuer,
    GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
    GOTRUE_JWT_EXP:'1800',GOTRUE_SESSIONS_TIMEBOX:'30m',
    API_EXTERNAL_URL:'http://127.0.0.1:1',GOTRUE_SITE_URL:'https://localhost:1',GOTRUE_API_HOST:'127.0.0.1',
    GOTRUE_DB_DRIVER:'postgres',DB_NAMESPACE:'auth',DATABASE_URL:dsn('supabase_auth_admin'),
    GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',
    GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1',
  });
  const jwtSecret=randomBytes(32).toString('hex');
  const binary=join(gotrue,'auth');
  execFileSync(binary,['migrate'],{cwd:authCwd,timeout:20000,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:authEnv()});
  sql(`SET ROLE supabase_auth_admin;
GRANT USAGE ON SCHEMA auth TO postgres;
GRANT SELECT(id,email_confirmed_at,banned_until,is_anonymous), REFERENCES(id) ON auth.users TO postgres;
GRANT SELECT(id,user_id,not_after) ON auth.sessions TO postgres;
RESET ROLE;`);
  const baseline=JSON.parse(read('tests/s3/migration-source-contract.json'));
  const {m7Adaptation:m7}=JSON.parse(read('docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json'));
  const m1='20261107180504_s3_security_foundation.sql';
  const m3='20261109104800_s3_business_grants.sql';
  evidence.applicationSql=[];
  for(const [file,digest] of Object.entries(baseline)){
    const text=read('supabase/migrations/'+file);
    assert.equal(sha(text),digest,file);
    const installed=file===m7.file?text.replace(m7.before,m7.after):text;
    if(file===m7.file)assert.equal(text.split(m7.before).length,2);
    sql(installed,'postgres');
    evidence.applicationSql.push({file,sha256:sha(installed)});
    if(file===m1)sql('GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;');
    if(file===m3)sql('GRANT SELECT ON site_private.business_runtime TO postgres;');
  }
  const base=read(archivedS36);
  assert.equal(sha(base),'97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175');
  sql(base,'postgres');
  evidence.applicationSql.push({file:'s36-text-only/01-text-publication.sql',sha256:sha(base)});
  for(const file of ['01-resume-text','02-repeatable-text','03-introduction-receipt']){
    const text=read('supabase/candidates/s47/'+file+'.sql');
    sql(text,'postgres');
    evidence.applicationSql.push({file:'s47/'+file+'.sql',sha256:sha(text)});
  }

  // Baseline migrations deliberately expect "postgres". Rename only this
  // disposable database after they have finished, with no login service alive.
  observerEnv.PGDATABASE='template1';
  sql('ALTER DATABASE postgres RENAME TO ecv_s49_r02;');
  observerEnv.PGDATABASE='ecv_s49_r02';
  return {
    dsn,
    auth:{binary,cwd:authCwd,env:authEnv(),adminToken,publicKey:{...publicKey.export({format:'jwk'}),kid:key.kid}},
    installAndObserve(){
      for(const file of ['01-private-assets-closed','02-native-binding-review','03-native-storage-policy-review','04-owner-repository-review',
        '05-verifier-seal-review','06-owner-read-reference-review','07-grant-bootstrap-review']){
        const text=read('supabase/candidates/s49/'+file+'.sql');
        evidence.applicationSql.push({file:'s49/'+file+'.sql',sha256:sha(text)});
        sql(text);
      }
      const {storageServiceAcl,...result}=JSON.parse(sql(`BEGIN READ ONLY; SELECT json_build_object(
        'assetsClosed',(SELECT NOT enabled FROM site_private.s49_asset_runtime),
        'businessClosed',(SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime),
        'textPublicOutboxClosed',(SELECT NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled FROM site_private.text_publication_runtime),
        'runs',(SELECT count(*) FROM site_private.s49_native_runs),
        'bootstrapScopes',(SELECT count(*) FROM s49_bootstrap.scopes),
        'bootstrapContexts',(SELECT count(*) FROM s49_bootstrap.contexts),
        'browserCanBootstrap',has_schema_privilege('authenticated','s49_bootstrap','USAGE')
          OR has_function_privilege('authenticated','s49_bootstrap.enter(text,jsonb)','EXECUTE'),
        'permits',(SELECT count(*) FROM site_private.s49_native_permits),
        'authSessions',(SELECT count(*) FROM auth.sessions),
        'storagePolicies',(SELECT count(*) FROM pg_policy WHERE polrelid='storage.objects'::regclass),
        'storageServiceAcl',json_build_object(
          'role','${s49StorageServiceRole}',
          'scopeBound',pg_has_role('supabase_storage_admin','${s49StorageServiceRole}','SET')
            AND NOT pg_has_role('authenticator','${s49StorageServiceRole}','SET')
            AND NOT pg_has_role('authenticated','${s49StorageServiceRole}','SET')
            AND EXISTS(SELECT FROM pg_roles WHERE rolname='${s49StorageServiceRole}' AND NOT rolcanlogin
              AND NOT rolsuper AND NOT rolbypassrls)
            AND (SELECT bool_and(relrowsecurity) FROM pg_class
              WHERE oid IN ('storage.buckets'::regclass,'storage.objects'::regclass)),
          'schemaUsage',has_schema_privilege('${s49StorageServiceRole}','storage','USAGE'),
          'bucketMetadata',(SELECT bool_and(has_column_privilege('${s49StorageServiceRole}',
            'storage.buckets',column_name,'SELECT')) FROM unnest(ARRAY[
              'id','public','file_size_limit','allowed_mime_types','versioning_status']) AS needed(column_name)),
          'bucketLock',has_any_column_privilege('${s49StorageServiceRole}','storage.buckets','UPDATE'),
          'registryRead',has_table_privilege('${s49StorageServiceRole}','storage.objects','SELECT'),
          'registryInsert',has_table_privilege('${s49StorageServiceRole}','storage.objects','INSERT'),
          'registryLock',has_any_column_privilege('${s49StorageServiceRole}','storage.objects','UPDATE')
        ),
        'verifierLogin',(SELECT rolcanlogin FROM pg_roles WHERE rolname='ecv_s49_verifier_login'),
        'witnessLogin',(SELECT rolcanlogin FROM pg_roles WHERE rolname='ecv_s49_witness_login'),
        'scopeMemberships',(SELECT count(*) FROM pg_auth_members WHERE roleid='ecv_s49_scope_reader'::regrole),
        'ordinaryScopeTable',(SELECT has_table_privilege('authenticated','site_private.s49_native_leases','SELECT')),
        'browserCanUpdateObjects',(SELECT has_table_privilege('authenticated','storage.objects','UPDATE')),
        'browserCanDeleteObjects',(SELECT has_table_privilege('authenticated','storage.objects','DELETE')),
        'ownerRpcClosed',NOT has_function_privilege('authenticated','site_api.s49_file_authority()','EXECUTE'),
        'anonymousCanRunPolicy',(SELECT has_function_privilege('anon','s49_storage_gate.allow_object(text,text,text,boolean)','EXECUTE'))
      ); COMMIT;`));
      evidence.storagePolicyCatalog={...result,storageServiceAcl};
      assert.deepEqual(result,{assetsClosed:true,businessClosed:true,textPublicOutboxClosed:true,runs:0,bootstrapScopes:0,bootstrapContexts:0,browserCanBootstrap:false,permits:0,
        authSessions:0,storagePolicies:7,verifierLogin:false,witnessLogin:false,scopeMemberships:0,ordinaryScopeTable:false,
        browserCanUpdateObjects:false,browserCanDeleteObjects:false,ownerRpcClosed:true,anonymousCanRunPolicy:false});
      return result;
    },
  };
}
