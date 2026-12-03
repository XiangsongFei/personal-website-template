-- J9 review candidate after the closed text stages. No dispatch or funding on install.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_AI_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('site_private.auth_source_identity()')
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2')
   OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('site_private.lock_business_qualification()')
      AND p.proowner='ecv_s3_grant_writer'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
   OR (SELECT count(*) FROM pg_class c WHERE c.oid IN (
      to_regclass('site_private.resume_text_revisions'),to_regclass('site_data.draft_revisions'))
      AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>2
 THEN RAISE EXCEPTION 'OWNER_AI_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_ai_executor NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT ecv_owner_ai_executor TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_ai_executor;
GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_site_complete(uuid)
 TO ecv_owner_ai_executor;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification() TO ecv_owner_ai_executor;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_ai_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 day_limit_nanos bigint NOT NULL DEFAULT 0 CHECK(day_limit_nanos BETWEEN 0 AND 5000000000),
 month_limit_nanos bigint NOT NULL DEFAULT 0 CHECK(month_limit_nanos BETWEEN day_limit_nanos AND 30000000000)
);
INSERT INTO site_private.owner_ai_runtime(singleton) VALUES(true);
CREATE TABLE site_private.owner_ai_receipts (
 uid uuid NOT NULL,
 sid uuid NOT NULL,
 site_id uuid NOT NULL,
 request_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 permit uuid NOT NULL UNIQUE,
 started_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','complete','failed','unknown')),
 charged_nanos bigint NOT NULL DEFAULT 90000000 CHECK(charged_nanos BETWEEN 0 AND 90000000),
 input_tokens integer CHECK(input_tokens BETWEEN 1 AND 30000),
 output_tokens integer CHECK(output_tokens BETWEEN 1 AND 1500),
 PRIMARY KEY(uid,request_id),
 FOREIGN KEY(site_id,uid) REFERENCES site_data.sites(id,owner_auth_user_id),
 CHECK (
   (state='complete' AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL
     AND charged_nanos=2500::bigint*input_tokens+10000::bigint*output_tokens)
   OR (state<>'complete' AND input_tokens IS NULL AND output_tokens IS NULL AND charged_nanos=90000000)
 )
);
CREATE INDEX owner_ai_time ON site_private.owner_ai_receipts(started_at) INCLUDE(charged_nanos);
CREATE INDEX owner_ai_actor_time ON site_private.owner_ai_receipts(uid,started_at DESC);
ALTER TABLE site_private.owner_ai_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_ai_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_ai_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_ai_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_ai_runtime,site_private.owner_ai_receipts
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.owner_ai_runtime,site_private.owner_ai_receipts TO ecv_owner_ai_executor;
GRANT UPDATE(enabled) ON site_private.owner_ai_runtime TO ecv_owner_ai_executor;
GRANT INSERT ON site_private.owner_ai_receipts TO ecv_owner_ai_executor;
GRANT UPDATE(state,charged_nanos,input_tokens,output_tokens) ON site_private.owner_ai_receipts TO ecv_owner_ai_executor;
CREATE POLICY owner_ai_runtime_read ON site_private.owner_ai_runtime FOR SELECT TO ecv_owner_ai_executor USING(singleton);
CREATE POLICY owner_ai_runtime_lock ON site_private.owner_ai_runtime FOR UPDATE TO ecv_owner_ai_executor
 USING(singleton) WITH CHECK(false);
-- Platform totals include all owners. The unassumable executor only returns
-- results for the current owner and never returns a peer's receipt or a total.
CREATE POLICY owner_ai_meter_read ON site_private.owner_ai_receipts FOR SELECT TO ecv_owner_ai_executor USING(true);
CREATE POLICY owner_ai_insert ON site_private.owner_ai_receipts FOR INSERT TO ecv_owner_ai_executor
 WITH CHECK(uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id)
            AND state='pending' AND charged_nanos=90000000);
