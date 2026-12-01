import assert from 'node:assert/strict';
import { replaceOnce, sha256 } from './inputs.mjs';

export const issuer = 'https://users.auth.example.invalid/auth/v1';
export const project = 'isolated-users';
export const apiLogin = 'ecv_s3_internal_api_login';
export const authLogin = 'supabase_auth_admin';
export const readFunctions = Object.freeze({
  get_my_site: '',
  read_introduction: 'uuid',
  read_resume_text: 'uuid,text',
  read_resume_text_operation: 'uuid,text,uuid,text,bigint',
  read_introduction_receipt: 'uuid,uuid,text,bigint',
});
export const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
const signatures = Object.entries(readFunctions).map(([name, types]) => `site_api.${name}(${types})`);

export const bootstrap = `
CREATE ROLE postgres LOGIN INHERIT CREATEROLE NOSUPERUSER BYPASSRLS;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE authenticator NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE supabase_auth_admin LOGIN CREATEROLE NOINHERIT NOBYPASSRLS;
GRANT authenticated TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE GRANTED BY supabase_admin;
GRANT CREATE ON DATABASE postgres TO postgres,supabase_auth_admin;
ALTER SCHEMA public OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO postgres WITH GRANT OPTION;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
ALTER ROLE supabase_auth_admin SET search_path=auth;`;

export const authAcl = `
SET ROLE supabase_auth_admin;
GRANT USAGE ON SCHEMA auth TO postgres;
GRANT SELECT(id,email_confirmed_at,banned_until,is_anonymous), REFERENCES(id) ON auth.users TO postgres;
GRANT SELECT(id,user_id,not_after) ON auth.sessions TO postgres;
RESET ROLE;`;

