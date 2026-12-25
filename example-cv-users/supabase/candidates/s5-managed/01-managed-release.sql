-- Closed extension of the existing managed private text store. No auth changes,
-- public grants, historical dispatcher modifications, or production activation.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_setting('server_version_num')::int<170012
    OR to_regclass('cv_product_private.s5_runtime') IS NOT NULL
    OR to_regprocedure('cv_product_api.read_introduction(uuid)') IS NULL
    OR to_regprocedure('cv_product_api.read_resume_text(uuid,text)') IS NULL
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure AND prosecdef
       AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""'])
    OR NOT has_function_privilege('ecv_product_writer','cv_product_private.actor(boolean)','EXECUTE')
    OR (SELECT count(*) FROM pg_class WHERE oid IN ('cv_product_private.workspaces'::regclass,
       'cv_product_private.revisions'::regclass) AND relrowsecurity AND relforcerowsecurity AND relkind='r')<>2
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>2
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
       AND (pg_has_role(oid,'ecv_product_writer','SET') OR pg_has_role(oid,'ecv_product_request','SET')))
    -- Installation cannot give the installer new role memberships.
    OR NOT pg_has_role(current_user,'ecv_product_writer','SET')
    OR NOT pg_has_role(current_user,'ecv_product_request','SET')
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
 THEN RAISE EXCEPTION 'S5_PREDECESSOR_MISMATCH' USING ERRCODE='42501'; END IF;
 IF NOT (current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
    AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL) THEN
   -- Only the independently verified non-production target may be considered.
   IF current_database()<>'postgres' OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-release-closed'
      OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
      OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled
          AND project_ref=current_setting('ecv.s5_project',true)
          AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
          AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
          AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
END $guard$;