CREATE POLICY owner_ai_finish ON site_private.owner_ai_receipts FOR UPDATE TO ecv_owner_ai_executor
 USING(uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id) AND state='pending')
 WITH CHECK(uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id) AND state<>'pending');
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_ai_executor;
CREATE POLICY owner_ai_site ON site_data.sites FOR SELECT TO ecv_owner_ai_executor
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
GRANT SELECT(site_id,section,revision,content) ON site_private.resume_text_revisions TO ecv_owner_ai_executor;
GRANT SELECT(site_id,section_key,section_revision,payload) ON site_data.draft_revisions TO ecv_owner_ai_executor;
CREATE POLICY owner_ai_saved_text ON site_private.resume_text_revisions FOR SELECT TO ecv_owner_ai_executor
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_ai_saved_introduction ON site_data.draft_revisions FOR SELECT TO ecv_owner_ai_executor
 USING(section_key='introduction' AND site_private.business_site_complete(site_id));
GRANT CREATE ON SCHEMA site_api TO ecv_owner_ai_executor;
RESET ROLE;

SET LOCAL ROLE ecv_owner_ai_executor;
CREATE FUNCTION site_api.owner_ai_admission(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $owner_ai$
DECLARE
  actor record;
  owner_site uuid;
  cfg site_private.owner_ai_runtime;
  prior site_private.owner_ai_receipts;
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
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 keys:=CASE action
   WHEN 'resolve' THEN ARRAY['requestId','fingerprint']
   WHEN 'reserve' THEN ARRAY['requestId','fingerprint','binding','mode','meter']
   WHEN 'finish' THEN ARRAY['requestId','fingerprint','permit','state','inputTokens','outputTokens','meter']
 END;
 IF keys IS NULL OR jsonb_typeof(args) IS DISTINCT FROM 'object' OR NOT (args ?& keys)
    OR (SELECT count(*) FROM jsonb_object_keys(args))<>cardinality(keys)
    OR coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(args->>'fingerprint','') !~ '^[a-f0-9]{64}$'
 THEN RAISE invalid_parameter_value; END IF;
 IF action<>'resolve' AND args->>'meter' IS DISTINCT FROM meter
 THEN RETURN jsonb_build_object('state','closed'); END IF;
 request_key:=(args->>'requestId')::uuid;
 digest_arg:=args->>'fingerprint';

 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 -- Per-user security first, then the global meter. Neither lock spans an OpenAI request.
 PERFORM pg_advisory_xact_lock(hashtextextended('owner-ai-spend-v1',0));
 SELECT * INTO STRICT cfg FROM site_private.owner_ai_runtime WHERE singleton FOR SHARE;
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT s.id INTO owner_site FROM site_data.sites s WHERE s.owner_auth_user_id=actor.uid AND s.status='active';
 IF owner_site IS NULL OR NOT site_private.business_site_complete(owner_site)
 THEN RAISE insufficient_privilege; END IF;
 now_at:=clock_timestamp();

 SELECT * INTO prior FROM site_private.owner_ai_receipts r WHERE (r.uid,r.request_id)=(actor.uid,request_key);
 IF FOUND THEN
   IF (prior.site_id,prior.sid,prior.fingerprint) IS DISTINCT FROM (owner_site,actor.sid,digest_arg)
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
     UPDATE site_private.owner_ai_receipts SET state=settlement,input_tokens=tokens_in,output_tokens=tokens_out,
       charged_nanos=CASE WHEN settlement='complete' THEN 2500::bigint*tokens_in+10000::bigint*tokens_out ELSE reserve_nanos END
     WHERE (uid,request_id)=(actor.uid,request_key) AND state='pending' AND started_at>now_at-interval '2 minutes';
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
   IF section_name='introduction' THEN
     SELECT r.section_revision,r.payload INTO current_revision,draft_body FROM site_data.draft_revisions r
     WHERE r.site_id=owner_site AND r.section_key='introduction' ORDER BY r.section_revision DESC LIMIT 1;
   ELSE
     SELECT r.revision,r.content INTO current_revision,draft_body FROM site_private.resume_text_revisions r
     WHERE (r.site_id,r.section)=(owner_site,section_name) ORDER BY r.revision DESC LIMIT 1;
   END IF;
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

 IF EXISTS(SELECT FROM site_private.owner_ai_receipts r WHERE r.uid=actor.uid AND r.state='pending'
    AND r.started_at>now_at-interval '2 minutes') THEN RETURN jsonb_build_object('state','concurrent'); END IF;
 IF EXISTS(SELECT FROM site_private.owner_ai_receipts r WHERE r.uid=actor.uid AND r.started_at>now_at-interval '20 seconds')
 THEN RETURN jsonb_build_object('state','rate-limited'); END IF;
 utc_day:=date_trunc('day',now_at,'UTC');
 utc_month:=date_trunc('month',now_at,'UTC');
 IF (SELECT count(*) FROM site_private.owner_ai_receipts r
     WHERE r.uid=actor.uid AND r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')>=3
   OR (SELECT coalesce(sum(r.charged_nanos),0) FROM site_private.owner_ai_receipts r
       WHERE r.started_at>=utc_day AND r.started_at<utc_day+interval '1 day')+reserve_nanos>cfg.day_limit_nanos
   OR (SELECT coalesce(sum(r.charged_nanos),0) FROM site_private.owner_ai_receipts r
       WHERE r.started_at>=utc_month AND r.started_at<utc_month+interval '1 month')+reserve_nanos>cfg.month_limit_nanos
 THEN RETURN jsonb_build_object('state','quota'); END IF;
 INSERT INTO site_private.owner_ai_receipts(uid,sid,site_id,request_id,fingerprint,permit,started_at)
 VALUES(actor.uid,actor.sid,owner_site,request_key,digest_arg,gen_random_uuid(),now_at) RETURNING * INTO prior;
 RETURN jsonb_build_object('state','reserved','permit',prior.permit,'meter',meter);
END;
$owner_ai$;
REVOKE ALL ON FUNCTION site_api.owner_ai_admission(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_ai_executor;

DO $acl$
DECLARE executor oid:='ecv_owner_ai_executor'::regrole;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_api.owner_ai_admission(text,jsonb)'::regprocedure
                AND proowner=executor AND prosecdef)
 OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='site_api.owner_ai_admission(text,jsonb)'::regprocedure AND a.grantee<>executor)
 OR EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE c.oid IN ('site_private.owner_ai_runtime'::regclass,'site_private.owner_ai_receipts'::regclass)
     AND a.grantee<>c.relowner AND NOT (a.grantee=executor AND NOT a.is_grantable
       AND (a.privilege_type='SELECT' OR (a.privilege_type='INSERT' AND c.relname='owner_ai_receipts'))))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_attribute col ON col.attrelid=c.oid
     CROSS JOIN LATERAL aclexplode(col.attacl) a
   WHERE c.oid IN ('site_private.owner_ai_runtime'::regclass,'site_private.owner_ai_receipts'::regclass)
     AND NOT (a.grantee=executor AND a.privilege_type='UPDATE' AND NOT a.is_grantable
       AND ((c.relname='owner_ai_runtime' AND col.attname='enabled') OR
            (c.relname='owner_ai_receipts' AND col.attname IN ('state','charged_nanos','input_tokens','output_tokens')))))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_data','site_private','site_api')
   AND has_schema_privilege(executor,n.oid,'CREATE'))
 THEN RAISE EXCEPTION 'OWNER_AI_ACL_SCOPE'; END IF;
END;
$acl$;
REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_owner_ai_executor FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
DECLARE executor oid:='ecv_owner_ai_executor'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE roleid=executor OR member=executor)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=executor AND member='postgres'::regrole
                   AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
               WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_owner_ai_executor')
                AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_AI_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
