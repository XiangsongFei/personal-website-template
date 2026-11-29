import assert from 'node:assert/strict';

// Synthetic rows exist only in this rolled-back closed-catalog transaction.
export function reviewAuthVisibility(sql){
  const active='00000000-0000-4000-8100-000000000001';
  const expired='00000000-0000-4000-8100-000000000002';
  const uid='00000000-0000-4000-8200-000000000001';
  const other='00000000-0000-4000-8200-000000000002';
  const signature='site_private.s49_live_auth_session(uuid,uuid)';
  const original=JSON.parse(sql(`SELECT json_build_object(
    'authRls',(SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('auth.users'::regclass,'auth.sessions'::regclass)),
    'authPolicies',(SELECT count(*) FROM pg_policy WHERE polrelid IN ('auth.users'::regclass,'auth.sessions'::regclass)),
    'trustedOwner',(SELECT prosecdef AND proowner='postgres'::regrole FROM pg_proc WHERE oid='${signature}'::regprocedure),
    'browserExecute',has_function_privilege('authenticated','${signature}','EXECUTE'),
    'anonymousExecute',has_function_privilege('anon','${signature}','EXECUTE'),
    'directSessionRead',has_column_privilege('ecv_s49_owner_repository','auth.sessions','id','SELECT'),
    'directAccountRead',has_column_privilege('ecv_s49_owner_repository','auth.users','id','SELECT'));`));
  assert.deepEqual(original,{authRls:true,authPolicies:0,trustedOwner:true,browserExecute:false,anonymousExecute:false,
    directSessionRead:false,directAccountRead:false});

  const checked=JSON.parse(sql(`BEGIN;
    INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous)
      VALUES('${uid}','s49-visibility-review@example.invalid',clock_timestamp(),false);
    INSERT INTO auth.sessions(id,user_id,created_at,not_after)
      VALUES('${active}','${uid}',clock_timestamp(),clock_timestamp()+interval '10 minutes'),
            ('${expired}','${uid}',clock_timestamp()-interval '20 minutes',clock_timestamp()-interval '1 minute');
    -- Reproduce the original candidate's column-only grants inside the rollback.
    GRANT USAGE ON SCHEMA auth,s49_bootstrap TO ecv_s49_owner_repository;
    GRANT SELECT (id,user_id,not_after) ON auth.sessions TO ecv_s49_owner_repository;
    GRANT SELECT (id,email_confirmed_at,banned_until,is_anonymous) ON auth.users TO ecv_s49_owner_repository;
    CREATE FUNCTION s49_bootstrap.review_auth_visibility() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER SET search_path='' AS $review$
      SELECT json_build_object(
        'legacySessionRows',(SELECT count(*) FROM auth.sessions WHERE id='${active}'),
        'legacyUserRows',(SELECT count(*) FROM auth.users WHERE id='${uid}'),
        'active',site_private.s49_live_auth_session('${uid}','${active}'),
        'expired',site_private.s49_live_auth_session('${uid}','${expired}'),
        'wrongAccount',site_private.s49_live_auth_session('${other}','${active}'));
    $review$;
    ALTER FUNCTION s49_bootstrap.review_auth_visibility() OWNER TO ecv_s49_owner_repository;
    REVOKE ALL ON FUNCTION s49_bootstrap.review_auth_visibility() FROM PUBLIC;
    GRANT USAGE ON SCHEMA s49_bootstrap TO authenticated;
    GRANT EXECUTE ON FUNCTION s49_bootstrap.review_auth_visibility() TO authenticated;
    SET LOCAL SESSION AUTHORIZATION ecv_s3_internal_api_login;
    SET LOCAL ROLE authenticated;
    SELECT s49_bootstrap.review_auth_visibility();
    ROLLBACK;`));
  assert.deepEqual(checked,{legacySessionRows:0,legacyUserRows:0,active:true,expired:false,wrongAccount:false});
  assert.equal(sql(`SELECT NOT EXISTS(SELECT FROM auth.users) AND NOT EXISTS(SELECT FROM auth.sessions)
     AND NOT has_column_privilege('ecv_s49_owner_repository','auth.sessions','id','SELECT')
     AND NOT has_schema_privilege('authenticated','s49_bootstrap','USAGE');`),'t');
  return {...original,...checked,fixturesRolledBack:true};
}
