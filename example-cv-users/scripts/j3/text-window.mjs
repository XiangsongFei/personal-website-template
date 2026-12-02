import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {issuer,literal,project} from '../j1-a/sql.mjs';
import {s47Functions} from '../s47/full-text.mjs';

export const textRpcSignatures=Object.freeze([
  'site_api.get_my_site()','site_api.read_introduction(uuid)','site_api.apply_business_grant(jsonb)',
  'site_api.save_text_draft(uuid,jsonb,text)','site_api.read_text_publication_operation(uuid,text,jsonb,text)',
  ...s47Functions,
]);
const callerRoles=['anon','authenticated','authenticator','service_role','ecv_s3_internal_api_login'];
const loginRoles=['postgres','supabase_auth_admin','ecv_s3_internal_api_login','ecv_s3_registration_login'];
const businessLatch='business_runtime_proof_verifier_ready_check';
const textLatch='resume_text_runtime_enabled_check';
const names=items=>items.map(literal).join(',');
const signatureOids=textRpcSignatures.map(name=>literal(name)+'::regprocedure').join(',');
const sqlUuid=id=>{
  assert.ok(uuid(id),'J3_WINDOW_UUID');
  return literal(id)+'::uuid';
};

export function j3TargetFence({run,identity}){
  assert.match(run,/^j3-[a-f0-9]{16}$/,'J3_WINDOW_RUN');
  assert.match(identity,/^[a-f0-9]{64}$/,'J3_WINDOW_CLUSTER');
  const root='/private/tmp/ecv-'+run;
  return `SET LOCAL search_path=pg_catalog;
DO $target$ BEGIN
  IF current_user<>'supabase_admin' OR session_user IS DISTINCT FROM current_user
    OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('port')<>'55473'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
    OR current_setting('data_directory') IS DISTINCT FROM ${literal(root+'/pg')}
    OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(root+'/pgsock')}
    OR (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex')
        FROM pg_control_system()) IS DISTINCT FROM ${literal(identity)}
  THEN RAISE EXCEPTION 'J3_WINDOW_TARGET_DRIFT' USING ERRCODE='42501'; END IF;
END $target$;`;
}
const allRuntimeClosed=`
  EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime
    WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)`;
const regularExec=`
  SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY[${names(callerRoles)}]) AS caller(role_name)
  WHERE p.pronamespace='site_api'::regnamespace AND has_function_privilege(caller.role_name,p.oid,'EXECUTE')`;
const publicTextCallable=`
  SELECT FROM unnest(ARRAY[${names(callerRoles)}]) AS caller(role_name)
  WHERE has_function_privilege(caller.role_name,'public.read_public_text(text,text)','EXECUTE')`;

function transaction(target,sql){
  return `BEGIN;
${j3TargetFence(target)}
SELECT pg_advisory_xact_lock(3303,5);
${sql}
COMMIT;`;
}
function closedCheck(requireAcl){
  return `DO $closed$ BEGIN
  IF NOT (${allRuntimeClosed}) OR to_regclass('storage.objects') IS NOT NULL
    OR EXISTS(${publicTextCallable})
    OR EXISTS(${regularExec}${requireAcl?` AND (caller.role_name<>'authenticated'
      OR p.oid NOT IN (${signatureOids}))`:''})
    ${requireAcl?`OR EXISTS(SELECT FROM unnest(ARRAY[${signatureOids}]) AS f(oid)
      WHERE NOT has_function_privilege('authenticated',f.oid,'EXECUTE'))`:''}
  THEN RAISE EXCEPTION 'J3_WINDOW_CLOSED_SCOPE' USING ERRCODE='42501'; END IF;
END $closed$;`;
}

// Used after the isolated site/bootstrap phase has closed and revoked its RPCs.
export function exposeTextTransport(target){
  return transaction(target,`${closedCheck(false)}
GRANT USAGE ON SCHEMA site_api TO authenticated;
GRANT EXECUTE ON FUNCTION ${textRpcSignatures.join(',')} TO authenticated;
ALTER ROLE ecv_s3_internal_api_login LOGIN;
${closedCheck(true)}`);
}