-- Only an empty test cluster creates a principal. Hosted requires a
-- separately provisioned, unused reader. Do not change installer memberships.
DO $reader$
DECLARE reader_id oid;
BEGIN
 IF current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
    AND current_setting('listen_addresses')='' AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL
 THEN CREATE ROLE ecv_s5_public_reader NOLOGIN NOINHERIT;
 END IF;
 SELECT oid INTO reader_id FROM pg_roles WHERE rolname='ecv_s5_public_reader'
   AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication);
 IF reader_id IS NULL OR NOT pg_has_role(current_user,reader_id,'SET')
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=reader_id OR (roleid=reader_id AND member<>current_user::regrole))
   OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('cv_product_private','cv_product_gate','cv_product_api')
       AND c.relkind IN ('r','p','v','m','f') AND (c.relowner=reader_id OR has_any_column_privilege(reader_id,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
   OR EXISTS(SELECT FROM pg_proc WHERE proowner=reader_id)
 THEN RAISE EXCEPTION 'S5_DEDICATED_READER_REQUIRED' USING ERRCODE='42501'; END IF;
END $reader$;
CREATE TABLE cv_product_private.s5_runtime(
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 closes_at timestamptz, CHECK(enabled=(closes_at IS NOT NULL)),
 -- Only the legacy socket-only fixture may run without a host allowlist.
 -- V4 activation always sets opened_at and pins both accounts to two sites.
 opened_at timestamptz,
 hard_deadline timestamptz,
 site_a uuid, site_b uuid,
 seal_a bytea, seal_b bytea,
 CHECK (
  (opened_at IS NULL AND hard_deadline IS NULL AND site_a IS NULL AND site_b IS NULL
   AND seal_a IS NULL AND seal_b IS NULL
   AND (NOT enabled OR (current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
     AND current_setting('listen_addresses')='' AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL)))
  OR
  (opened_at IS NOT NULL AND hard_deadline IS NOT NULL AND isfinite(opened_at) AND isfinite(hard_deadline)
   AND hard_deadline>opened_at AND hard_deadline<=opened_at+interval '12 hours'
   AND site_a IS NOT NULL AND site_b IS NOT NULL AND site_a<>site_b
   AND seal_a IS NOT NULL AND seal_b IS NOT NULL AND octet_length(seal_a)=32 AND octet_length(seal_b)=32
   AND seal_a<>seal_b AND
   (NOT enabled OR (closes_at>opened_at AND closes_at<=opened_at+interval '90 minutes' AND closes_at<=hard_deadline)))
 )
);
INSERT INTO cv_product_private.s5_runtime(singleton) VALUES(true);
CREATE TABLE cv_product_private.s5_appearances(
 owner_id uuid NOT NULL,site_id uuid NOT NULL,rev bigint NOT NULL CHECK(rev BETWEEN 1 AND 9007199254740991),
 actor_sid uuid NOT NULL,request_id uuid NOT NULL,appearance jsonb NOT NULL,
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,site_id,rev),UNIQUE(owner_id,request_id),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
-- Review records never enter the private history/restore or published event tables.
CREATE TABLE cv_product_private.s5_reviews(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, version_id uuid NOT NULL DEFAULT gen_random_uuid(),
 actor_sid uuid NOT NULL, publication_revision bigint NOT NULL CHECK(publication_revision BETWEEN 0 AND 9007199254740991),
 slug text NOT NULL, contact boolean NOT NULL, links boolean NOT NULL, email boolean NOT NULL,
 saved_basis jsonb NOT NULL, snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,site_id,version_id),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
CREATE INDEX ON cv_product_private.s5_reviews(owner_id,site_id,publication_revision,actor_sid);
-- Immutable J6 pointer transitions also retain original-key receipts. Withdrawal
-- adds a tombstone and advances the pointer without deleting previous snapshots.
CREATE TABLE cv_product_private.s5_events(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, publication_revision bigint NOT NULL CHECK(publication_revision BETWEEN 1 AND 9007199254740991),
 actor_sid uuid NOT NULL, request_id uuid NOT NULL, request_digest text NOT NULL,
 version_id uuid, snapshot_id uuid, snapshot jsonb, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(site_id,publication_revision),UNIQUE(owner_id,request_id),UNIQUE(site_id,snapshot_id),
 CHECK((version_id IS NULL)=(snapshot_id IS NULL) AND (snapshot_id IS NULL)=(snapshot IS NULL)),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,site_id,version_id) REFERENCES cv_product_private.s5_reviews ON DELETE CASCADE
);
CREATE TABLE cv_product_private.s5_addresses(
 owner_id uuid NOT NULL, site_id uuid PRIMARY KEY, slug text COLLATE "C" UNIQUE NOT NULL,
 publication_revision bigint NOT NULL,
 CHECK(slug ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' AND slug NOT LIKE 'xn--%'
    AND slug NOT IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets')),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE,
 FOREIGN KEY(site_id,publication_revision) REFERENCES cv_product_private.s5_events(site_id,publication_revision) ON DELETE CASCADE
);
DO $acl$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['s5_runtime','s5_addresses','s5_appearances','s5_reviews','s5_events'] LOOP
   EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
   EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
   EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request',tab);
   IF tab='s5_runtime' THEN CONTINUE; END IF;
   EXECUTE format('GRANT SELECT,INSERT ON cv_product_private.%I TO ecv_product_writer',tab);
   EXECUTE format('CREATE POLICY s5_owner ON cv_product_private.%I TO ecv_product_writer
     USING(owner_id=(SELECT cv_product_private.actor(false)))
     WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)))',tab);
 END LOOP;
