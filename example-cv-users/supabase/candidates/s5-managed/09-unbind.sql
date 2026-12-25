-- After 03-stop. No recipient, clock window or live session is needed.
-- Scope the cleanup to the exact pair and epoch that 08 created. Never
-- remove a replacement signing slot or invalidate another generation.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='20s';
DO $stop$
DECLARE
 a uuid:=nullif(current_setting('ecv.s5_uid_a',true),'')::uuid;
 b uuid:=nullif(current_setting('ecv.s5_uid_b',true),'')::uuid;
 bound_at timestamptz; binding_xid xid; live boolean;
BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-binding'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR a IS NULL OR b IS NULL OR a=b
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 LOCK TABLE cv_product_gate.signing_key,cv_s5_gate.pilot IN SHARE ROW EXCLUSIVE MODE;
 IF NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
      AND project_ref=current_setting('ecv.s5_project',true)
      AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
      AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1' FOR UPDATE)
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled AND closes_at IS NULL FOR UPDATE)
 THEN RAISE insufficient_privilege; END IF;

 SELECT p.starts_at,p.xmin,p.enabled INTO bound_at,binding_xid,live FROM cv_s5_gate.pilot p
   WHERE p.singleton AND p.uid_a=a AND p.uid_b=b FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF live THEN
   UPDATE cv_s5_gate.pilot SET enabled=false WHERE singleton AND uid_a=a AND uid_b=b;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   UPDATE cv_product_private.sessions SET revoked_at=clock_timestamp()
    WHERE uid IN (a,b) AND revoked_at IS NULL AND started>=bound_at
      AND global_epoch=(extract(epoch FROM bound_at)*1000000)::bigint;
   UPDATE cv_product_private.runtime r SET enabled=false
     WHERE r.singleton AND r.enabled AND r.enabled_since=bound_at AND r.xmin=binding_xid;
   DELETE FROM cv_product_gate.signing_key k WHERE k.singleton AND k.xmin=binding_xid;
 END IF;
 IF EXISTS(SELECT FROM cv_s5_gate.pilot WHERE singleton AND enabled)
 THEN RAISE insufficient_privilege; END IF;
END $stop$;
-- False on any line means incomplete cleanup. Investigate independently,
-- never retry a write into a slot owned by another transaction.
SELECT NOT EXISTS(SELECT FROM cv_s5_gate.pilot WHERE enabled) AS pilot_closed,
 EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled) AS text_closed,
 EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled AND closes_at IS NULL) AS release_closed,
 NOT EXISTS(SELECT FROM cv_product_gate.signing_key) AS slot_empty,
 NOT EXISTS(SELECT FROM cv_product_private.sessions s JOIN cv_s5_gate.pilot p ON s.uid IN (p.uid_a,p.uid_b)
   WHERE s.started>=p.starts_at AND s.revoked_at IS NULL) AS no_active_product_sessions;
COMMIT;