export function openTextWindow(target,{owners,generation,deadlineEpochSeconds}){
  assert.ok(Array.isArray(owners)&&owners.length===2,'J3_WINDOW_OWNERS');
  assert.equal(generation,'native-'+target.run,'J3_WINDOW_GENERATION');
  assert.ok(Number.isSafeInteger(deadlineEpochSeconds)&&deadlineEpochSeconds>0,'J3_WINDOW_TIME');
  for(const key of ['uid','sid','site','grant','proof'])
    assert.equal(new Set(owners.map(row=>row[key])).size,2,'J3_WINDOW_DISTINCT_'+key.toUpperCase());
  const ids=owners.map(({uid,sid,site,grant,proof})=>'('+[uid,sid,site,grant,proof].map(sqlUuid).join(',')+')');
  const deadline='to_timestamp('+deadlineEpochSeconds+')';
  return transaction(target,`${closedCheck(true)}
DO $owners$ BEGIN
  IF ${deadline}<=clock_timestamp() OR ${deadline}>clock_timestamp()+interval '18 minutes'
    OR (SELECT count(*) FROM site_data.sites)<>2
    OR (SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL)<>2
    OR (SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL)<>1
    OR (SELECT count(*) FROM (VALUES ${ids.join(',')}) AS expected(uid,sid,site,grant_id,proof_id)
       JOIN auth.users u ON u.id=expected.uid
       JOIN auth.sessions s ON (s.id,s.user_id)=(expected.sid,u.id)
       JOIN site_data.sites site ON (site.id,site.owner_auth_user_id)=(expected.site,u.id)
       JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(site.id,u.id)
       JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(expected.grant_id,u.id,s.id)
       JOIN site_private.user_security_state state ON (state.auth_user_id,state.security_epoch)=(u.id,g.security_epoch)
       JOIN site_private.grant_proofs p ON (p.proof_id,p.auth_user_id,p.auth_session_id,p.security_epoch)=
          (expected.proof_id,u.id,s.id,g.security_epoch)
       JOIN site_private.proof_generations gen ON gen.key_id=p.key_id
       WHERE u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
         AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
         AND (s.not_after IS NULL OR s.not_after>=${deadline})
         AND site.deleted_at IS NULL AND site.status='active' AND m.role='owner' AND m.state='active'
         AND g.purpose='business' AND g.revoked_at IS NULL AND g.last_renewed_at<=clock_timestamp()
         AND least(g.expires_at,g.absolute_expires_at)>=${deadline}
         AND g.issuer_version='r3-ticket-v1:'||gen.key_id
         AND state.business_enabled AND NOT state.security_hold AND state.hold_reason='none'
         AND p.action='issue' AND p.consumed_at IS NOT NULL AND p.project_ref=${literal(project)}
         AND p.grant_result->>'grant_id'=g.id::text
         AND gen.key_id=${literal(generation)} AND gen.revoked_at IS NULL
         AND gen.not_before<=clock_timestamp() AND gen.verify_until>=${deadline})<>2
  THEN RAISE EXCEPTION 'J3_WINDOW_QUALIFICATION' USING ERRCODE='42501'; END IF;
END $owners$;
ALTER TABLE site_private.business_runtime DROP CONSTRAINT ${businessLatch};
ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT ${textLatch};
UPDATE site_private.business_runtime SET enabled=true,proof_verifier_ready=true WHERE singleton;
UPDATE site_private.resume_text_runtime SET enabled=true WHERE singleton;
UPDATE site_private.text_publication_runtime SET write_enabled=true WHERE singleton;`);
}

