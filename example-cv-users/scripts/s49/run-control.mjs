import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {s49Issuer,s49Project} from './grant-bootstrap.mjs';
import {s49StorageServiceRole} from './closed-policy-catalog.mjs';
import {jointRpcs} from './private-text-scope.mjs';
import {project as j4Project} from '../j1-a/sql.mjs';
import {j4RecoveryFence} from '../j4/catalog-recovery.mjs';
import {j5CatalogFence,j5SourceInputs} from '../j5/native-target.mjs';
import {j6CatalogFence,j6aSourceInputs} from '../j6/native-target.mjs';

const bucket='users-site-assets-private';
const fileRpc=[
  'site_api.s49_file_authority()','site_api.s49_file_operation(uuid)',
  'site_api.s49_prepare_upload(uuid,text,text,integer,text,text)','site_api.s49_claim_upload(uuid,uuid,uuid)',
  'site_api.s49_file_catalog()','site_api.s49_file_ready(uuid)','site_api.s49_file_read_lease(uuid,uuid)',
  'site_api.s49_file_reference(uuid,text,uuid,bigint,text)',
];
const verifierRpc=[
  'site_private.s49_authorize_verify(uuid,uuid,uuid,uuid,xid8,uuid)',
  'site_private.s49_seal_verified_file(uuid,uuid,uuid,uuid,integer,text,text)',
];
const temporaryLogins=['ecv_s49_verifier_login','ecv_s49_witness_login','ecv_s3_registration_login'];
const roles=temporaryLogins.map(role=>"'"+role+"'").join(',');
const checkFunctions=fileRpc.map(name=>"'"+name+"'::regprocedure").join(',');
const checkVerifierFunctions=verifierRpc.map(name=>"'"+name+"'::regprocedure").join(',');
const qid=value=>{
  assert.ok(uuid(value),'Expected a bound run UUID');
  return "'"+value+"'::uuid";
};

