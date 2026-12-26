SET LOCAL ROLE ecv_product_request;
CREATE FUNCTION cv_recruit.verify(payload text,proof text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $verify$
DECLARE
 c jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 e jsonb; expected bytea; fence timestamptz;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR current_setting('transaction_isolation')<>'read committed'
    OR payload IS NULL OR octet_length(payload)>16384 OR proof IS NULL OR proof !~ '^[0-9a-f]{64}$'
    OR payload IS NOT JSON OBJECT WITH UNIQUE KEYS THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 SELECT extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256')
  INTO expected FROM cv_product_gate.signing_key WHERE singleton;
 IF expected IS NULL OR sha256(expected) IS DISTINCT FROM sha256(decode(proof,'hex')) THEN RAISE insufficient_privilege; END IF;
 e:=payload::jsonb;
 IF e-ARRAY['v','project','op','uid','sid','at','iat','nonce','args']<>'{}' OR e->'v' IS DISTINCT FROM '1'::jsonb
 OR e->>'op' IS DISTINCT FROM 'recruitment_v1' OR e->>'project' IS DISTINCT FROM '__PROJECT__'
 OR jsonb_typeof(e->'args') IS DISTINCT FROM 'object' OR coalesce(e->>'at','')!~'^[0-9]{10}$'
 OR e->'uid' IS DISTINCT FROM c->'sub' OR e->'sid' IS DISTINCT FROM c->'session_id'
 OR e->'iat' IS DISTINCT FROM c->'iat' OR e->>'nonce' IS NULL
 OR c->>'iss' IS DISTINCT FROM 'https://__PROJECT__.supabase.co/auth/v1'
 OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
 OR c->>'aud' IS DISTINCT FROM 'authenticated' OR c?'client_id'
 THEN RAISE insufficient_privilege; END IF;
 fence:=to_timestamp((e->>'at')::bigint);
 IF fence>clock_timestamp()+interval '5 seconds' OR fence<=clock_timestamp()-interval '30 seconds'
 THEN RAISE insufficient_privilege; END IF;
 DELETE FROM cv_product_gate.seen WHERE expires_at<=clock_timestamp();
 INSERT INTO cv_product_gate.seen(nonce,expires_at) VALUES((e->>'nonce')::uuid,fence+interval '30 seconds') ON CONFLICT DO NOTHING;
 IF NOT FOUND OR fence<=clock_timestamp()-interval '30 seconds' THEN RAISE insufficient_privilege; END IF;
 RETURN cv_recruit.run(e->'args');
END $verify$;
REVOKE ALL ON FUNCTION cv_recruit.verify(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv_recruit.verify(text,text) TO authenticated;
RESET ROLE;
GRANT USAGE ON SCHEMA cv_recruit TO authenticated;
CREATE FUNCTION public.ecv_recruitment_v1(payload text,proof text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT cv_recruit.verify(payload,proof)
$$;
REVOKE ALL ON FUNCTION public.ecv_recruitment_v1(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.ecv_recruitment_v1(text,text) TO authenticated;
