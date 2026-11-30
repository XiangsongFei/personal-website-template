-- Standalone review candidate. Install only on a new Unix-socket PostgreSQL 17
-- fixture with the established S3/S4 qualifications and all gates closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'ecv_s49_r02'
     OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR current_setting('server_version_num')::integer/10000<>17
     OR current_setting('ecv.ai_target',true) IS DISTINCT FROM 's412-ai-local-candidate'
     OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  THEN RAISE insufficient_privilege; END IF;
END;
$guard$;

CREATE ROLE ecv_s412_executor NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE TABLE site_private.s412_ai_runtime (
  singleton boolean PRIMARY KEY CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.s412_ai_runtime(singleton) VALUES(true);

CREATE TABLE site_private.s412_ai_grants (
  grant_id uuid PRIMARY KEY REFERENCES site_private.business_session_grants(id),
  site_id uuid NOT NULL,
  uid uuid NOT NULL,
  sid uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at>starts_at AND expires_at<=starts_at+interval '30 minutes'),
  revoked_at timestamptz,
  FOREIGN KEY(site_id,uid) REFERENCES site_data.sites(id,owner_auth_user_id)
);
CREATE UNIQUE INDEX s412_ai_one_grant_per_session ON site_private.s412_ai_grants(uid,sid) WHERE revoked_at IS NULL;
CREATE TABLE site_private.s412_ai_receipts (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  grant_id uuid NOT NULL REFERENCES site_private.s412_ai_grants(grant_id),
  uid uuid NOT NULL,
  sid uuid NOT NULL,
  fingerprint text NOT NULL CHECK(fingerprint~'^[a-f0-9]{64}$'),
  permit uuid NOT NULL,
  started_at timestamptz NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','complete','failed','unknown')),
  units integer NOT NULL CHECK(units BETWEEN 0 AND 31500),
  PRIMARY KEY(site_id,request_id),
  FOREIGN KEY(site_id,uid) REFERENCES site_data.sites(id,owner_auth_user_id)
);
CREATE INDEX s412_ai_receipts_time ON site_private.s412_ai_receipts(started_at);
CREATE INDEX s412_ai_receipts_site_time ON site_private.s412_ai_receipts(site_id,started_at);
CREATE INDEX s412_ai_receipts_actor_time ON site_private.s412_ai_receipts(uid,started_at);

