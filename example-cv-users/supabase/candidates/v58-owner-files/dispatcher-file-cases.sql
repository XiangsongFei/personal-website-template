-- Formal candidate. Byte-for-byte V58 dispatcher plus five reviewed owner-file branches.
CREATE OR REPLACE FUNCTION cv_product_gate.dispatch(payload text, proof text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 envelope jsonb; args jsonb; expected bytea; issued timestamptz; observed timestamptz;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR payload IS NULL OR octet_length(payload)>525312 OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
 THEN RAISE insufficient_privilege; END IF;
 -- Serialize with key rotation and stop. Waits cannot extend the acceptance interval.
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 SELECT extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256')
   INTO expected FROM cv_product_gate.signing_key WHERE singleton;
 IF expected IS NULL OR sha256(expected) IS DISTINCT FROM sha256(decode(proof,'hex'))
 THEN RAISE insufficient_privilege; END IF;
 envelope:=payload::jsonb;
 args:=envelope->'args';
 IF envelope->'v' IS DISTINCT FROM '1'::jsonb
    OR envelope->>'project' IS DISTINCT FROM 'makwjnbubmrmopjhzror'
    OR envelope->'uid' IS DISTINCT FROM claims->'sub' OR envelope->'sid' IS DISTINCT FROM claims->'session_id'
    OR envelope->'iat' IS DISTINCT FROM claims->'iat' OR jsonb_typeof(args) IS DISTINCT FROM 'object'
    OR coalesce(envelope->>'at','') !~ '^[0-9]{10}$' OR envelope->>'nonce' IS NULL
 THEN RAISE insufficient_privilege; END IF;
 issued:=to_timestamp((envelope->>'at')::bigint);
 observed:=clock_timestamp();
 IF issued>observed+interval '5 seconds' OR issued<=observed-interval '30 seconds'
 THEN RAISE insufficient_privilege; END IF;
 DELETE FROM cv_product_gate.seen WHERE expires_at<=observed;
 INSERT INTO cv_product_gate.seen VALUES((envelope->>'nonce')::uuid,issued+interval '30 seconds')
   ON CONFLICT DO NOTHING;
 IF NOT FOUND OR issued<=clock_timestamp()-interval '30 seconds' THEN RAISE insufficient_privilege; END IF;
 -- Static calls only. Each operation rechecks the native session, watermark and ownership.
 CASE envelope->>'op'
   WHEN 'prepare_private_workspace' THEN RETURN cv_product_api.prepare_private_workspace();
   WHEN 'get_my_site' THEN RETURN cv_product_api.get_my_site();
   WHEN 'read_introduction' THEN RETURN cv_product_api.read_introduction((args->>'target')::uuid);
   WHEN 'save_text_draft' THEN RETURN cv_product_api.save_text_draft(
     (args->>'target')::uuid,args->'input',args->>'canonical_request');
   WHEN 'read_text_publication_operation' THEN RETURN cv_product_api.read_text_publication_operation(
     (args->>'target')::uuid,args->>'operation',args->'input',args->>'canonical_request');
   WHEN 'read_introduction_receipt' THEN RETURN cv_product_api.read_introduction_receipt(
     (args->>'target')::uuid,(args->>'operation_id')::uuid,args->>'request_digest',(args->>'basis')::bigint);
   WHEN 'read_resume_text' THEN RETURN cv_product_api.read_resume_text((args->>'target')::uuid,args->>'section_key');
   WHEN 'save_resume_text' THEN RETURN cv_product_api.save_resume_text(args->'input',args->>'canonical');
   WHEN 'read_resume_text_operation' THEN RETURN cv_product_api.read_resume_text_operation(
     (args->>'target')::uuid,args->>'section_key',(args->>'operation_id')::uuid,
     args->>'request_digest',(args->>'basis')::bigint);
   WHEN 'owner_ai_admission' THEN
     IF NOT (args ?& ARRAY['action','args']) OR (SELECT count(*) FROM jsonb_object_keys(args))<>2 THEN
       RAISE invalid_parameter_value;
     END IF;
     RETURN cv_product_api.owner_ai_admission(args->>'action',args->'args');
   WHEN 'private_text_history' THEN RETURN cv_product_api.private_text_history(
     (args->>'target')::uuid,args->>'section',args->>'operation',
     (args->>'source_revision')::bigint,(args->>'basis')::bigint,(args->>'request_id')::uuid);
   WHEN 'owner_file_catalog' THEN RETURN cv_v41_files.owner_slots('catalog',args);
   WHEN 'owner_file_reference' THEN
    IF NOT (args ?& ARRAY['action','args']) OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(args))<>2
       OR args->>'action' IS NULL OR args->>'action' NOT IN ('status','reference','receipt','history')
    THEN RAISE invalid_parameter_value; END IF;
    RETURN cv_v41_files.owner_slots(args->>'action',args->'args');
   WHEN 'owner_upload_admission' THEN
    IF NOT (args ?& ARRAY['action','args']) OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(args))<>2
       OR args->>'action' IS NULL OR args->>'action' NOT IN ('status','prepare','receipt','reconcile')
    THEN RAISE invalid_parameter_value; END IF;
    RETURN cv_v41_files.owner_files(args->>'action',args->'args');
   WHEN 'owner_fixed_asset' THEN RETURN cv_v41_files.owner_files('resolve',args);
   WHEN 'owner_internal_r2_receipt' THEN RETURN cv_v41_files.r2_receipt(args);
   ELSE RAISE insufficient_privilege;
 END CASE;
END
$function$;
