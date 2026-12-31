// Offline generator. The operator supplies a single transaction, the direction
// acknowledgement and an independently checked router variant. Never connect here.
import { createHash } from 'node:crypto';
import { TARGET } from '../../lib/config.ts';
import { install, rollback } from './install.mjs';

const sqlDigest = {
  up: '732bdac89f323f48f2cb6324e1cda1d543ee87fe56f940c3f64cf2d28dd9fac4',
  down: 'a06503c72ff1fca60dab919079b06fca372fc140f3e4d145b951055f92932159',
};
const routes = {
  original: [
    '89661cac67287ce8974e7bb4dea604de2e42c9aa8db13f96efdc2a3fa290d342',
    '48fbcf8013c59957f1bcee67c92305812ba96feb3255bf67699fb67240365bcd',
  ],
  members: [
    '1da3d5ad52e4391bff8e8446bd859a61628f7305d85b853c5a002c7339aec214',
    '5d386010752892b745ffb39044861180cfe66105f73e85ba20d18a202ebc7bf8',
  ],
};
const projection = 'f6c1e7a08757ec7d3ceb4eed7113cb3a4c9d60186e0fcdeb1b1621599c275210';
const listener = '4b515b45f60afa8f0f16459ce57397b3ad64d8caf9828e88aaae00be8f3183a3';

function guard(hash, active, direction, phase) {
  return `SET LOCAL search_path=pg_catalog;
DO $gate$
BEGIN
 IF current_user <> session_user OR current_user <> 'postgres' OR current_database() <> 'postgres'
 OR current_setting('server_version_num') <> '170012'
 OR current_setting('ecv.contact_release',true) IS DISTINCT FROM 'confirmed-email-v1-${direction}'
 OR (SELECT count(*) FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
       AND granted AND mode='ExclusiveLock' AND objsubid=2
       AND (classid::int,objid::int) IN ((237,1),(3303,5)))<>2
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
    AND retired_at IS NULL AND project_ref='${TARGET}')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure
    AND proowner='ecv_product_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${hash}')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure
    AND proowner='ecv_product_writer'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=""']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${projection}')
 OR NOT has_function_privilege('ecv_product_request','cv_recruit.run(jsonb)','EXECUTE')
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
    AND has_function_privilege(oid,'cv_recruit.run(jsonb)','EXECUTE'))
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_writer' AND NOT rolcanlogin
    AND NOT rolsuper AND NOT rolbypassrls)
 OR pg_has_role(current_user,'ecv_product_writer','SET')
 OR pg_has_role(current_user,'ecv_product_writer','USAGE')
 OR EXISTS(SELECT FROM pg_auth_members WHERE member='postgres'::regrole AND roleid='ecv_product_writer'::regrole
    AND (grantor='postgres'::regrole OR set_option OR inherit_option))
 OR has_schema_privilege('ecv_product_writer','cv_recruit','CREATE')
 OR NOT has_table_privilege(current_user,'auth.users','SELECT')
 THEN RAISE EXCEPTION 'CONTACT_${phase}_GUARD'; END IF;
 IF to_regnamespace('cv_contact_candidate') IS NULL THEN
  IF ${active || phase === 'POST'} OR NOT has_table_privilege(current_user,'auth.users','TRIGGER')
    OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='contact_address_changed')
    THEN RAISE EXCEPTION 'CONTACT_LISTENER_GUARD'; END IF;
 ELSE
  IF NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='cv_contact_candidate' AND nspowner='postgres'::regrole)
   OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='contact_address_changed'
      AND tgenabled='O' AND NOT tgisinternal AND tgfoid='cv_contact_candidate.rotate()'::regprocedure
      AND encode(sha256(convert_to(pg_get_triggerdef(oid),'UTF8')),'hex')='${listener}')
   OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
      AND has_schema_privilege(oid,'cv_contact_candidate','USAGE'))
   OR has_schema_privilege('ecv_product_writer','cv_contact_candidate','USAGE') IS DISTINCT FROM ${active}
   THEN RAISE EXCEPTION 'CONTACT_${phase}_SCHEMA'; END IF;
  IF NOT ${active} AND (EXISTS(SELECT FROM cv_contact_candidate.choices WHERE enabled)
    OR EXISTS(SELECT FROM cv_contact_candidate.exchange WHERE selected IS NOT NULL OR visible_until IS NOT NULL
       OR directory_changed OR state IN ('waiting','agreed','chosen','confirming','shared')))
   THEN RAISE EXCEPTION 'CONTACT_NOT_RETIRED'; END IF;
 END IF;
END $gate$;
`;
}

// The preflight alone is suitable for BEGIN READ ONLY / ROLLBACK.
// Both locks must remain held through the release, not just during the probe.
export function contactPreflight(direction, variant) {
  if (!['up', 'down'].includes(direction)) throw Error('DIRECTION');
  if (!['original', 'members'].includes(variant)) throw Error('VARIANT');
  const up = direction === 'up';
  return `SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(237,1);
SELECT pg_advisory_xact_lock(3303,5);
` + guard(routes[variant][up ? 0 : 1], !up, direction, 'PRE');
}

export function contactRelease(direction, variant) {
  const preflight = contactPreflight(direction, variant);
  const up = direction === 'up';
  const source = up ? install() : rollback();
  // Reuse #272 verbatim between its isolated-only gate and transaction boundary.
  // The pinned envelope prevents a change in either boundary going unnoticed.
  if (createHash('sha256').update(source).digest('hex') !== sqlDigest[direction])
    throw Error('CONTACT_SOURCE_CHANGED');
  const start = source.indexOf('GRANT ecv_product_writer TO postgres');
  const end = source.lastIndexOf('COMMIT;');
  if (start < 0 || end <= start) throw Error('CONTACT_BODY');
  return preflight +
    source.slice(start, end) + guard(routes[variant][up ? 1 : 0], up, direction, 'POST');
}
