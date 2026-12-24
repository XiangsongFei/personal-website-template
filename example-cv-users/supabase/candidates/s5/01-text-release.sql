-- Local-only extension of J5 text versions and the J6 release transaction.
-- No direct client grants. The trusted private gateway supplies verified identity.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$ BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_setting('listen_addresses')<>''
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'local-text-only' OR inet_server_addr() IS NOT NULL
    OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled)
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
 THEN RAISE EXCEPTION 'S5_CLOSED_LOCAL_REQUIRED'; END IF;
END $$;

CREATE TABLE site_private.s5_text_reviews(
 site_id uuid NOT NULL,version_id uuid NOT NULL,publication_revision bigint NOT NULL CHECK(publication_revision>=0),
 slug text NOT NULL CHECK(slug COLLATE "C" ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' AND slug NOT LIKE 'xn--%'
  AND slug NOT IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets')),
 contact boolean NOT NULL,links boolean NOT NULL,email boolean NOT NULL,
 PRIMARY KEY(site_id,version_id),FOREIGN KEY(site_id,version_id) REFERENCES site_private.j5_site_versions
);
ALTER TABLE site_private.s5_text_reviews OWNER TO ecv_s3_owner;
ALTER TABLE site_private.s5_text_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s5_text_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY own ON site_private.s5_text_reviews TO ecv_s3_command_writer
 USING(site_private.business_site_complete(site_id) AND site_private.business_qualified());
GRANT SELECT,INSERT ON site_private.s5_text_reviews TO ecv_s3_command_writer;
CREATE TRIGGER s5_review_immutable BEFORE UPDATE OR DELETE ON site_private.s5_text_reviews
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();

-- Capture from saved rows only. Suppress hidden data before crossing the
-- projection boundary, including labels that live in other sections.
CREATE FUNCTION site_private.s5_text_material(target uuid,contact boolean,links boolean,email boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
 style jsonb:=site_api.j5_owner_appearance(target,'read',NULL);
 hidden jsonb:=coalesce(style#>'{appearance,hidden}','[]'::jsonb);
 parts jsonb:='{}'; revisions jsonb:='{}'; intro jsonb:='{"schema_version":1,"entries":[]}';
 iv bigint:=0; item record; data jsonb; lang text; k text;
 titles jsonb:='{"education":"educationLabel","experience":"experienceLabel","projects":"projectHeading","skills":"skillsLabel","awards":"honorsLabel"}';
BEGIN
 FOR item IN
  SELECT keys.k AS section,r.revision,r.content FROM unnest(ARRAY[
    'introduction','profile','education','experience','projects','skills','awards','contact','links','site-text'
  ]) keys(k) LEFT JOIN LATERAL (
    SELECT t.revision,t.content FROM site_private.resume_text_revisions t
     WHERE t.site_id=target AND t.section=keys.k ORDER BY t.revision DESC LIMIT 1
  ) r ON true
 LOOP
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
   'basis',jsonb_build_object('siteId',target,'introduction',iv,'sections',revisions,
     'appearance',style->'revision','methodPairs',0,'files',0),
   'material',jsonb_build_object('introduction',intro,'sections',parts,'appearance',style->'appearance',
     'files','[]'::jsonb,'methodPairs','[]'::jsonb));
END $$;

CREATE FUNCTION site_api.s5_text_release(target uuid,view_key text,command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who record; status jsonb; snapshot jsonb; source uuid; origin text; host text; revision bigint;
 addr text; show_contact boolean; show_links boolean; show_email boolean; result jsonb; published_at timestamptz;
 prepared site_private.s5_text_reviews%ROWTYPE; saved site_private.j5_site_versions%ROWTYPE;
BEGIN
 SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
 -- Reuse J6 gate, current verified address, ownership and site/publication locks.
 status:=site_api.j6_owner_release(target,'status',NULL);
 revision:=(status->>'revision')::bigint;
 origin:=status->>'verifiedOrigin';
 IF view_key='status' THEN RETURN status; END IF;
 IF view_key='details' THEN
  SELECT m.source_version_id,h.changed_at INTO source,published_at
   FROM site_private.publication_revisions h JOIN site_private.j6_release_material m
    ON (m.site_id,m.snapshot_id)=(h.site_id,h.snapshot_id)
   WHERE h.site_id=target AND h.state='published' ORDER BY h.publication_revision DESC LIMIT 1;
  IF source IS NOT NULL THEN
   SELECT * INTO STRICT prepared FROM site_private.s5_text_reviews x WHERE (x.site_id,x.version_id)=(target,source);
   SELECT * INTO STRICT saved FROM site_private.j5_site_versions v WHERE (v.site_id,v.version_id)=(target,source);
   IF origin IS DISTINCT FROM 'https://'||prepared.slug||'.sites.example.test' THEN RAISE insufficient_privilege; END IF;
   IF status->>'snapshotId' IS NOT NULL THEN
    snapshot:=site_private.s5_text_material(target,prepared.contact,prepared.links,prepared.email);
   END IF;
  END IF;
  RETURN jsonb_build_object('status',status,'slug',prepared.slug,'contact',coalesce(prepared.contact,false),
   'links',coalesce(prepared.links,false),'email',coalesce(prepared.email,false),'publishedAt',to_char(published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'changedAt',(SELECT to_char(p.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     FROM site_data.site_publications p WHERE p.site_id=target),
   'pendingChanges',snapshot IS NOT NULL AND snapshot->'basis' IS DISTINCT FROM saved.basis);
 ELSIF view_key='review' THEN
  IF jsonb_typeof(command->'slug') IS DISTINCT FROM 'string' OR jsonb_typeof(command->'contact') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(command->'email') IS DISTINCT FROM 'boolean' OR jsonb_typeof(command->'links') IS DISTINCT FROM 'boolean' OR
     command-ARRAY['slug','contact','links','email','revision']<>'{}'::jsonb
  THEN RAISE invalid_parameter_value; END IF;
  addr:=command->>'slug'; host:=addr||'.sites.example.test';
  IF site_private.s36_uint(command->'revision')<>revision OR (origin IS NOT NULL AND origin<>'https://'||host)
     OR EXISTS(SELECT FROM site_data.site_domains d WHERE d.hostname_normalized=host AND d.site_id<>target)
  THEN RAISE SQLSTATE 'PT409'; END IF;
  show_contact:=(command->>'contact')::boolean; show_email:=(command->>'email')::boolean; show_links:=(command->>'links')::boolean;
  snapshot:=site_private.s5_text_material(target,show_contact,show_links,show_email);
  IF NOT EXISTS(SELECT FROM jsonb_each(snapshot#>'{material,sections,profile,translations}') t
    -- Match String.trim even under PostgreSQL's C locale.
    WHERE btrim(t.value->>'name',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>'')
  THEN RAISE invalid_parameter_value; END IF;
  -- The site lock serializes preparation too. Reopening the same dialog
  -- for an unchanged selection in the same session reuses its immutable ID.
  SELECT v.version_id INTO source FROM site_private.s5_text_reviews x
    JOIN site_private.j5_site_versions v USING(site_id,version_id)
    WHERE x.site_id=target AND x.publication_revision=revision AND v.actor_sid=who.sid
     AND (x.slug,x.contact,x.links,x.email)=(addr,show_contact,show_links,show_email)
     AND v.basis=snapshot->'basis' AND v.material=snapshot->'material' LIMIT 1;
  IF NOT FOUND THEN
   INSERT INTO site_private.j5_site_versions(site_id,name,actor_uid,actor_sid,request_id,request_digest,basis,material)
   VALUES(target,'Text release review',who.uid,who.sid,gen_random_uuid(),encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),
    snapshot->'basis',snapshot->'material') RETURNING version_id INTO source;
   INSERT INTO site_private.s5_text_reviews VALUES(target,source,revision,addr,show_contact,show_links,show_email);
  END IF;
  RETURN jsonb_build_object('versionId',source,'revision',revision,'origin','https://'||host,'snapshot',snapshot);
 ELSIF view_key IS DISTINCT FROM 'submit' AND view_key IS DISTINCT FROM 'receipt' THEN RAISE invalid_parameter_value;
 END IF;

 -- A committed retry must survive subsequent private saves and withdrawal.
 result:=site_api.j6_owner_release(target,'receipt',command);
 IF view_key='receipt' OR result->>'state'='confirmed' THEN RETURN result; END IF;
 IF site_private.s36_uint(command->'publicationRevision')<>revision THEN RAISE SQLSTATE 'PT409'; END IF;
 IF command->>'action'='publish' THEN
  source:=(command->>'sourceVersionId')::uuid;
  SELECT * INTO saved FROM site_private.j5_site_versions v WHERE (v.site_id,v.version_id)=(target,source);
  IF NOT FOUND OR (saved.actor_uid,saved.actor_sid) IS DISTINCT FROM (who.uid,who.sid) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO prepared FROM site_private.s5_text_reviews x WHERE (x.site_id,x.version_id)=(target,source);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF prepared.publication_revision<>revision THEN RAISE SQLSTATE 'PT409'; END IF;
  snapshot:=site_private.s5_text_material(target,prepared.contact,prepared.links,prepared.email);
  IF snapshot->'basis' IS DISTINCT FROM saved.basis OR snapshot->'material' IS DISTINCT FROM saved.material
    OR EXISTS(SELECT FROM site_private.j5_site_versions v JOIN site_private.s5_text_reviews x USING(site_id,version_id)
      WHERE v.site_id=target AND v.version_id=(status->>'sourceVersionId')::uuid AND v.basis=saved.basis
        AND (x.contact,x.links,x.email)=(prepared.contact,prepared.links,prepared.email))
  THEN RAISE SQLSTATE 'PT409'; END IF;
  host:=prepared.slug||'.sites.example.test';
  IF origin IS NULL THEN
   INSERT INTO site_data.site_domains(site_id,hostname_normalized,state,is_primary,verified_at)
    VALUES(target,host,'active',true,clock_timestamp()) ON CONFLICT DO NOTHING;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  ELSIF origin<>'https://'||host THEN RAISE SQLSTATE 'PT409';
  END IF;
 ELSIF status->>'snapshotId' IS NULL THEN RAISE SQLSTATE 'PT409';
 END IF;
 RETURN site_api.j6_owner_release(target,'submit',command);
END $$;
ALTER FUNCTION site_api.s5_text_release(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s5_text_material(uuid,boolean,boolean,boolean),site_api.s5_text_release(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_private.s5_text_material(uuid,boolean,boolean,boolean) TO ecv_s3_command_writer;
GRANT EXECUTE ON FUNCTION site_api.s5_text_release(uuid,text,jsonb) TO s5_gateway;
GRANT EXECUTE ON FUNCTION site_api.j6_current_public_release(text) TO s5_visitor;
COMMIT;