DO $acl$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['s412_ai_runtime','s412_ai_grants','s412_ai_receipts'] LOOP
    EXECUTE format('ALTER TABLE site_private.%I OWNER TO ecv_s3_owner',relation);
    EXECUTE format('ALTER TABLE site_private.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE site_private.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('REVOKE ALL ON site_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role',relation);
    EXECUTE format('GRANT SELECT ON site_private.%I TO ecv_s412_executor',relation);
    EXECUTE format('CREATE POLICY s412_executor_read ON site_private.%I FOR SELECT TO ecv_s412_executor USING (true)',relation);
  END LOOP;
END;
$acl$;
GRANT USAGE ON SCHEMA site_private,site_data TO ecv_s412_executor;
GRANT CREATE ON SCHEMA site_api TO ecv_s412_executor;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.business_site_complete(uuid),
  site_private.s410_exact_parent_grant(uuid,uuid,uuid),site_private.s49_live_auth_session(uuid,uuid) TO ecv_s412_executor;
GRANT SELECT(site_id,section,revision,content) ON site_private.resume_text_revisions TO ecv_s412_executor;
GRANT SELECT(site_id,section_key,section_revision,payload) ON site_data.draft_revisions TO ecv_s412_executor;
CREATE POLICY s412_current_text ON site_private.resume_text_revisions FOR SELECT TO ecv_s412_executor
  USING (section IN ('profile','education','experience','projects','skills','awards','contact','links','site-text')
    AND site_private.business_site_complete(site_id));
CREATE POLICY s412_current_introduction ON site_data.draft_revisions FOR SELECT TO ecv_s412_executor
  USING (section_key='introduction' AND site_private.business_site_complete(site_id));
GRANT INSERT ON site_private.s412_ai_receipts TO ecv_s412_executor;
GRANT UPDATE(state,units) ON site_private.s412_ai_receipts TO ecv_s412_executor;
CREATE POLICY s412_receipt_insert ON site_private.s412_ai_receipts FOR INSERT TO ecv_s412_executor WITH CHECK(state='pending' AND units=31500);
CREATE POLICY s412_receipt_finish ON site_private.s412_ai_receipts FOR UPDATE TO ecv_s412_executor
  USING(state='pending') WITH CHECK(state<>'pending');
-- Marking the config row for SHARE prevents a reserve from racing its close.
GRANT UPDATE(enabled) ON site_private.s412_ai_runtime TO ecv_s412_executor;
CREATE POLICY s412_runtime_lock ON site_private.s412_ai_runtime FOR UPDATE TO ecv_s412_executor USING(singleton) WITH CHECK(false);
GRANT UPDATE(revoked_at) ON site_private.s412_ai_grants TO ecv_s412_executor;
CREATE POLICY s412_grant_lock ON site_private.s412_ai_grants FOR UPDATE TO ecv_s412_executor USING(true) WITH CHECK(false);

CREATE FUNCTION site_api.s412_ai_admission(action text, args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $fn$
DECLARE
  actor record;
  g site_private.s412_ai_grants;
  prior site_private.s412_ai_receipts;
  cfg site_private.s412_ai_runtime;
  now_at timestamptz;
  request_key uuid;
  digest_arg text;
  target jsonb;
  section_name text;
  field_name text;
  record_group text;
  wanted_record uuid;
  current_revision bigint;
  draft_body jsonb;
  receipt_state text;
  charged integer;
  token_reserve constant integer :=31500;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR action IS NULL OR action NOT IN ('reserve','receipt','finish') OR jsonb_typeof(args) IS DISTINCT FROM 'object'
     OR current_database()<>'ecv_s49_r02' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
  -- A single short transaction serializes global/tenant counters without
  -- holding any database lock during provider processing.
  PERFORM pg_advisory_xact_lock(hashtextextended('s412-ai-admission-v1',0));
  SELECT * INTO STRICT cfg FROM site_private.s412_ai_runtime WHERE singleton FOR SHARE;
  IF NOT cfg.enabled THEN RETURN jsonb_build_object('state','closed'); END IF;
  now_at:=clock_timestamp();
  SELECT * INTO g FROM site_private.s412_ai_grants candidate
  WHERE (candidate.uid,candidate.sid)=(actor.uid,actor.sid) AND candidate.revoked_at IS NULL
    AND candidate.starts_at<=now_at AND candidate.expires_at>now_at
    AND site_private.s410_exact_parent_grant(candidate.grant_id,actor.uid,actor.sid)
    AND site_private.business_site_complete(candidate.site_id)
    AND site_private.s49_live_auth_session(actor.uid,actor.sid)
  FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  request_key:=(args->>'requestId')::uuid;
  digest_arg:=args->>'fingerprint';
  IF request_key IS NULL OR digest_arg IS NULL OR digest_arg!~'^[a-f0-9]{64}$'
  THEN RAISE invalid_parameter_value; END IF;

  SELECT * INTO prior FROM site_private.s412_ai_receipts r WHERE (r.site_id,r.request_id)=(g.site_id,request_key);
  IF FOUND THEN
    IF (prior.uid,prior.sid,prior.grant_id,prior.fingerprint) IS DISTINCT FROM (actor.uid,actor.sid,g.grant_id,digest_arg)
    THEN RETURN jsonb_build_object('state','conflict'); END IF;
    IF action='finish' THEN
      receipt_state:=args->>'state';
      charged:=(args->>'units')::integer;
      IF receipt_state IS NULL OR receipt_state NOT IN ('complete','failed','unknown')
        OR charged IS NULL OR charged NOT BETWEEN 0 AND token_reserve OR (args->>'permit')::uuid IS DISTINCT FROM prior.permit
      THEN RAISE insufficient_privilege; END IF;
      UPDATE site_private.s412_ai_receipts SET state=receipt_state,units=CASE WHEN receipt_state='complete' THEN charged ELSE token_reserve END
        WHERE (site_id,request_id)=(g.site_id,request_key) AND state='pending' AND started_at>now_at-interval '2 minutes';
      IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown'); END IF;
      RETURN jsonb_build_object('state','settled');
    END IF;
    RETURN jsonb_build_object('requestId',request_key,'state',CASE WHEN prior.state='pending'
      AND prior.started_at<=now_at-interval '2 minutes' THEN 'unknown' ELSE prior.state END);
  END IF;
  IF action<>'reserve' THEN RETURN jsonb_build_object('requestId',request_key,'state','unknown'); END IF;
  target:=args->'binding';
  IF target IS NULL THEN RAISE invalid_parameter_value; END IF;
  IF target<>'null'::jsonb THEN
    section_name:=target->>'section';
    field_name:=target->>'field';
    wanted_record:=(target->>'recordId')::uuid;
    IF (target->>'siteId')::uuid IS DISTINCT FROM g.site_id
      OR NOT coalesce(CASE section_name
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
      OR (args->>'mode' IS DISTINCT FROM 'translate' AND
          NOT (section_name IN ('introduction','experience','projects') AND field_name='description'))
    THEN RAISE insufficient_privilege; END IF;
    IF section_name='introduction' THEN
      SELECT r.section_revision,r.payload INTO current_revision,draft_body FROM site_data.draft_revisions r
        WHERE r.site_id=g.site_id AND r.section_key='introduction' ORDER BY r.section_revision DESC LIMIT 1;
    ELSE
      SELECT r.revision,r.content INTO current_revision,draft_body FROM site_private.resume_text_revisions r
        WHERE (r.site_id,r.section)=(g.site_id,section_name) ORDER BY r.revision DESC LIMIT 1;
    END IF;
    IF coalesce(current_revision,0) IS DISTINCT FROM (target->>'revision')::bigint THEN RETURN jsonb_build_object('state','stale'); END IF;
    record_group:=CASE
      WHEN section_name IN ('profile','links','site-text') THEN NULL
      WHEN section_name='contact' THEN CASE
        WHEN field_name LIKE 'focus.%' THEN 'focus'
        WHEN field_name LIKE 'status.%' THEN 'status'
      END
      ELSE 'entries'
    END;
    IF record_group IS NULL THEN
      IF wanted_record IS NOT NULL THEN RAISE insufficient_privilege; END IF;
    ELSIF NOT (section_name='introduction' AND wanted_record IS NULL AND coalesce(jsonb_array_length(draft_body->'entries'),0)=0)
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(draft_body->record_group) e WHERE e->>'id'=wanted_record::text)
    THEN RAISE insufficient_privilege; END IF;
  END IF;

  IF EXISTS(SELECT FROM site_private.s412_ai_receipts r WHERE r.site_id=g.site_id AND r.state='pending' AND r.started_at>now_at-interval '2 minutes')
  THEN RETURN jsonb_build_object('state','concurrent'); END IF;
  IF (SELECT count(*) FROM site_private.s412_ai_receipts r WHERE r.uid=actor.uid AND r.started_at>now_at-interval '1 minute')>=3
  THEN RETURN jsonb_build_object('state','rate-limited'); END IF;
  IF (SELECT count(*) FROM site_private.s412_ai_receipts r WHERE r.uid=actor.uid AND r.started_at>=date_trunc('day',now_at,'UTC'))>=30
    OR (SELECT coalesce(sum(units),0) FROM site_private.s412_ai_receipts r WHERE r.site_id=g.site_id AND r.started_at>=date_trunc('day',now_at,'UTC'))+token_reserve>315000
    OR (SELECT coalesce(sum(units),0) FROM site_private.s412_ai_receipts r WHERE r.site_id=g.site_id AND r.started_at>=date_trunc('month',now_at,'UTC'))+token_reserve>3150000
    OR (SELECT coalesce(sum(units),0) FROM site_private.s412_ai_receipts r WHERE r.started_at>=date_trunc('day',now_at,'UTC'))+token_reserve>1260000
    OR (SELECT coalesce(sum(units),0) FROM site_private.s412_ai_receipts r WHERE r.started_at>=date_trunc('month',now_at,'UTC'))+token_reserve>12600000
  THEN RETURN jsonb_build_object('state','quota'); END IF;
  INSERT INTO site_private.s412_ai_receipts VALUES(g.site_id,request_key,g.grant_id,actor.uid,actor.sid,digest_arg,
    gen_random_uuid(),now_at,'pending',token_reserve) RETURNING * INTO prior;
  RETURN jsonb_build_object('state','reserved','permit',prior.permit);
END;
$fn$;
ALTER FUNCTION site_api.s412_ai_admission(text,jsonb) OWNER TO ecv_s412_executor;
REVOKE ALL ON FUNCTION site_api.s412_ai_admission(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA site_api FROM ecv_s412_executor;
-- A separate future installation step must qualify and bind the actual
-- owner-authenticated admission transport and explicitly grant RPC EXECUTE.
COMMIT;
