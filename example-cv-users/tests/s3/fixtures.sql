-- CANDIDATE ONLY. Include inside an approved isolated superuser transaction.
-- Fake Auth rows have no passwords. These are NOT normal JWT/grant fixtures.
CREATE FUNCTION pg_temp.assert_true(value boolean, label text) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
 IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion failed: %', label; END IF;
END;
$fn$;
CREATE FUNCTION pg_temp.expect_error(statement text, expected_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN
  EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS actual = RETURNED_SQLSTATE;
  IF actual <> expected_state THEN RAISE EXCEPTION 'wrong SQLSTATE: expected %, got %', expected_state, actual; END IF;
  RETURN;
 END;
 RAISE EXCEPTION 'statement unexpectedly succeeded';
END;
$fn$;
INSERT INTO auth.users(id, email) VALUES
 ('a3300000-0000-4000-8000-000000000001','alice@example.test'),
 ('a3300000-0000-4000-8000-000000000002','bob@example.test'),
 ('a3300000-0000-4000-8000-000000000003','charlie@example.test');
CREATE FUNCTION pg_temp.make_site(uid uuid, label text, request_key uuid DEFAULT gen_random_uuid()) RETURNS uuid
LANGUAGE plpgsql AS $fn$
DECLARE
 sid uuid := gen_random_uuid();
 operation_id uuid := gen_random_uuid();
 entry_id uuid := gen_random_uuid();
 locale_choice constant text := 'zh';
 zh text := '请填写个人介绍。';
 en text := 'Add your introduction.';
 prior_site uuid;
 prior_digest text;
 request_digest text;
 response jsonb;
 baseline jsonb;
BEGIN
 -- The foundation-only suite cannot call site_api.create_site. Match its
 -- canonical request, bilingual draft and receipt in this temporary helper.
 request_digest := encode(sha256(convert_to(
   'ecv.create_site.v1' || chr(10) || label || chr(10) || locale_choice || chr(10), 'UTF8')), 'hex');
 SELECT r.site_id, r.payload_digest INTO prior_site, prior_digest
 FROM site_private.operation_requests r
 WHERE r.actor_auth_user_id=uid AND r.operation='create_site' AND r.request_id=request_key;
 IF FOUND THEN
  IF prior_digest IS DISTINCT FROM request_digest THEN
   RAISE EXCEPTION 'REQUEST_CONFLICT' USING ERRCODE='PT409';
  END IF;
  RETURN prior_site;
 END IF;
 INSERT INTO site_data.sites(id,owner_auth_user_id) VALUES(sid,uid);
 INSERT INTO site_data.site_members(site_id,auth_user_id,role,state) VALUES(sid,uid,'owner','active');
 INSERT INTO site_data.site_publications(site_id,changed_by) VALUES(sid,uid);
 INSERT INTO site_data.site_domains(site_id,slug,hostname_normalized) VALUES(sid,label,label || '.sites.example.test');
 INSERT INTO site_data.site_locales(site_id,locale) VALUES(sid,'zh'),(sid,'en');
 INSERT INTO site_data.site_settings(site_id,default_locale) VALUES(sid,locale_choice);
 INSERT INTO site_data.section_state(site_id,section_key) VALUES(sid,'introduction');
 INSERT INTO site_data.intro_entries(id,site_id,position) VALUES(entry_id,sid,0);
 INSERT INTO site_data.intro_translations(site_id,parent_id,locale,text) VALUES
 (sid,entry_id,'zh',zh),(sid,entry_id,'en',en);
 response := jsonb_build_object('schema_version',1,'request_id',request_key,'site_id',sid,'persisted',true,
   'publication',jsonb_build_object('state','unpublished','snapshot_id',NULL,'publication_revision',0));
 INSERT INTO site_private.operation_requests(id,site_id,actor_auth_user_id,actor_session_id,operation,request_id,payload_digest,state,result_schema_version,result,expires_at)
 VALUES(operation_id,sid,uid,gen_random_uuid(),'create_site',request_key,request_digest,'succeeded',1,response,
   clock_timestamp()+interval '7 days');
 baseline := jsonb_build_object('schema_version',1,'entries',jsonb_build_array(
   jsonb_build_object('id',entry_id,'position',0,'translations',jsonb_build_object('zh',zh,'en',en))));
 INSERT INTO site_data.draft_revisions(site_id,site_revision,section_key,section_revision,schema_version,payload,digest,actor_auth_user_id,operation_id)
 VALUES(sid,0,'introduction',0,1,baseline,encode(sha256(convert_to(baseline::text,'UTF8')),'hex'),uid,operation_id);
 INSERT INTO site_private.site_audit_events(site_id,actor_auth_user_id,action,section,operation_id,result)
 VALUES(sid,uid,'create_site','introduction',operation_id,'succeeded');
 RETURN sid;
END;
$fn$;
CREATE TEMP TABLE fixture_sites(label text PRIMARY KEY, id uuid NOT NULL);
INSERT INTO fixture_sites VALUES
 ('alice',pg_temp.make_site('a3300000-0000-4000-8000-000000000001','alice')),
 ('bob',pg_temp.make_site('a3300000-0000-4000-8000-000000000002','bob'));
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