export function createS49RunControl({sql,readOnly,countObservation,j4Target,j5Target,j6FileTarget}){
  assert.ok([j4Target,j5Target,j6FileTarget].filter(Boolean).length<=1,'S49_WINDOW_TARGET_AMBIGUOUS');
  if(j6FileTarget)assert.match(j6FileTarget.run,/^j6-[bc]-[a-f0-9]{16}$/,'J6_FILE_SCOPE');
  const withShare=j6FileTarget?.run.startsWith('j6-c-');
  const shortPhase=j5Target||j6FileTarget;
  const pinnedTarget=j6FileTarget?j6CatalogFence(j6FileTarget):j5Target?j5CatalogFence(j5Target):
    j4Target?j4RecoveryFence({...j4Target,label:'source'}):'';
  const project=j4Target||shortPhase?j4Project:s49Project;
  const window=shortPhase?'90 seconds':j4Target?'18 minutes':'20 minutes';
  const requiredSession=shortPhase?'2 minutes':j4Target?'19 minutes':'25 minutes';
  const sourceRun=j6FileTarget?j6aSourceInputs(j6FileTarget.run).sourceRunId:j5Target?j5SourceInputs(j5Target.run).sourceRunId:null;
  let active=false;
  const identity=JSON.parse(sql(`SELECT json_build_object('system',system_identifier::text,'db',
    (SELECT oid::text FROM pg_database WHERE datname=current_database())) FROM pg_control_system();`));
  for(const value of [identity.system,identity.db])assert.match(value,/^[1-9][0-9]{0,19}$/);
  const observed=query=>{
    countObservation();
    return JSON.parse(readOnly(query));
  };
  const fence=`BEGIN; SET LOCAL search_path=pg_catalog;
    ${pinnedTarget}
    SELECT pg_advisory_xact_lock(3303,5);
    DO $target$ BEGIN
      IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'ecv_s49_r02'
        OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR current_setting('server_version_num')<>'170012'
        OR NOT EXISTS(SELECT FROM pg_control_system() WHERE system_identifier::text='${identity.system}')
        OR NOT EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND oid::text='${identity.db}')
        OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
        OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
        OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
          WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
        ${j6FileTarget?`${withShare?`OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)`:
          `OR NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton AND NOT enabled
          AND reader_uid IS NULL AND reader_sid IS NULL)`}
          OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled)`:''}
      THEN RAISE EXCEPTION 'S49_WINDOW_TARGET_DRIFT'; END IF;
    END $target$;`;

  const closeScope=`
    REVOKE EXECUTE ON FUNCTION ${fileRpc.join(',\n')} FROM authenticated;
    REVOKE EXECUTE ON FUNCTION ${verifierRpc.join(',\n')} FROM ecv_s49_verifier_login;
    REVOKE EXECUTE ON FUNCTION s49_storage_gate.allow_object(text,text,text,boolean) FROM authenticated;
    REVOKE EXECUTE ON FUNCTION s49_storage_gate.allow_registry_create(text,text,text),
      s49_storage_gate.attest_registry_insert(text,text,text,text),s49_storage_gate.allow_bucket_settings(text,boolean) FROM ${s49StorageServiceRole};
    REVOKE ALL ON storage.objects FROM ${s49StorageServiceRole};
    REVOKE SELECT(id,public,file_size_limit,allowed_mime_types,versioning_status),UPDATE(versioning_status)
      ON storage.buckets FROM ${s49StorageServiceRole};
    REVOKE USAGE ON SCHEMA storage,s49_storage_gate FROM ${s49StorageServiceRole};
    REVOKE ${s49StorageServiceRole} FROM supabase_storage_admin;
    ${temporaryLogins.map(role=>'ALTER ROLE '+role+' NOLOGIN;').join('\n')}`;

  return {
    prepareBucket(){
      sql(`${fence}
        DO $bucket$ BEGIN
          IF EXISTS(SELECT FROM storage.buckets) OR EXISTS(SELECT FROM storage.objects) OR EXISTS(SELECT FROM site_private.s49_native_runs)
          THEN RAISE EXCEPTION 'S49_BUCKET_TARGET_NOT_EMPTY'; END IF;
        END $bucket$;
        SET LOCAL ROLE supabase_storage_admin;
        INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types,versioning_status)
          VALUES('${bucket}','${bucket}',false,5242880,ARRAY['image/png','application/pdf'],'ENABLED');
        RESET ROLE;
        COMMIT;`);
      const check=observed(`SELECT json_build_object('private',NOT public,'versioning',versioning_status,
        'size',file_size_limit,'types',allowed_mime_types,'objects',(SELECT count(*) FROM storage.objects))
        FROM storage.buckets WHERE id='${bucket}';`);
      assert.deepEqual(check,{private:true,versioning:'ENABLED',size:5242880,types:['image/png','application/pdf'],objects:0});
      return check;
    },
    open({runId,worker,owners,generation,privateText=false}){
      assert.equal(active,false);
      if(shortPhase)assert.ok(runId===sourceRun&&!privateText,'J5_FILE_PHASE_SCOPE');
      assert.equal(owners.length,2);
      assert.match(generation,/^s49-[a-f0-9]{20}$/);
      const ownerIds=owners.map(owner=>[owner.uid,owner.sid,owner.siteId,owner.grantId,owner.proofId].map(qid));
      sql(`${fence}
        DO $arm$ BEGIN
          IF EXISTS(SELECT FROM site_private.s49_native_runs)
            OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE project_ref='${project}' AND auth_issuer='${s49Issuer}')
            OR (SELECT count(*) FROM s49_bootstrap.scopes WHERE run_id=${qid(runId)} AND generation='${generation}'
              AND closed_at IS NOT NULL AND pg_xact_status(site_xid)='committed'
              AND pg_xact_status(register_xid)='committed' AND pg_xact_status(issue_xid)='committed'
              AND (owner_uid,owner_sid,site_id,grant_id,proof_id) IN
                (${ownerIds.map(values=>'('+values.join(',')+')').join(',')}))<>2
            OR (SELECT count(*) FROM site_private.business_session_grants WHERE id IN (${ownerIds.map(values=>values[3]).join(',')})
              AND revoked_at IS NULL AND least(expires_at,absolute_expires_at)>clock_timestamp()+interval '${requiredSession}')<>2
            OR (SELECT count(*) FROM auth.sessions WHERE id IN (${[...ownerIds.map(values=>values[1]),qid(worker.sid)].join(',')})
              AND not_after>clock_timestamp()+interval '${requiredSession}')<>3
            OR NOT EXISTS(SELECT FROM auth.sessions WHERE (user_id,id)=(${qid(worker.uid)},${qid(worker.sid)}))
            OR (SELECT count(*) FROM storage.buckets WHERE id='${bucket}' AND NOT public AND versioning_status='ENABLED')<>1
            OR EXISTS(SELECT FROM storage.objects)
            OR EXISTS(SELECT FROM pg_roles WHERE rolname IN (${roles}) AND rolcanlogin)
            OR EXISTS(SELECT FROM unnest(ARRAY[${checkFunctions}]) f WHERE has_function_privilege('authenticated',f,'EXECUTE'))
          THEN RAISE EXCEPTION 'S49_OWNER_SCOPE_UNBOUND'; END IF;
        END $arm$;
        WITH wall(at) AS (SELECT clock_timestamp())
        INSERT INTO site_private.s49_native_runs(id,project_ref,auth_issuer,opens_at,expires_at,generation,worker_uid,worker_sid)
          SELECT ${qid(runId)},'${project}','${s49Issuer}',at,at+interval '${window}','${generation}',${qid(worker.uid)},${qid(worker.sid)} FROM wall;
        INSERT INTO site_private.s49_run_owners(run_id,owner_uid,owner_sid,site_id,grant_id,issued_proof_id)
          VALUES ${ownerIds.map(values=>'('+[qid(runId),...values].join(',')+')').join(',')};
        GRANT EXECUTE ON FUNCTION ${fileRpc.join(',\n')} TO authenticated;
        ${privateText?`INSERT INTO s49_text_bridge.windows VALUES (${qid(runId)});
          GRANT EXECUTE ON FUNCTION ${jointRpcs.join(',')} TO authenticated;`:''}
        ALTER ROLE ecv_s49_verifier_login LOGIN;
        ALTER ROLE ecv_s49_witness_login LOGIN;
        COMMIT;`);
      active=true;
      const check=observed(`SELECT json_build_object('deadline',floor(extract(epoch FROM r.expires_at)*1000),
         'owners',(SELECT count(*) FROM site_private.s49_run_owners o WHERE o.run_id=r.id),
         'rpcs',(SELECT count(*) FROM unnest(ARRAY[${checkFunctions}]) f WHERE has_function_privilege('authenticated',f,'EXECUTE')),
         'anonymousRpcs',(SELECT count(*) FROM unnest(ARRAY[${checkFunctions}]) f WHERE has_function_privilege('anon',f,'EXECUTE')))
         FROM site_private.s49_native_runs r WHERE r.id=${qid(runId)} AND r.closed_at IS NULL;`);
      assert.deepEqual({owners:check.owners,rpcs:check.rpcs,anonymousRpcs:check.anonymousRpcs},{owners:2,rpcs:8,anonymousRpcs:0});
      assert.ok(Number.isSafeInteger(check.deadline));
      return check;
    },
    emergencyClose(runId){
      sql(`${fence}
        DELETE FROM s49_text_bridge.windows WHERE run_id=${qid(runId)};
        UPDATE site_private.s49_native_runs SET closed_at=clock_timestamp() WHERE id=${qid(runId)} AND closed_at IS NULL;
        COMMIT;`);
    },
    retireJ5FilePhase(){
      assert.ok(shortPhase&&active,'J5_FILE_PHASE_NOT_ACTIVE');
      sql(`${fence}
        DO $handoff$ BEGIN
          IF NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id=${qid(sourceRun)} AND closed_at IS NULL)
            OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE id<>${qid(sourceRun)})
            OR EXISTS(SELECT FROM s49_text_bridge.windows)
            OR EXISTS(SELECT FROM s49_text_bridge.contexts)
          THEN RAISE EXCEPTION 'J5_FILE_PHASE_SCOPE' USING ERRCODE='42501'; END IF;
        END $handoff$;
        UPDATE site_private.s49_native_runs SET closed_at=clock_timestamp() WHERE id=${qid(sourceRun)};
        UPDATE site_private.s49_native_permits SET revoked_at=clock_timestamp() WHERE run_id=${qid(sourceRun)} AND revoked_at IS NULL;
        ${closeScope}
        ALTER ROLE supabase_storage_admin NOLOGIN PASSWORD NULL;
        COMMIT;`);
      active=false;
    },
    revoke(){
      sql(`${fence}
        UPDATE site_private.s49_native_runs SET closed_at=clock_timestamp() WHERE closed_at IS NULL;
        DO $text_close$ BEGIN
          IF to_regclass('s49_text_bridge.windows') IS NOT NULL THEN
            DELETE FROM s49_text_bridge.windows;
            REVOKE EXECUTE ON FUNCTION ${jointRpcs.join(',')} FROM authenticated;
          END IF;
        END $text_close$;
        UPDATE s49_bootstrap.scopes SET closed_at=clock_timestamp() WHERE closed_at IS NULL;
        UPDATE site_private.s49_native_permits SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
        UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE revoked_at IS NULL;
        UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
        ${closeScope}
        UPDATE auth.refresh_tokens SET revoked=true WHERE revoked IS DISTINCT FROM true;
        DELETE FROM auth.sessions;
        COMMIT;`);
      active=false;
    },
    observeRevoked(){
      const check=observed(`SELECT json_build_object(
        'closed',(SELECT NOT b.enabled AND NOT b.proof_verifier_ready AND NOT a.enabled AND NOT t.write_enabled
           AND NOT t.public_read_enabled AND NOT t.outbox_enabled FROM site_private.business_runtime b,
           site_private.s49_asset_runtime a,site_private.text_publication_runtime t),
        'runs',(SELECT count(*) FROM site_private.s49_native_runs WHERE closed_at IS NULL),
        'scopes',(SELECT count(*) FROM s49_bootstrap.scopes WHERE closed_at IS NULL),
        'contexts',(SELECT count(*) FROM s49_bootstrap.contexts),
        'grants',(SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL),
        'permits',(SELECT count(*) FROM site_private.s49_native_permits WHERE revoked_at IS NULL),
        'leases',(SELECT count(*) FROM site_private.s49_native_leases l JOIN site_private.s49_native_permits p ON p.id=l.permit_id
          JOIN site_private.s49_native_runs r ON r.id=p.run_id WHERE r.closed_at IS NULL AND p.revoked_at IS NULL AND l.expires_at>clock_timestamp()),
        'generations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
        'sessions',(SELECT count(*) FROM auth.sessions),
        'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens WHERE revoked IS DISTINCT FROM true),
        'activeLogins',(SELECT count(*) FROM pg_roles WHERE rolname IN (${roles},'ecv_s3_internal_api_login') AND rolcanlogin),
        'activeConnections',(SELECT count(*) FROM pg_stat_activity WHERE usename IN (${roles},'ecv_s3_internal_api_login',
          'supabase_storage_admin','supabase_auth_admin') AND pid<>pg_backend_pid()),
        'rpcs',(SELECT count(*) FROM unnest(ARRAY[${checkFunctions}]) f WHERE has_function_privilege('authenticated',f,'EXECUTE'))
          +(SELECT count(*) FROM unnest(ARRAY[${checkVerifierFunctions}]) f WHERE has_function_privilege('ecv_s49_verifier_login',f,'EXECUTE')),
        'storagePolicyExecute',has_function_privilege('authenticated','s49_storage_gate.allow_object(text,text,text,boolean)','EXECUTE'),
        'storageServiceAccess',pg_has_role('supabase_storage_admin','${s49StorageServiceRole}','SET')
          OR has_schema_privilege('${s49StorageServiceRole}','storage','USAGE')
          OR has_any_column_privilege('${s49StorageServiceRole}','storage.buckets','SELECT,INSERT,UPDATE')
          OR has_any_column_privilege('${s49StorageServiceRole}','storage.objects','SELECT,INSERT,UPDATE')
          OR has_function_privilege('${s49StorageServiceRole}','s49_storage_gate.allow_registry_create(text,text,text)','EXECUTE')
          OR has_function_privilege('${s49StorageServiceRole}','s49_storage_gate.attest_registry_insert(text,text,text,text)','EXECUTE')
          OR has_function_privilege('${s49StorageServiceRole}','s49_storage_gate.allow_bucket_settings(text,boolean)','EXECUTE'));`);
      assert.deepEqual(check,{closed:true,runs:0,scopes:0,contexts:0,grants:0,permits:0,leases:0,generations:0,sessions:0,
        refreshTokens:0,activeLogins:0,activeConnections:0,rpcs:0,storagePolicyExecute:false,storageServiceAccess:false});
      return check;
    },
  };
}
