-- Optional, separately approved change for the observed Hosted baseline.
-- The renderer inserts these statements into overlay-01's transaction.
DO $platform_acl$
BEGIN
 IF NOT EXISTS (
   SELECT FROM pg_proc p JOIN pg_event_trigger e ON e.evtfoid=p.oid
   WHERE p.oid=to_regprocedure('public.rls_auto_enable()')
     AND p.prorettype='event_trigger'::regtype AND p.prosecdef AND p.proowner='postgres'::regrole
     AND e.evtname='ensure_rls' AND e.evtevent='ddl_command_end' AND e.evtenabled='O'
     AND e.evttags=ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO']::text[]
     AND (SELECT array_agg(a.grantee ORDER BY a.grantee) FROM aclexplode(p.proacl) a
            WHERE a.privilege_type='EXECUTE' AND NOT a.is_grantable)
         =(SELECT array_agg(a ORDER BY a) FROM unnest(ARRAY[
             0::oid,'anon'::regrole::oid,'authenticated'::regrole::oid,'postgres'::regrole::oid,
             'service_role'::regrole::oid]) AS q(a))
     AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a
                     WHERE a.grantor <> p.proowner OR a.is_grantable))
 THEN RAISE EXCEPTION 'UNEXPECTED_HOSTED_RLS_TRIGGER_ACL'; END IF;
END
$platform_acl$;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC;

-- Check the managed event trigger still enables RLS. The table never commits.
SAVEPOINT goal_c_rls_check;
CREATE TABLE public.goal_c_rls_check_78bdc1 (id integer);
DO $platform_rls$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_class WHERE oid='public.goal_c_rls_check_78bdc1'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'HOSTED_RLS_TRIGGER_DID_NOT_ENABLE_RLS'; END IF;
END
$platform_rls$;
ROLLBACK TO SAVEPOINT goal_c_rls_check;
RELEASE SAVEPOINT goal_c_rls_check;
