-- Offline candidate ONLY; render with render-admin-ai.mjs. Does not fund or enable.
-- Exact V41 minimal-save baseline only. No prior pilot schema, user content,
-- signing keys, exposure, standalone role assumption or service_role grants.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SELECT pg_advisory_xact_lock(3303,5);

DO $install_guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR EXISTS(SELECT FROM pg_namespace WHERE nspname IN ('site_private','site_data','goal_c_r3_private'))
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
          AND project_ref='makwjnbubmrmopjhzror'
          AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1' AND retired_at IS NULL)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
          AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
          AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__V41_ACTOR_SHA__')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_gate.dispatch(text,text)'::regprocedure
          AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
          AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__V41_DISPATCH_SHA__')
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_request','ecv_product_writer')
          AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>2
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','authenticator','anon','service_role')
          AND (pg_has_role(oid,'ecv_product_request','SET') OR pg_has_role(oid,'ecv_product_writer','SET')))
    OR pg_has_role('postgres','ecv_product_request','SET') OR pg_has_role('postgres','ecv_product_writer','SET')
 THEN RAISE EXCEPTION 'UNEXPECTED_V41_AI_BASELINE'; END IF;
END
$install_guard$;

CREATE TABLE cv_product_private.ai_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 day_limit_nanos bigint NOT NULL DEFAULT 0 CHECK(day_limit_nanos BETWEEN 0 AND 5000000000),
 month_limit_nanos bigint NOT NULL DEFAULT 0 CHECK(month_limit_nanos BETWEEN day_limit_nanos AND 30000000000),
 CHECK(NOT enabled OR day_limit_nanos>=90000000)
);
INSERT INTO cv_product_private.ai_runtime(singleton) VALUES(true);
CREATE TABLE cv_product_private.ai_receipts (
 uid uuid NOT NULL, sid uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 permit uuid NOT NULL UNIQUE,
 started_at timestamptz NOT NULL CHECK(isfinite(started_at)),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','complete','failed','unknown')),
 charged_nanos bigint NOT NULL DEFAULT 90000000 CHECK(charged_nanos BETWEEN 0 AND 90000000),
 input_tokens integer CHECK(input_tokens BETWEEN 1 AND 30000),
 output_tokens integer CHECK(output_tokens BETWEEN 1 AND 1500),
 PRIMARY KEY(uid,request_id),
 -- No cascading account/content FK. Deletion cannot refund platform usage.
 CHECK (
   (state='complete' AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL
     AND charged_nanos=2500::bigint*input_tokens+10000::bigint*output_tokens)
   OR (state<>'complete' AND input_tokens IS NULL AND output_tokens IS NULL AND charged_nanos=90000000)
 )
);
CREATE INDEX ai_receipts_time ON cv_product_private.ai_receipts(started_at) INCLUDE(charged_nanos);
CREATE INDEX ai_receipts_actor_time ON cv_product_private.ai_receipts(uid,started_at DESC);

ALTER TABLE cv_product_private.ai_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.ai_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.ai_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.ai_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_product_private.ai_runtime,cv_product_private.ai_receipts
 FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api;
CREATE POLICY ai_runtime_admin ON cv_product_private.ai_runtime TO postgres USING (singleton) WITH CHECK (singleton);
CREATE POLICY ai_runtime_read ON cv_product_private.ai_runtime FOR SELECT TO ecv_product_writer USING (singleton);
CREATE POLICY ai_meter_all ON cv_product_private.ai_receipts FOR SELECT TO ecv_product_writer USING (true);
CREATE POLICY ai_meter_insert ON cv_product_private.ai_receipts FOR INSERT TO ecv_product_writer
 WITH CHECK (uid=(SELECT cv_product_private.actor(false)) AND state='pending' AND charged_nanos=90000000);
CREATE POLICY ai_meter_settle ON cv_product_private.ai_receipts FOR UPDATE TO ecv_product_writer
 USING (uid=(SELECT cv_product_private.actor(false)) AND state='pending')
 WITH CHECK (uid=(SELECT cv_product_private.actor(false)) AND state<>'pending');
GRANT SELECT ON cv_product_private.ai_runtime,cv_product_private.ai_receipts TO ecv_product_writer;
GRANT INSERT ON cv_product_private.ai_receipts TO ecv_product_writer;
GRANT UPDATE(state,charged_nanos,input_tokens,output_tokens) ON cv_product_private.ai_receipts TO ecv_product_writer;

