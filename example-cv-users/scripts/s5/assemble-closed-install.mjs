// Build from the checked-out candidates. The caller supplies non-secret,
// independently verified environment pins. This module does not connect.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const isolate='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450';
const sha256=value=>createHash('sha256').update(value).digest('hex');

export function installationSources(){
  return ['01-managed-release.sql','02-managed-gate.sql'].map(name=>{
    const raw=readFileSync(resolve('supabase/candidates/s5-managed',name),'utf8');
    const sql=raw.replace(/^BEGIN;$/m,'').replace(/COMMIT;\s*$/,'');
    if(!/^(?:--[^\n]*\n)*BEGIN;\n/.test(raw)||!/^COMMIT;\s*$/m.test(raw)
      ||/^(?:BEGIN|COMMIT|END TRANSACTION|ROLLBACK|ABORT|START TRANSACTION)\s*;/im.test(sql)
      ||!sql.includes('DO $guard$')||!sql.includes('pg_stat_ssl')||!sql.includes(isolate))
      throw Error('Unexpected S5 transaction structure: '+name);
    return {name,sha256:sha256(raw),sql};
  });
}

export function assembleClosedInstall({project,actorHash}){
  if(typeof project!=='string'||!/^[a-z0-9]{20}$/.test(project)||sha256(project)!==isolate
      ||typeof actorHash!=='string'||!/^[a-f0-9]{64}$/.test(actorHash))throw Error('Invalid S5 installation pins');
  const [release,gate]=installationSources();
  return `BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SET LOCAL ecv.s5_target='isolated-managed-release-closed';
SET LOCAL ecv.s5_project='${project}';
SET LOCAL ecv.s5_actor_sha256='${actorHash}';
DO $s5_install$
BEGIN
 IF session_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=session_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled
      AND project_ref=current_setting('ecv.s5_project')
      AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='${isolate}'
      AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256'))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_gate.dispatch(text,text)')
       AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
 THEN RAISE EXCEPTION 'S5_INSTALL_TARGET_MISMATCH' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 IF to_regclass('cv_product_private.s5_runtime') IS NOT NULL OR to_regnamespace('cv_s5_gate') IS NOT NULL
    OR to_regrole('ecv_s5_public_reader') IS NOT NULL
    OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('ecv_product_request','ecv_product_writer')
       AND (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolinherit
         OR r.rolreplication OR pg_has_role(current_user,r.oid,'SET') OR pg_has_role(current_user,r.oid,'USAGE')))
    OR (SELECT count(*) FROM pg_auth_members m WHERE m.member=current_user::regrole
       AND m.roleid IN ('ecv_product_writer'::regrole,'ecv_product_request'::regrole))<>2
    OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=current_user::regrole
       AND m.roleid IN ('ecv_product_writer'::regrole,'ecv_product_request'::regrole)
       AND (m.grantor<>'supabase_admin'::regrole OR NOT m.admin_option OR m.set_option OR m.inherit_option))
 THEN RAISE EXCEPTION 'S5_INSTALL_ROLE_MISMATCH' USING ERRCODE='42501'; END IF;
END $s5_install$;
CREATE ROLE ecv_s5_public_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT ecv_product_writer,ecv_product_request,ecv_s5_public_reader TO postgres
 WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
DO $s5_grants$
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE member='postgres'::regrole AND grantor='postgres'::regrole
   AND roleid IN ('ecv_product_writer'::regrole,'ecv_product_request'::regrole,'ecv_s5_public_reader'::regrole)
   AND NOT admin_option AND NOT inherit_option AND set_option)<>3
 THEN RAISE insufficient_privilege; END IF;
END $s5_grants$;
-- ${release.name} sha256=${release.sha256}
${release.sql}
-- ${gate.name} sha256=${gate.sha256}
${gate.sql}
REVOKE ecv_product_writer,ecv_product_request,ecv_s5_public_reader FROM postgres GRANTED BY postgres RESTRICT;
DO $s5_closed$
DECLARE r oid;
BEGIN
 FOREACH r IN ARRAY ARRAY['ecv_product_writer'::regrole,'ecv_product_request'::regrole,'ecv_s5_public_reader'::regrole] LOOP
  IF pg_has_role(current_user,r,'SET') OR pg_has_role(current_user,r,'USAGE')
      OR NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid=r
        AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
      OR (SELECT count(*) FROM pg_auth_members WHERE member=current_user::regrole AND roleid=r)<>1
      OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) as c(role_name)
        WHERE pg_has_role(c.role_name,r,'SET') OR pg_has_role(c.role_name,r,'USAGE'))
  THEN RAISE EXCEPTION 'S5_INSTALL_GRANT_CLEANUP_FAILED' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled AND closes_at IS NULL)
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR has_schema_privilege('ecv_s5_public_reader','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_s5_public_reader','cv_product_api','CREATE')
    OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
    OR (SELECT count(*) FROM pg_class WHERE relnamespace='cv_product_private'::regnamespace AND relkind='r'
       AND relname IN ('s5_runtime','s5_addresses','s5_events','s5_reviews','s5_appearances')
       AND relrowsecurity AND relforcerowsecurity)<>5
 THEN RAISE EXCEPTION 'S5_INSTALL_CLOSED_CHECK_FAILED' USING ERRCODE='42501'; END IF;
END $s5_closed$;
COMMIT;
`;
}
