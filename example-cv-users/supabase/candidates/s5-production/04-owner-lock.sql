-- Only the writer sees its own admission. The invoker predicate is never an RPC.
ALTER TABLE cv_product_private.s5_private_admission ADD CONSTRAINT bound_workspace
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE;
REVOKE ALL ON cv_product_private.s5_private_admission FROM authenticator,ecv_product_api,ecv_product_request;
REVOKE ALL ON FUNCTION cv_product_private.s5_private_allowed(uuid,uuid,text,timestamptz) FROM authenticator,ecv_product_request,ecv_product_api;
GRANT SELECT ON cv_product_private.s5_private_admission TO ecv_product_writer;
CREATE POLICY mine ON cv_product_private.s5_private_admission FOR SELECT TO ecv_product_writer
 USING(owner_id=(SELECT cv_product_private.actor(false)));
GRANT EXECUTE ON FUNCTION cv_product_private.s5_private_allowed(uuid,uuid,text,timestamptz) TO ecv_product_writer;
GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
CREATE FUNCTION cv_product_private.s5_lock(target uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path='' AS $lock$
DECLARE
 uid uuid:=cv_product_private.actor(false);
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 password_at timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 PERFORM pg_advisory_xact_lock(3304,hashtext(uid::text));
 SELECT to_timestamp(max((a->>'timestamp')::bigint)) INTO password_at
 FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method'='password'
   AND jsonb_typeof(a->'timestamp')='number' AND a->>'timestamp' ~ '^[0-9]{1,12}$'
   AND (a->>'timestamp')::bigint BETWEEN 1 AND (claims->>'iat')::bigint;
 IF uid IS NULL OR target IS NULL OR uid IS DISTINCT FROM cv_product_private.actor(false)
   OR uid::text IS DISTINCT FROM claims->>'sub' OR password_at IS NULL
   OR cv_product_private.s5_private_allowed(uid,target,'xiangsongfei.sites.example-cv.com',password_at) IS NOT TRUE
 THEN RAISE insufficient_privilege; END IF;
 RETURN uid;
END $lock$;
REVOKE ALL ON FUNCTION cv_product_private.s5_lock(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION cv_product_private.s5_taken(candidate text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT candidate COLLATE "C" IS DISTINCT FROM 'xiangsongfei'
$$;
REVOKE ALL ON FUNCTION cv_product_private.s5_taken(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