-- Runtime changes use the same exclusive interlock as V41 rotation and stop.
CREATE FUNCTION cv_product_private.lock_ai_runtime() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(3303,5);
 IF TG_OP='DELETE' THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION cv_product_private.lock_ai_runtime() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER lock_ai_runtime BEFORE UPDATE OR DELETE ON cv_product_private.ai_runtime
FOR EACH STATEMENT EXECUTE FUNCTION cv_product_private.lock_ai_runtime();

GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
CREATE FUNCTION cv_product_api.owner_ai_admission(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $owner_ai$
DECLARE
  actor_uid uuid;
  actor_sid uuid;
  owner_site uuid;
  cfg cv_product_private.ai_runtime;
  prior cv_product_private.ai_receipts;
  now_at timestamptz;
  utc_day timestamptz;
  utc_month timestamptz;
  keys text[];
  request_key uuid;
  digest_arg text;
  meter constant text:='gpt-6.2-sol-standard-30m-v1';
  reserve_nanos constant bigint:=90000000;
  settlement text;
  tokens_in integer;
  tokens_out integer;
  target jsonb;
  section_name text;
  field_name text;
  record_group text;
  wanted_record uuid;
  current_revision bigint;
  draft_body jsonb;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 keys:=CASE action
   WHEN 'resolve' THEN ARRAY['requestId','fingerprint']
   WHEN 'reserve' THEN ARRAY['requestId','fingerprint','binding','mode','meter']
   WHEN 'finish' THEN ARRAY['requestId','fingerprint','permit','state','inputTokens','outputTokens','meter']
 END;
 IF keys IS NULL OR jsonb_typeof(args) IS DISTINCT FROM 'object' OR NOT (args ?& keys)
    OR (SELECT count(*) FROM jsonb_object_keys(args))<>cardinality(keys)
    OR jsonb_typeof(args->'requestId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(args->'fingerprint') IS DISTINCT FROM 'string'
    OR coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(args->>'fingerprint','') !~ '^[a-f0-9]{64}$'
 THEN RAISE invalid_parameter_value; END IF;
 IF action<>'resolve' AND args->>'meter' IS DISTINCT FROM meter
 THEN RETURN jsonb_build_object('state','closed'); END IF;
 request_key:=(args->>'requestId')::uuid;
 digest_arg:=args->>'fingerprint';

 actor_uid:=cv_product_private.actor(false);
 -- Same per-owner write interlock as V41 save. Authentication and revision
 -- are checked after waiting. No database locks span a provider request.
 PERFORM pg_advisory_xact_lock(3304,hashtext(actor_uid::text));
 IF actor_uid IS DISTINCT FROM cv_product_private.actor(false) THEN RAISE insufficient_privilege; END IF;
 actor_sid:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 SELECT site_id INTO owner_site FROM cv_product_private.workspaces WHERE owner_id=actor_uid;
 IF owner_site IS NULL THEN RAISE insufficient_privilege; END IF;
 -- Serialize platform cap accounting across users. READ COMMITTED + separate
 -- statements ensure the previous reservation is seen after this wait.
 PERFORM pg_advisory_xact_lock(3305,41);
 IF actor_uid IS DISTINCT FROM cv_product_private.actor(false) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO STRICT cfg FROM cv_product_private.ai_runtime WHERE singleton;
 now_at:=clock_timestamp();

 SELECT * INTO prior FROM cv_product_private.ai_receipts r WHERE (r.uid,r.request_id)=(actor_uid,request_key);
 IF FOUND THEN
   IF (prior.site_id,prior.sid,prior.fingerprint) IS DISTINCT FROM (owner_site,actor_sid,digest_arg)
   THEN RETURN jsonb_build_object('state','conflict'); END IF;
   IF action='finish' THEN
     settlement:=args->>'state';
     IF settlement IS NULL OR settlement NOT IN ('complete','failed','unknown')
        OR args->>'permit' IS DISTINCT FROM prior.permit::text
     THEN RAISE insufficient_privilege; END IF;
     IF settlement='complete' THEN
       IF jsonb_typeof(args->'inputTokens') IS DISTINCT FROM 'number'
          OR jsonb_typeof(args->'outputTokens') IS DISTINCT FROM 'number'
          OR args->>'inputTokens' !~ '^(0|[1-9][0-9]{0,4})$'
          OR args->>'outputTokens' !~ '^(0|[1-9][0-9]{0,3})$'
       THEN RAISE invalid_parameter_value; END IF;
       tokens_in:=(args->>'inputTokens')::integer;
       tokens_out:=(args->>'outputTokens')::integer;
       IF tokens_in NOT BETWEEN 1 AND 30000 OR tokens_out NOT BETWEEN 1 AND 1500
       THEN RAISE invalid_parameter_value; END IF;
     ELSIF args->'inputTokens' IS DISTINCT FROM 'null'::jsonb OR args->'outputTokens' IS DISTINCT FROM 'null'::jsonb
     THEN RAISE invalid_parameter_value; END IF;
     UPDATE cv_product_private.ai_receipts SET state=settlement,input_tokens=tokens_in,output_tokens=tokens_out,
       charged_nanos=CASE WHEN settlement='complete' THEN 2500::bigint*tokens_in+10000::bigint*tokens_out ELSE reserve_nanos END
     WHERE (uid,request_id)=(actor_uid,request_key) AND state='pending' AND started_at>now_at-interval '2 minutes';
     IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown'); END IF;
     RETURN jsonb_build_object('state','settled');
   END IF;
   RETURN jsonb_build_object('requestId',request_key,'state',CASE WHEN prior.state='pending'
        AND prior.started_at<=now_at-interval '2 minutes' THEN 'unknown' ELSE prior.state END);
 END IF;
 IF action<>'reserve' THEN RETURN jsonb_build_object('requestId',request_key,'state','unknown'); END IF;
 IF NOT cfg.enabled THEN RETURN jsonb_build_object('state','closed'); END IF;
 IF coalesce(args->>'mode','') NOT IN ('refine','generate','translate') THEN RAISE invalid_parameter_value; END IF;

 -- The saved-target check follows the reviewed section/field contract. The
 -- owner, revision and field are checked before money is reserved.
 target:=args->'binding';
 IF target IS DISTINCT FROM 'null'::jsonb THEN
   IF jsonb_typeof(target) IS DISTINCT FROM 'object'
      OR NOT (target ?& ARRAY['siteId','section','field','recordId','revision'])
      OR (SELECT count(*) FROM jsonb_object_keys(target))<>5
      OR jsonb_typeof(target->'siteId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(target->'section') IS DISTINCT FROM 'string'
      OR jsonb_typeof(target->'field') IS DISTINCT FROM 'string'
      OR (target->'recordId' IS DISTINCT FROM 'null'::jsonb AND
           (jsonb_typeof(target->'recordId') IS DISTINCT FROM 'string' OR
            coalesce(target->>'recordId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
      OR jsonb_typeof(target->'revision') IS DISTINCT FROM 'number'
      OR coalesce(target->>'revision','') !~ '^(0|[1-9][0-9]{0,9})$'
      OR coalesce(target->>'siteId','')<>owner_site::text
   THEN RAISE insufficient_privilege; END IF;
   section_name:=target->>'section';
   field_name:=target->>'field';
   wanted_record:=(target->>'recordId')::uuid;
   IF NOT coalesce(CASE section_name
      WHEN 'profile' THEN field_name IN ('name','navAboutLabel','graduationLabel','emailActionLabel','avatarLabel','contactFocusHeading','contactStatusHeading')
      WHEN 'introduction' THEN field_name='description'
      WHEN 'education' THEN field_name IN ('title','program','courseTitle','courseDescription','customCategoryLabel')
      WHEN 'experience' THEN field_name IN ('organization','title','location','description')
      WHEN 'projects' THEN field_name IN ('title','subtitle','description')
      WHEN 'skills' THEN field_name IN ('title','items')
      WHEN 'awards' THEN field_name='name'
      WHEN 'contact' THEN field_name IN ('contactLabel','availability','focus.title','focus.detail','status.title','status.detail')
      WHEN 'links' THEN field_name='linkedInLabel'
      WHEN 'site-text' THEN field_name IN ('educationLabel','experienceLabel','projectHeading','skillsLabel','honorsLabel',
        'kaggleLabel','portfolioLabel','updatedAtLabel','nav:experience','nav:projects','nav:skills','nav:awards','nav:contact')
    END,false)
    OR (args->>'mode'<>'translate' AND NOT (section_name IN ('introduction','experience','projects') AND field_name='description'))
   THEN RAISE insufficient_privilege; END IF;
   SELECT rev,content INTO current_revision,draft_body FROM cv_product_private.revisions
   WHERE owner_id=actor_uid AND site_id=owner_site AND section=section_name ORDER BY rev DESC LIMIT 1;
   IF coalesce(current_revision,0) IS DISTINCT FROM (target->>'revision')::bigint
   THEN RETURN jsonb_build_object('state','stale'); END IF;
   record_group:=CASE
     WHEN section_name IN ('profile','links','site-text') THEN NULL
     WHEN section_name='contact' THEN CASE WHEN field_name LIKE 'focus.%' THEN 'focus' WHEN field_name LIKE 'status.%' THEN 'status' END
     ELSE 'entries'
   END;
   IF record_group IS NULL THEN
     IF wanted_record IS NOT NULL THEN RAISE insufficient_privilege; END IF;
   ELSIF NOT (section_name='introduction' AND wanted_record IS NULL AND coalesce(jsonb_array_length(draft_body->'entries'),0)=0)
       AND NOT EXISTS(SELECT FROM jsonb_array_elements(draft_body->record_group) item WHERE item->>'id'=wanted_record::text)
   THEN RAISE insufficient_privilege; END IF;
 END IF;

 IF EXISTS(SELECT FROM cv_product_private.ai_receipts r WHERE r.uid=actor_uid AND r.state='pending'
    AND r.started_at>now_at-interval '2 minutes') THEN RETURN jsonb_build_object('state','concurrent'); END IF;
 IF EXISTS(SELECT FROM cv_product_private.ai_receipts r WHERE r.uid=actor_uid AND r.started_at>now_at-interval '20 seconds')
 THEN RETURN jsonb_build_object('state','rate-limited'); END IF;
 utc_day:=date_trunc('day',now_at,'UTC');
 utc_month:=date_trunc('month',now_at,'UTC');
 IF (SELECT count(*) FROM cv_product_private.ai_receipts r
     WHERE r.uid=actor_uid AND r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')>=3
   OR (SELECT coalesce(sum(r.charged_nanos),0) FROM cv_product_private.ai_receipts r
       WHERE r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')+reserve_nanos>cfg.day_limit_nanos
   OR (SELECT coalesce(sum(r.charged_nanos),0) FROM cv_product_private.ai_receipts r
       WHERE r.started_at>=utc_month AND r.started_at<utc_month+interval '1 month')+reserve_nanos>cfg.month_limit_nanos
 THEN RETURN jsonb_build_object('state','quota'); END IF;
 INSERT INTO cv_product_private.ai_receipts(uid,sid,site_id,request_id,fingerprint,permit,started_at)
 VALUES(actor_uid,actor_sid,owner_site,request_key,digest_arg,gen_random_uuid(),now_at) RETURNING * INTO prior;
 RETURN jsonb_build_object('state','reserved','permit',prior.permit,'meter',meter);
END;
$owner_ai$;
REVOKE ALL ON FUNCTION cv_product_api.owner_ai_admission(text,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_api.owner_ai_admission(text,jsonb) TO ecv_product_request;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;

SET LOCAL ROLE ecv_product_request;
-- @dispatcher
RESET ROLE;
REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND NOT enabled
       AND day_limit_nanos=0 AND month_limit_nanos=0)
    OR (SELECT count(*) FROM pg_class WHERE oid IN ('cv_product_private.ai_runtime'::regclass,
       'cv_product_private.ai_receipts'::regclass) AND relrowsecurity AND relforcerowsecurity)<>2
    OR NOT has_function_privilege('ecv_product_request','cv_product_api.owner_ai_admission(text,jsonb)','EXECUTE')
    OR pg_has_role('postgres','ecv_product_request','SET') OR pg_has_role('postgres','ecv_product_writer','SET')
    OR has_schema_privilege('ecv_product_request','cv_product_gate','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_request']) r
      WHERE has_table_privilege(r,'cv_product_private.ai_runtime','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
         OR has_table_privilege(r,'cv_product_private.ai_receipts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
      WHERE has_function_privilege(r,'cv_product_api.owner_ai_admission(text,jsonb)','EXECUTE'))
 THEN RAISE EXCEPTION 'AI_INSTALL_NOT_CLOSED'; END IF;
END
$closed$;
COMMIT;
