-- One-shot binding. Run ONLY for the approved synthetic pair after 07.
-- No general draft ACL changes. The only returned field is a ciphertext
-- encrypted to the operator's fresh in-memory OpenPGP recipient.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='15s';
DO $binding$
DECLARE
 a uuid:=nullif(current_setting('ecv.s5_uid_a',true),'')::uuid;
 b uuid:=nullif(current_setting('ecv.s5_uid_b',true),'')::uuid;
 cutoff timestamptz:=nullif(current_setting('ecv.s5_deadline',true),'')::timestamptz;
 started timestamptz;
 recipient text:=current_setting('ecv.s5_ephemeral_pgp',true);
BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-binding'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR a IS NULL OR b IS NULL OR a=b OR cutoff IS NULL OR NOT isfinite(cutoff)
    OR recipient IS NULL OR octet_length(recipient)>8192
    OR recipient NOT LIKE '-----BEGIN PGP PUBLIC KEY BLOCK-----%'
    OR btrim(recipient,E' \n\r\t') NOT LIKE '%-----END PGP PUBLIC KEY BLOCK-----'
 THEN RAISE insufficient_privilege; END IF;

 PERFORM pg_advisory_xact_lock(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 LOCK TABLE cv_product_gate.signing_key,cv_s5_gate.pilot IN SHARE ROW EXCLUSIVE MODE;
 IF NOT EXISTS(SELECT FROM cv_product_private.runtime r
     JOIN pg_trigger t ON t.tgrelid='auth.users'::regclass AND t.tgname='ecv_owner_credential_changed'
     WHERE r.singleton AND NOT r.enabled AND r.activated_at IS NOT NULL AND r.retired_at IS NULL
       AND t.tgenabled='O' AND NOT t.tgisinternal AND pg_get_triggerdef(t.oid)=r.trigger_definition
       AND t.tgfoid='cv_product_private.record_credential_change()'::regprocedure
       AND r.project_ref=current_setting('ecv.s5_project',true)
       AND encode(sha256(convert_to(r.project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
       AND r.auth_issuer='https://'||r.project_ref||'.supabase.co/auth/v1' FOR UPDATE OF r)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_gate.dispatch(text,text)')
       AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_dispatch_sha256',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_s5_gate.draft(text,text)')
       AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_public_reader')
       AND (pg_has_role(current_user,oid,'SET') OR pg_has_role(current_user,oid,'USAGE')))
 THEN RAISE insufficient_privilege; END IF;

 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled
       AND opened_at IS NULL AND closes_at IS NULL FOR UPDATE)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled FOR SHARE)
    OR EXISTS(SELECT FROM cv_s5_gate.pilot)
    OR EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR EXISTS(SELECT FROM cv_product_private.sessions WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM cv_product_private.workspaces WHERE owner_id IN (a,b))
    OR EXISTS(SELECT FROM cv_product_private.accounts WHERE uid IN (a,b))
    OR EXISTS(SELECT FROM auth.sessions WHERE user_id IN (a,b))
    OR has_schema_privilege('authenticated','cv_product_gate','USAGE')
    OR has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.ecv_s5_draft_v1(text,text)','EXECUTE')
    OR has_function_privilege('anon','public.ecv_s5_draft_v1(text,text)','EXECUTE')
 THEN RAISE insufficient_privilege; END IF;

 IF (SELECT count(DISTINCT email) FROM auth.users WHERE id IN (a,b)
      AND email COLLATE "C" ~ '^s5pilot-[0-9a-f]{24}@example\.invalid$'
      AND role='authenticated' AND deleted_at IS NULL AND is_anonymous IS FALSE
      AND email_confirmed_at IS NOT NULL AND email_confirmed_at<=clock_timestamp()
      AND (banned_until IS NULL OR banned_until<=clock_timestamp())
      AND created_at BETWEEN cutoff-interval '12 hours' AND clock_timestamp())<>2
 THEN RAISE insufficient_privilege; END IF;
 -- Validate encryption before changing any gate. The private key is never sent.
 PERFORM extensions.pgp_pub_encrypt('S5 recipient check',extensions.dearmor(recipient));
 started:=clock_timestamp();
 UPDATE cv_product_private.runtime SET enabled=true WHERE singleton AND NOT enabled;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 -- Use the exact epoch recorded by the native runtime fence. All three rows
 -- get the same transaction ID, allowing 09 to reject another owner's slot.
 SELECT enabled_since INTO STRICT started FROM cv_product_private.runtime
   WHERE singleton AND enabled AND enabled_since>=started;
 IF started+interval '80 minutes'>cutoff OR cutoff>started+interval '12 hours'
 THEN RAISE invalid_parameter_value; END IF;
 INSERT INTO cv_s5_gate.pilot(singleton,uid_a,uid_b,starts_at,ends_at,enabled)
   VALUES(true,a,b,started,started+interval '80 minutes',true);
END $binding$;
INSERT INTO cv_product_gate.signing_key(singleton,secret)
 VALUES(true,encode(extensions.gen_random_bytes(32),'hex'))
 RETURNING encode(extensions.pgp_pub_encrypt(secret,extensions.dearmor(current_setting('ecv.s5_ephemeral_pgp'))),'hex') AS sealed;
COMMIT;