END $acl$;
GRANT UPDATE(publication_revision) ON cv_product_private.s5_addresses TO ecv_product_writer;
GRANT SELECT ON cv_product_private.s5_runtime TO ecv_product_writer;
GRANT SELECT(singleton,enabled,opened_at,closes_at,site_a,site_b) ON cv_product_private.s5_runtime TO ecv_s5_public_reader;
CREATE POLICY s5_gate ON cv_product_private.s5_runtime FOR SELECT TO ecv_product_writer,ecv_s5_public_reader USING(singleton);
CREATE POLICY s5_stop ON cv_product_private.s5_runtime TO postgres USING(singleton) WITH CHECK(singleton);
GRANT USAGE ON SCHEMA cv_product_private,cv_product_api TO ecv_s5_public_reader;
GRANT SELECT(site_id,slug,publication_revision) ON cv_product_private.s5_addresses TO ecv_s5_public_reader;
GRANT SELECT(site_id,publication_revision,snapshot_id,snapshot) ON cv_product_private.s5_events TO ecv_s5_public_reader;
CREATE POLICY s5_address ON cv_product_private.s5_addresses FOR SELECT TO ecv_s5_public_reader
 USING(EXISTS(SELECT FROM cv_product_private.s5_runtime w WHERE w.enabled AND w.closes_at>clock_timestamp()
   AND (w.opened_at IS NULL OR (w.opened_at<=clock_timestamp() AND site_id IN (w.site_a,w.site_b)))));
CREATE POLICY s5_current ON cv_product_private.s5_events FOR SELECT TO ecv_s5_public_reader
 USING(snapshot_id IS NOT NULL AND EXISTS(SELECT FROM cv_product_private.s5_addresses a
    WHERE (a.site_id,a.publication_revision)=(s5_events.site_id,s5_events.publication_revision)));

-- Transient object-creation rights are removed before commit.

GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer,ecv_s5_public_reader;
SET LOCAL ROLE ecv_s5_public_reader;
CREATE FUNCTION cv_product_private.s5_taken(candidate text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_product_private.s5_addresses WHERE slug=candidate)
$$;
REVOKE ALL ON FUNCTION cv_product_private.s5_taken(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_private.s5_taken(text) TO ecv_product_writer;

CREATE FUNCTION cv_product_api.s5_public(hostname text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE enabled AND closes_at>clock_timestamp())
 THEN RAISE SQLSTATE 'PT503'; END IF;
 IF hostname IS NULL OR hostname COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$'
 THEN RAISE SQLSTATE 'PT404'; END IF;
 SELECT jsonb_build_object('origin','https://'||hostname,'siteId',e.site_id,'snapshotId',e.snapshot_id,
    'publicationRevision',e.publication_revision,'snapshot',e.snapshot,'references','[]'::jsonb) INTO result
 FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,publication_revision)
 WHERE a.slug=split_part(hostname,'.',1) AND e.snapshot_id IS NOT NULL;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE enabled AND closes_at>clock_timestamp())
 THEN RAISE SQLSTATE 'PT503'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION cv_product_api.s5_public(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_api.s5_public(text) TO ecv_product_request;
RESET ROLE;
SET LOCAL ROLE ecv_product_writer;
CREATE FUNCTION cv_product_private.s5_lock(target uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE u uuid:=cv_product_private.actor();
BEGIN
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 -- Same account lock as cv_product_private.save. Recheck the actor after waiting.
 PERFORM pg_advisory_xact_lock(3304,hashtext(u::text));
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE enabled AND closes_at>clock_timestamp())
 THEN RAISE SQLSTATE 'PT503'; END IF;
 -- Existing actor() has already verified the live session. A refreshed
 -- token from a password login before this window cannot acquire a new PIN.
 IF NOT EXISTS(
   SELECT FROM cv_product_private.s5_runtime w
   WHERE w.enabled AND w.closes_at>clock_timestamp()
     AND (w.opened_at IS NULL OR (
       w.opened_at<=clock_timestamp()
       AND ((target=w.site_a AND w.seal_a=sha256(uuid_send(u)||uuid_send(target)))
          OR (target=w.site_b AND w.seal_b=sha256(uuid_send(u)||uuid_send(target))))
       AND EXISTS(
         SELECT FROM jsonb_array_elements(nullif(current_setting('request.jwt.claims',true),'')::jsonb->'amr') a
         WHERE a->>'method'='password' AND jsonb_typeof(a->'timestamp')='number'
          AND a->>'timestamp' ~ '^[0-9]{1,12}$'
          AND (a->>'timestamp')::bigint>=ceil(extract(epoch FROM w.opened_at))
          AND (a->>'timestamp')::bigint<=extract(epoch FROM clock_timestamp())
       )
     )))
 THEN RAISE insufficient_privilege; END IF;
 IF u IS NULL OR u IS DISTINCT FROM cv_product_private.actor() OR NOT EXISTS(
   SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 RETURN u;
END $$;
REVOKE ALL ON FUNCTION cv_product_private.s5_lock(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION cv_product_api.s5_appearance(target uuid,action text,command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=cv_product_private.s5_lock(target); sid uuid:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 prior cv_product_private.s5_appearances%ROWTYPE; style jsonb; current_rev bigint; request_key uuid;
BEGIN
 SELECT * INTO prior FROM cv_product_private.s5_appearances a WHERE a.owner_id=u AND a.site_id=target ORDER BY rev DESC LIMIT 1;
 IF action='read' AND command IS NULL THEN
  RETURN jsonb_build_object('siteId',target,'revision',coalesce(prior.rev,0),'appearance',prior.appearance);
 END IF;
 IF action IS NULL OR action NOT IN ('save','receipt') OR jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR octet_length(command::text)>4096 OR NOT command ?& ARRAY['requestId','expectedRevision','appearance']
    OR command-ARRAY['requestId','expectedRevision','appearance']<>'{}'::jsonb
    OR coalesce(command->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(command->'expectedRevision') IS DISTINCT FROM 'number'
    OR command->>'expectedRevision' !~ '^[0-9]{1,16}$' OR (command->>'expectedRevision')::bigint>=9007199254740991
 THEN RAISE invalid_parameter_value; END IF;
 style:=command->'appearance';
 IF jsonb_typeof(style) IS DISTINCT FROM 'object'
    OR style-ARRAY['palette','font','layout','hidden','customColors','customFonts']<>'{}'::jsonb
    OR coalesce(style->>'palette','') NOT IN ('default','evergreen','indigo','white','custom')
    OR coalesce(style->>'font','') NOT IN ('default','reading','custom')
    OR coalesce(style->>'layout','') NOT IN ('default','compact')
    OR jsonb_typeof(style->'hidden') IS DISTINCT FROM 'array'
    OR NOT style->'hidden' <@ '["introduction","education","experience","projects","skills","awards"]'::jsonb
    OR jsonb_array_length(style->'hidden')<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(style->'hidden'))
    OR jsonb_typeof(style->'customColors') IS DISTINCT FROM 'object'
    OR (style->'customColors')-ARRAY['background','accent']<>'{}'::jsonb
    OR coalesce(style#>>'{customColors,accent}','') !~ '^#[a-f0-9]{6}$'
    OR coalesce(style#>>'{customColors,background}','') !~ '^#[a-f0-9]{6}$'
    OR jsonb_typeof(style->'customFonts') IS DISTINCT FROM 'object'
    OR (style->'customFonts')-ARRAY['zh','en','heading']<>'{}'::jsonb
    OR coalesce(style#>>'{customFonts,zh}','') NOT IN ('system','song','kai')
    OR coalesce(style#>>'{customFonts,en}','') NOT IN ('system','arial','georgia','times')
    OR coalesce(style#>>'{customFonts,heading}','') NOT IN ('sans','serif')
 THEN RAISE invalid_parameter_value; END IF;
 current_rev:=coalesce(prior.rev,0);
 request_key:=(command->>'requestId')::uuid;
 SELECT * INTO prior FROM cv_product_private.s5_appearances a WHERE a.owner_id=u AND a.request_id=request_key;
 IF FOUND THEN
  IF (prior.site_id,prior.actor_sid) IS DISTINCT FROM (target,sid) THEN RAISE insufficient_privilege; END IF;
  IF prior.appearance IS DISTINCT FROM style OR prior.rev<>(command->>'expectedRevision')::bigint+1
  THEN RAISE SQLSTATE 'PT409'; END IF;
 ELSIF action='receipt' THEN RETURN jsonb_build_object('state','unknown');
 ELSE
  IF current_rev<>(command->>'expectedRevision')::bigint THEN RAISE SQLSTATE 'PT409'; END IF;
  INSERT INTO cv_product_private.s5_appearances(owner_id,site_id,rev,actor_sid,request_id,appearance)
    VALUES(u,target,current_rev+1,sid,request_key,style) RETURNING * INTO prior;
 END IF;
 PERFORM cv_product_private.s5_lock(target);
 RETURN jsonb_build_object('state','saved','requestId',request_key,'snapshot',
   jsonb_build_object('siteId',target,'revision',prior.rev,'appearance',prior.appearance));
END $$;
REVOKE ALL ON FUNCTION cv_product_api.s5_appearance(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_api.s5_appearance(uuid,text,jsonb) TO ecv_product_request;

-- J5 material layout and S5 redaction policy. Keep the unredacted revision
-- vector only in the private review, never in a response to the public reader.
CREATE FUNCTION cv_product_private.s5_material(target uuid,contact boolean,links boolean,email boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
 u uuid:=cv_product_private.actor();
 style jsonb:=cv_product_api.s5_appearance(target,'read',NULL);
 hidden jsonb:=coalesce(style#>'{appearance,hidden}','[]'::jsonb);
 parts jsonb:='{}'; revisions jsonb:='{}'; intro jsonb:='{"schema_version":1,"entries":[]}';
 saved_sections jsonb:='{}'; saved_intro bigint:=0;
 iv bigint:=0; item record; data jsonb; lang text; k text;
 titles jsonb:='{"education":"educationLabel","experience":"experienceLabel","projects":"projectHeading","skills":"skillsLabel","awards":"honorsLabel"}';
BEGIN
 FOR item IN
  SELECT keys.k AS section,r.rev AS revision,r.content FROM unnest(ARRAY[
    'introduction','profile','education','experience','projects','skills','awards','contact','links','site-text'
  ]) keys(k) LEFT JOIN LATERAL (
    SELECT t.rev,t.content FROM cv_product_private.revisions t
     WHERE t.owner_id=u AND t.site_id=target AND t.section=keys.k ORDER BY t.rev DESC LIMIT 1
  ) r ON true
 LOOP
  IF item.section='introduction' THEN saved_intro:=coalesce(item.revision,0);
  ELSE saved_sections:=saved_sections||jsonb_build_object(item.section,coalesce(item.revision,0)); END IF;
  data:=item.content;
  IF hidden ? item.section OR (item.section='links' AND NOT (links OR email)) OR (item.section='contact' AND NOT contact)
  THEN data:=NULL; END IF;
  IF item.section='introduction' THEN
   IF data IS NOT NULL THEN intro:=data; iv:=item.revision; END IF;
   CONTINUE;
  END IF;
  IF item.section='links' AND data IS NOT NULL THEN
   IF NOT email THEN
    data:=jsonb_set(jsonb_set(data,'{shared,email}','""'),'{shared,emailLabel}','""');
   END IF;
   IF NOT links THEN
    data:=jsonb_set(data,'{translations}','{}');
    data:=jsonb_set(data,'{shared}',(data->'shared')||
      '{"github":"","githubLabel":"","linkedInDisplayName":"","linkedInLabel":""}'::jsonb);
   END IF;
  END IF;
  FOREACH lang IN ARRAY ARRAY['zh','en'] LOOP
   IF item.section='profile' THEN
    IF NOT contact THEN
     data:=jsonb_set(data,ARRAY['translations',lang,'contactFocusHeading'],'""');
     data:=jsonb_set(data,ARRAY['translations',lang,'contactStatusHeading'],'""');
    END IF;
    IF NOT email THEN data:=jsonb_set(data,ARRAY['translations',lang,'emailActionLabel'],'""'); END IF;
    data:=jsonb_set(data,ARRAY['translations',lang,'avatarLabel'],'""');
   ELSIF item.section='site-text' THEN
    data:=data #- ARRAY['translations',lang,'portfolioLabel'];
    IF NOT contact THEN data:=data #- ARRAY['navigation',lang,'contact']; END IF;
    FOR k IN SELECT jsonb_array_elements_text(hidden) LOOP
     data:=data #- ARRAY['navigation',lang,k];
     IF titles ? k THEN data:=data #- ARRAY['translations',lang,titles->>k]; END IF;
     IF k='projects' THEN data:=data #- ARRAY['translations',lang,'kaggleLabel']; END IF;
    END LOOP;
   END IF;
  END LOOP;
  parts:=parts||jsonb_build_object(item.section,data);
  revisions:=revisions||jsonb_build_object(item.section,CASE WHEN data IS NULL THEN 0 ELSE item.revision END);
 END LOOP;
 RETURN jsonb_build_object(
   'savedBasis',jsonb_build_object('introduction',saved_intro,'sections',saved_sections),
   'snapshot',jsonb_build_object(
    'basis',jsonb_build_object('siteId',target,'introduction',iv,'sections',revisions,
      'appearance',style->'revision','methodPairs',0,'files',0),
    'material',jsonb_build_object('introduction',intro,'sections',parts,'appearance',style->'appearance',
      'files','[]'::jsonb,'methodPairs','[]'::jsonb)));
END $$;
REVOKE ALL ON FUNCTION cv_product_private.s5_material(uuid,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION cv_product_private.s5_receipt(event cv_product_private.s5_events) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('state','confirmed','receipt',jsonb_build_object(
   'site_id',event.site_id,'requestId',event.request_id,'digest',event.request_digest,'changed',true,
   'pointer',jsonb_build_object('revision',event.publication_revision,'snapshotId',event.snapshot_id)))
$$;
REVOKE ALL ON FUNCTION cv_product_private.s5_receipt(cv_product_private.s5_events) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION cv_product_api.s5_release(target uuid,view_key text,command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 u uuid:=cv_product_private.s5_lock(target); sid uuid:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 current_event cv_product_private.s5_events%ROWTYPE; event cv_product_private.s5_events%ROWTYPE;
 last_review cv_product_private.s5_reviews%ROWTYPE; prepared cv_product_private.s5_reviews%ROWTYPE;
 status jsonb; captured jsonb; fresh_snapshot jsonb; addr text; desired text;
 revision bigint:=0; published_at timestamptz; pending boolean:=false;
 request_key uuid; source uuid; snap_id uuid; d text;
BEGIN
 -- Private read only. Batch the same ten managed DTOs under one actor
 -- lock, so a double-read preflight does not require 24 remote calls.
 IF view_key='source' THEN
  IF command IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('siteId',target,'introduction',cv_product_api.read_introduction(target),
    'sections',(SELECT jsonb_agg(cv_product_api.read_resume_text(target,k))
      FROM unnest(ARRAY['profile','contact','links','site-text','education','experience','projects','skills','awards']) AS t(k)));
 END IF;
 SELECT a.slug,a.publication_revision INTO addr,revision
   FROM cv_product_private.s5_addresses a WHERE a.owner_id=u AND a.site_id=target;
 IF FOUND THEN
  SELECT * INTO STRICT current_event FROM cv_product_private.s5_events e
   WHERE e.owner_id=u AND e.site_id=target AND e.publication_revision=revision;
  SELECT * INTO STRICT event FROM cv_product_private.s5_events e
   WHERE e.owner_id=u AND e.site_id=target AND e.snapshot_id IS NOT NULL ORDER BY e.publication_revision DESC LIMIT 1;
  published_at:=event.changed_at;
  SELECT * INTO STRICT last_review FROM cv_product_private.s5_reviews r
   WHERE r.owner_id=u AND r.site_id=target AND r.version_id=event.version_id;
 ELSE revision:=0;
 END IF;
 status:=jsonb_build_object('siteId',target,'revision',revision,'snapshotId',current_event.snapshot_id,
    'sourceVersionId',current_event.version_id,'verifiedOrigin','https://'||addr||'.sites.example.test');
 IF view_key IN ('status','details') THEN
  IF command IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
  IF view_key='status' THEN RETURN status; END IF;
  IF current_event.snapshot_id IS NOT NULL THEN
   captured:=cv_product_private.s5_material(target,last_review.contact,last_review.links,last_review.email);
   pending:=(captured#>'{snapshot,material}') IS DISTINCT FROM (current_event.snapshot->'material');
  END IF;
  RETURN jsonb_build_object('status',status,'slug',addr,'contact',coalesce(last_review.contact,false),
    'links',coalesce(last_review.links,false),'email',coalesce(last_review.email,false),
    'publishedAt',to_char(published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'changedAt',to_char(current_event.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'pendingChanges',pending);
 END IF;
 IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR octet_length(command::text)>4096
 THEN RAISE invalid_parameter_value; END IF;
 IF view_key='review' THEN
  desired:=command->>'slug';
  IF jsonb_typeof(command->'slug') IS DISTINCT FROM 'string' OR jsonb_typeof(command->'contact') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(command->'email') IS DISTINCT FROM 'boolean' OR jsonb_typeof(command->'links') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(command->'revision') IS DISTINCT FROM 'number' OR jsonb_typeof(command->'basis') IS DISTINCT FROM 'object'
     OR command-ARRAY['slug','contact','links','email','revision','basis']<>'{}'::jsonb
     OR desired COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' OR desired LIKE 'xn--%'
     OR desired IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets')
  THEN RAISE invalid_parameter_value; END IF;
  IF command->'revision'<>to_jsonb(revision) OR addr<>desired OR (addr IS NULL AND cv_product_private.s5_taken(desired))
  THEN RAISE SQLSTATE 'PT409'; END IF;
  captured:=cv_product_private.s5_material(target,(command->>'contact')::boolean,
    (command->>'links')::boolean,(command->>'email')::boolean);
  IF captured->'savedBasis' IS DISTINCT FROM command->'basis' THEN RAISE SQLSTATE 'PT409'; END IF;
  fresh_snapshot:=captured->'snapshot';
  IF octet_length(fresh_snapshot::text)>1900000 OR NOT EXISTS(
    SELECT FROM jsonb_each(fresh_snapshot#>'{material,sections,profile,translations}') t WHERE t.key IN ('zh','en')
      AND jsonb_typeof(t.value->'name')='string'
      AND btrim(t.value->>'name',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>'')
  THEN RAISE invalid_parameter_value; END IF;
  SELECT r.version_id INTO source FROM cv_product_private.s5_reviews r
   WHERE r.owner_id=u AND r.site_id=target AND r.actor_sid=sid AND r.publication_revision=revision
     AND r.slug=desired AND r.contact=(command->>'contact')::boolean AND r.links=(command->>'links')::boolean
     AND r.email=(command->>'email')::boolean AND r.saved_basis=command->'basis' AND r.snapshot=fresh_snapshot LIMIT 1;
  IF NOT FOUND THEN
   INSERT INTO cv_product_private.s5_reviews(owner_id,site_id,actor_sid,publication_revision,slug,contact,links,email,saved_basis,snapshot)
    VALUES(u,target,sid,revision,desired,(command->>'contact')::boolean,(command->>'links')::boolean,
      (command->>'email')::boolean,command->'basis',fresh_snapshot) RETURNING version_id INTO source;
  END IF;
  PERFORM cv_product_private.s5_lock(target);
  RETURN jsonb_build_object('versionId',source,'revision',revision,'origin','https://'||desired||'.sites.example.test','snapshot',fresh_snapshot);
 END IF;

 IF view_key IS NULL OR view_key NOT IN ('submit','receipt')
    OR NOT command ?& ARRAY['action','requestId','publicationRevision','sourceVersionId']
    OR command-ARRAY['action','requestId','publicationRevision','sourceVersionId']<>'{}'::jsonb
    OR coalesce(command->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(command->>'action','') NOT IN ('publish','withdraw')
    OR jsonb_typeof(command->'publicationRevision') IS DISTINCT FROM 'number'
    OR command->>'publicationRevision' !~ '^[0-9]{1,16}$'
    OR (command->>'action'='withdraw' AND command->'sourceVersionId' IS DISTINCT FROM 'null'::jsonb)
    OR (command->>'action'='publish' AND coalesce(command->>'sourceVersionId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
 THEN RAISE invalid_parameter_value; END IF;
 request_key:=(command->>'requestId')::uuid;
 d:=encode(sha256(convert_to(jsonb_build_array('s5-v1',u,sid,target,command)::text,'UTF8')),'hex');
 -- Reconcile before CAS. A previous successful receipt remains valid after later saves.
 SELECT * INTO event FROM cv_product_private.s5_events e WHERE e.owner_id=u AND e.request_id=request_key;
 IF FOUND THEN
  IF event.actor_sid<>sid OR event.site_id<>target THEN RAISE insufficient_privilege; END IF;
  IF event.request_digest<>d THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN cv_product_private.s5_receipt(event);
 END IF;
 IF view_key='receipt' THEN RETURN jsonb_build_object('state','unknown'); END IF;
 IF (command->>'publicationRevision')::bigint<>revision OR revision>=9007199254740991 THEN RAISE SQLSTATE 'PT409'; END IF;
 IF command->>'action'='publish' THEN
  source:=(command->>'sourceVersionId')::uuid;
  SELECT * INTO prepared FROM cv_product_private.s5_reviews r
   WHERE r.site_id=target AND r.owner_id=u AND r.actor_sid=sid AND r.version_id=source;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF prepared.publication_revision<>revision OR prepared.slug<>addr THEN RAISE SQLSTATE 'PT409'; END IF;
  captured:=cv_product_private.s5_material(target,prepared.contact,prepared.links,prepared.email);
  IF captured->'savedBasis' IS DISTINCT FROM prepared.saved_basis OR captured->'snapshot' IS DISTINCT FROM prepared.snapshot
     OR (current_event.snapshot->'material'=prepared.snapshot->'material' AND
          (last_review.contact,last_review.links,last_review.email)=(prepared.contact,prepared.links,prepared.email))
  THEN RAISE SQLSTATE 'PT409'; END IF;
  fresh_snapshot:=prepared.snapshot;
  snap_id:=gen_random_uuid();
 ELSIF current_event.snapshot_id IS NULL THEN RAISE SQLSTATE 'PT409';
 END IF;
 INSERT INTO cv_product_private.s5_events(owner_id,site_id,publication_revision,actor_sid,request_id,
   request_digest,version_id,snapshot_id,snapshot)
  VALUES(u,target,revision+1,sid,request_key,d,source,snap_id,fresh_snapshot) RETURNING * INTO event;
 IF addr IS NULL THEN
  INSERT INTO cv_product_private.s5_addresses VALUES(u,target,prepared.slug,revision+1) ON CONFLICT DO NOTHING;
 ELSE
  UPDATE cv_product_private.s5_addresses a SET publication_revision=revision+1
    WHERE a.owner_id=u AND a.site_id=target AND a.publication_revision=revision;
 END IF;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 -- A competing first claim may have blocked on the unique index until after expiry.
 PERFORM cv_product_private.s5_lock(target);
 RETURN cv_product_private.s5_receipt(event);
END $$;
REVOKE ALL ON FUNCTION cv_product_api.s5_release(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_api.s5_release(uuid,text,jsonb) TO ecv_product_request;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer,ecv_s5_public_reader;

DO $closed$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace IN ('cv_product_private'::regnamespace,'cv_product_api'::regnamespace)
     AND left(p.proname,3)='s5_' AND p.proname<>'s5_test_session'
     AND (p.proconfig IS DISTINCT FROM ARRAY['search_path=""'] OR EXISTS(SELECT FROM
       unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api']) r
       WHERE has_function_privilege(r,p.oid,'EXECUTE'))
       OR has_function_privilege('ecv_product_request',p.oid,'EXECUTE') IS DISTINCT FROM (p.pronamespace='cv_product_api'::regnamespace)))
 THEN RAISE insufficient_privilege; END IF;
END $closed$;
COMMIT;
