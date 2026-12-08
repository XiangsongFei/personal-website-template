import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const frozenPath = new URL('../../supabase/candidates/goal-c/39-closed-owner-private-workspace.sql', import.meta.url);
const frozenHash = 'e8af4ad84e41568e5f2bd2574abaabc1f019a8ca33745fd0bf3e1205dba15645';

export function workspaceCandidate() {
  const frozen = readFileSync(frozenPath);
  assert.equal(createHash('sha256').update(frozen).digest('hex'), frozenHash);
  const source = frozen.toString();
  const workspace = source.match(/CREATE FUNCTION site_api\.prepare_owner_workspace\(\)[\s\S]*?^\$workspace\$;/m)?.[0];
  assert.ok(workspace);
  const oldRole = "session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'";
  assert.equal(workspace.split(oldRole).length, 2);
  const definition = workspace.replace('site_api.prepare_owner_workspace()', 'goal_c_r3_api.prepare_owner_workspace()')
    .replace(oldRole, "session_user<>'goal_c_r3_probe_api' OR current_setting('role',true) IS DISTINCT FROM 'goal_c_r3_probe_request'");
  return `BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $workspace_baseline$
BEGIN
  IF current_database() <> 'postgres' OR session_user <> 'postgres' OR current_user <> session_user
    OR current_setting('server_version_num') <> '170012'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime
        WHERE singleton AND project_ref = 'vellypyadcxkvqftsbrg'
          AND auth_issuer = 'https://vellypyadcxkvqftsbrg.supabase.co/auth/v1')
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid = to_regprocedure('site_api.get_my_site()')
        AND proowner = 'ecv_s3_command_writer'::regrole AND prosecdef AND proconfig = ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex') = '4b842a6e004ea5ba234f2f7a1a17aeeae47171126bf5cd0e6a1a13fa2bc536db')
    OR EXISTS (SELECT FROM unnest(ARRAY[
        'site_data.sites', 'site_data.site_members', 'site_data.site_publications', 'site_data.site_locales',
        'site_data.section_state', 'site_data.intro_entries', 'site_data.intro_translations',
        'site_private.operation_requests', 'site_data.draft_revisions', 'site_private.site_audit_events']) AS target(name)
      LEFT JOIN pg_class c ON c.oid = to_regclass(target.name)
      WHERE NOT coalesce(c.relrowsecurity AND c.relforcerowsecurity
        AND has_table_privilege('ecv_s3_command_writer', c.oid, 'INSERT'), false))
    OR EXISTS (SELECT FROM pg_auth_members WHERE roleid = 'ecv_s3_command_writer'::regrole
      AND member = 'postgres'::regrole AND (grantor <> 10 OR NOT admin_option OR inherit_option OR set_option))
  THEN RAISE EXCEPTION 'S3_R3_WORKSPACE_BASELINE_CHANGED'; END IF;
END;
$workspace_baseline$;

GRANT ecv_s3_command_writer TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT USAGE, CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_command_writer;
SET LOCAL ROLE ecv_s3_command_writer;
${definition}
REVOKE ALL ON FUNCTION goal_c_r3_api.prepare_owner_workspace() FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.prepare_owner_workspace() TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE USAGE, CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_command_writer;
REVOKE ecv_s3_command_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(workspaceCandidate());
}