export function closeTextWindow(target){
  return transaction(target,`
UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false WHERE singleton;
UPDATE site_private.resume_text_runtime SET enabled=false WHERE singleton;
UPDATE site_private.text_publication_runtime SET write_enabled=false,public_read_enabled=false,outbox_enabled=false WHERE singleton;
DO $latches$ BEGIN
  IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass AND conname=${literal(businessLatch)}) THEN
    ALTER TABLE site_private.business_runtime ADD CONSTRAINT ${businessLatch} CHECK(NOT proof_verifier_ready);
  END IF;
  IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass AND conname=${literal(textLatch)}) THEN
    ALTER TABLE site_private.resume_text_runtime ADD CONSTRAINT ${textLatch} CHECK(NOT enabled);
  END IF;
END $latches$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA site_api FROM PUBLIC,${callerRoles.join(',')};
REVOKE EXECUTE ON FUNCTION public.read_public_text(text,text) FROM PUBLIC,${callerRoles.join(',')};
REVOKE USAGE ON SCHEMA site_api FROM PUBLIC,${callerRoles.join(',')};
UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE revoked_at IS NULL;
UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
UPDATE site_private.user_security_state SET business_enabled=false,security_hold=true,hold_reason='administrative';
ALTER ROLE ecv_s3_internal_api_login NOLOGIN PASSWORD NULL;
ALTER ROLE ecv_s3_registration_login NOLOGIN PASSWORD NULL;
${closedCheck(false)}`);
}

// Run after the dedicated Worker, PostgREST and GoTrue children have drained.
export function clearTextSessions(target){
  return transaction(target,`${closedCheck(false)}
ALTER ROLE supabase_auth_admin NOLOGIN NOCREATEROLE PASSWORD NULL;
ALTER ROLE postgres NOLOGIN NOCREATEROLE PASSWORD NULL;
DO $drained$ BEGIN
  IF EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid())
  THEN RAISE EXCEPTION 'J3_WINDOW_AUTH_CHILDREN_NOT_DRAINED' USING ERRCODE='42501'; END IF;
END $drained$;
REVOKE CREATE ON DATABASE postgres FROM supabase_auth_admin,postgres;
DELETE FROM auth.refresh_tokens;
DELETE FROM auth.sessions;`);
}

export function observeClosedText(target){
  return `BEGIN READ ONLY;
${j3TargetFence(target)}
${closedCheck(false)}
SELECT json_build_object(
  'businessAndTextClosed',(${allRuntimeClosed}),
  'validatedLatches',(SELECT count(*) FROM pg_constraint WHERE convalidated
    AND (conrelid,conname) IN (('site_private.business_runtime'::regclass,${literal(businessLatch)}),
      ('site_private.resume_text_runtime'::regclass,${literal(textLatch)}))),
  'activeGrants',(SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL),
  'activeGenerations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
  'sessions',(SELECT count(*) FROM auth.sessions),
  'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
  'otherConnections',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()),
  'openLoginRoles',(SELECT count(*) FROM pg_roles WHERE rolname IN (${names(loginRoles)}) AND rolcanlogin),
  'textPublicCallable',(EXISTS(${publicTextCallable})),
  'rpcExecuteGrants',(SELECT count(*) FROM (${regularExec.replace('SELECT FROM','SELECT 1 FROM')}) AS acl));
ROLLBACK;`;
}