function definition(source, name) {
  const match = source.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION site_private[.]' + name + '[(][\\s\\S]*?\\$fn\\$;'));
  assert.ok(match, 'J1_A_BRIDGE_DEFINITION');
  return match[0];
}

export function localBridge(entries, scope = 'j1-a') {
  assert.ok(['j1-a', 'j1-b', 'j2-a', 'j2-b'].includes(scope), 'J1_A_BRIDGE_SCOPE');
  const oldProject = 'ecv-s33a-20261109-7dd22a81';
  const oldIssuer = 'http://127.0.0.1:56321/auth/v1';
  const identity = definition(entries[6].sql, 'auth_source_identity');
  const claims = definition(entries[4].sql, 'check_ticket_claims');
  return `BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('j1a.run') !~ '^${scope}-[0-9a-f]{16}$' OR inet_server_addr() IS NOT NULL
 OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
   AND project_ref=${literal(oldProject)} AND auth_issuer=${literal(oldIssuer)})
 OR EXISTS (SELECT FROM site_data.sites) OR EXISTS (SELECT FROM site_private.proof_generations)
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='site_private.auth_source_identity()'::regprocedure)
    IS DISTINCT FROM '${sha256(identity.split('$fn$')[1])}'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='site_private.check_ticket_claims(jsonb)'::regprocedure)
    IS DISTINCT FROM '${sha256(claims.split('$fn$')[1])}'
 THEN RAISE EXCEPTION 'J1_A_CLOSED_BRIDGE_SCOPE'; END IF;
END
$guard$;
ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_project_ref_check, DROP CONSTRAINT business_runtime_auth_issuer_check;
UPDATE site_private.business_runtime SET project_ref=${literal(project)},auth_issuer=${literal(issuer)};
ALTER TABLE site_private.business_runtime
 ADD CONSTRAINT business_runtime_project_ref_check CHECK(project_ref=${literal(project)}),
 ADD CONSTRAINT business_runtime_auth_issuer_check CHECK(auth_issuer=${literal(issuer)});
${replaceOnce(identity, oldIssuer, issuer)}
${replaceOnce(claims, oldProject, project).replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION')}
COMMIT;`;
}

export const openReadTransport = `BEGIN;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA site_api FROM PUBLIC,anon,authenticated,service_role,authenticator,${apiLogin};
GRANT EXECUTE ON FUNCTION ${signatures.join(',')} TO authenticated;
ALTER ROLE ${apiLogin} LOGIN;
COMMIT;`;

// Also works after a partial install. Both service logins are left NOLOGIN.
export const closeTransport = `BEGIN;
DO $close$
BEGIN
 IF to_regnamespace('site_api') IS NOT NULL THEN
  EXECUTE 'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA site_api FROM PUBLIC,anon,authenticated,service_role,authenticator';
 END IF;
 IF to_regprocedure('public.read_public_text(text,text)') IS NOT NULL THEN
  EXECUTE 'REVOKE EXECUTE ON FUNCTION public.read_public_text(text,text) FROM PUBLIC,anon,authenticated,service_role,authenticator';
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='${apiLogin}') THEN
  ALTER ROLE ${apiLogin} NOLOGIN;
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='ecv_s3_registration_login') THEN
  ALTER ROLE ecv_s3_registration_login NOLOGIN;
 END IF;
END
$close$;
COMMIT;`;

export function catalog(transport) {
  const expected = transport
    ? 'ARRAY[' + Object.keys(readFunctions).sort().map(literal).join(',') + ']::text[]'
    : 'ARRAY[]::text[]';
  return `WITH
  relations AS (
    SELECT c.* FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('site_data','site_private','site_api') AND c.relkind IN ('r','p')
  ), api AS (
    SELECT p.* FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_api'
  ), roles AS (
    SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role','${apiLogin}')
  ), data AS (
    SELECT count(*) AS n FROM (
      SELECT site_id FROM site_data.site_members UNION ALL SELECT id FROM site_data.sites
      UNION ALL SELECT site_id FROM site_data.draft_revisions
      UNION ALL SELECT site_id FROM site_data.published_snapshots
      UNION ALL SELECT site_id FROM site_private.resume_text_revisions
      UNION ALL SELECT site_id FROM site_private.resume_text_receipts
      UNION ALL SELECT auth_user_id FROM site_private.user_security_state
      UNION ALL SELECT auth_user_id FROM site_private.business_session_grants
      UNION ALL SELECT auth_user_id FROM site_private.registered_business_tickets
      UNION ALL SELECT auth_user_id FROM site_private.grant_proofs
      UNION ALL SELECT site_id FROM site_private.publication_outbox
      UNION ALL SELECT site_id FROM site_private.operation_requests
      UNION ALL SELECT site_id FROM site_private.site_audit_events
      UNION ALL SELECT site_id FROM site_private.text_publication_audit
    ) touched
  )
SELECT json_build_object(
 'scope', current_setting('j1a.run'),
 'target', inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AND current_setting('transaction_read_only')='on',
 'rls', (SELECT count(*) >= 25 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM relations),
 'noTableAccess', NOT EXISTS (SELECT FROM relations r CROSS JOIN roles who WHERE
   has_table_privilege(who.oid,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(who.oid,r.oid,'SELECT,INSERT,UPDATE,REFERENCES')),
 'closed', (
   (SELECT count(*)=1 AND bool_and(NOT enabled AND NOT proof_verifier_ready AND project_ref=${literal(project)}
      AND auth_issuer=${literal(issuer)}) FROM site_private.business_runtime)
   AND (SELECT count(*)=1 AND bool_and(NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
      FROM site_private.text_publication_runtime)
   AND (SELECT count(*)=1 AND bool_and(NOT enabled) FROM site_private.resume_text_runtime)
   AND NOT EXISTS (SELECT FROM site_private.proof_generations)
   AND NOT EXISTS (SELECT FROM site_private.business_proof_keys)),
 'hardChecks', EXISTS (SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass
    AND conname='business_runtime_proof_verifier_ready_check' AND convalidated AND pg_get_constraintdef(oid)='CHECK ((NOT proof_verifier_ready))')
   AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass
    AND convalidated AND pg_get_constraintdef(oid)='CHECK ((NOT enabled))'),
 'empty', (SELECT n=0 FROM data),
 'noOtherApiExec', NOT EXISTS (SELECT FROM api p CROSS JOIN roles who WHERE who.rolname<>'authenticated'
    AND has_function_privilege(who.oid,p.oid,'EXECUTE')),
 'readSignatures', (${signatures.map(value => `to_regprocedure(${literal(value)}) IS NOT NULL`).join(' AND ')}),
 'scopedApiExec', (SELECT coalesce(array_agg(p.proname::text ORDER BY p.proname::text),ARRAY[]::text[])
    FROM api p WHERE has_function_privilege('authenticated',p.oid,'EXECUTE'))=${expected},
 'noPublicTextExec', NOT EXISTS (SELECT FROM roles who WHERE
   has_function_privilege(who.oid,'public.read_public_text(text,text)','EXECUTE')),
 'roleEdges', pg_has_role('${apiLogin}','authenticated','SET') AND NOT pg_has_role('${apiLogin}','authenticated','USAGE')
   AND NOT pg_has_role('authenticated','ecv_s3_proof_registrar','MEMBER') AND NOT pg_has_role('${apiLogin}','ecv_s3_proof_registrar','MEMBER')
   AND NOT has_schema_privilege('authenticated','site_data','USAGE') AND NOT has_schema_privilege('authenticated','site_private','USAGE')
   AND has_schema_privilege('authenticated','site_api','USAGE'),
 'logins', (SELECT count(*)=2 AND bool_and(NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
   AND rolcanlogin=(rolname='${apiLogin}' AND ${transport})) FROM pg_roles
   WHERE rolname IN ('${apiLogin}','ecv_s3_registration_login'))
);`;
}