// End-of-run checks use different causes and different synthetic subjects.
export function revokeJ3Subjects(target,{revoked,expired}){
  assert.notEqual(revoked.uid,expired.uid,'J3_REVOCATION_DISTINCT_OWNER');
  assert.notEqual(revoked.sid,expired.sid,'J3_REVOCATION_DISTINCT_SESSION');
  return transaction(target,`DO $revoke$ BEGIN
UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
  WHERE (id,auth_user_id,auth_session_id)=(${sqlUuid(revoked.grant)},${sqlUuid(revoked.uid)},${sqlUuid(revoked.sid)})
    AND revoked_at IS NULL AND expires_at>clock_timestamp()
    AND EXISTS(SELECT FROM auth.sessions WHERE (user_id,id)=(${sqlUuid(revoked.uid)},${sqlUuid(revoked.sid)})
      AND (not_after IS NULL OR not_after>clock_timestamp()));
IF NOT FOUND THEN RAISE EXCEPTION 'J3_REVOCATION_GOOD_GRANT_REQUIRED' USING ERRCODE='42501'; END IF;
UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second'
  WHERE (user_id,id)=(${sqlUuid(expired.uid)},${sqlUuid(expired.sid)})
    AND (not_after IS NULL OR not_after>clock_timestamp())
    AND EXISTS(SELECT FROM site_private.business_session_grants WHERE (id,auth_user_id,auth_session_id)=
      (${sqlUuid(expired.grant)},${sqlUuid(expired.uid)},${sqlUuid(expired.sid)})
      AND revoked_at IS NULL AND expires_at>clock_timestamp());
IF NOT FOUND THEN RAISE EXCEPTION 'J3_REVOCATION_GOOD_SESSION_REQUIRED' USING ERRCODE='42501'; END IF;
END $revoke$;`);
}

// The normal account logout must end its Auth Session before old authority is
// discarded. This does not create or extend a Session.
export function retireJ3BrowserSession(target,previous){
  return transaction(target,`DO $retire$ BEGIN
IF EXISTS(SELECT FROM auth.sessions WHERE id=${sqlUuid(previous.sid)})
  OR EXISTS(SELECT FROM auth.refresh_tokens WHERE session_id=${sqlUuid(previous.sid)} AND revoked IS DISTINCT FROM true)
  OR NOT EXISTS(SELECT FROM site_data.sites WHERE (id,owner_auth_user_id)=
    (${sqlUuid(previous.site)},${sqlUuid(previous.uid)}))
THEN RAISE EXCEPTION 'J3_BROWSER_OLD_SESSION_LIVE' USING ERRCODE='42501'; END IF;
UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
  WHERE (id,auth_user_id,auth_session_id)=(${sqlUuid(previous.grant)},${sqlUuid(previous.uid)},${sqlUuid(previous.sid)})
  AND revoked_at IS NULL;
END $retire$;`);
}

export function exposeJ3BrowserRegistrar(target,{uid,sid,site,generation,deadlineEpochSeconds}){
  assert.equal(generation,'native-'+target.run,'J3_BROWSER_GENERATION');
  assert.ok(Number.isSafeInteger(deadlineEpochSeconds)&&deadlineEpochSeconds>0,'J3_BROWSER_DEADLINE');
  const cutoff='to_timestamp('+deadlineEpochSeconds+')';
  return transaction(target,`DO $scope$ BEGIN
IF ${cutoff}<=clock_timestamp()
  OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND enabled AND proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  OR to_regclass('storage.objects') IS NOT NULL OR EXISTS(${publicTextCallable})
  OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_s3_registration_login'
    AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication)
  OR NOT EXISTS(SELECT FROM site_private.proof_generations WHERE key_id=${literal(generation)}
    AND revoked_at IS NULL AND not_before<=clock_timestamp() AND sign_until>clock_timestamp() AND verify_until>=${cutoff})
  OR NOT EXISTS(SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
    JOIN site_data.sites site ON site.owner_auth_user_id=u.id
    JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(site.id,u.id)
    WHERE (u.id,s.id,site.id)=(${sqlUuid(uid)},${sqlUuid(sid)},${sqlUuid(site)})
      AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
      AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
      AND (s.not_after IS NULL OR s.not_after>=${cutoff})
      AND site.status='active' AND site.deleted_at IS NULL AND m.role='owner' AND m.state='active')
  OR EXISTS(SELECT FROM site_private.business_session_grants WHERE auth_session_id=${sqlUuid(sid)})
THEN RAISE EXCEPTION 'J3_BROWSER_NEW_SESSION_SCOPE' USING ERRCODE='42501'; END IF;
END $scope$;
ALTER ROLE ecv_s3_registration_login LOGIN;`);
}

export function closeJ3BrowserRegistrar(target){
  return transaction(target,'ALTER ROLE ecv_s3_registration_login NOLOGIN;');
}
