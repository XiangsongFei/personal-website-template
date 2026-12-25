CREATE FUNCTION cv_product_private.s5_rename_address(target uuid,action text,command jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' SET lock_timeout='1500ms' AS $rename$
DECLARE
 u uuid; sid uuid:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 d cv_product_private.s5_domains%ROWTYPE; a cv_product_private.s5_addresses%ROWTYPE;
 r cv_product_private.s5_address_changes%ROWTYPE;
 e cv_product_private.s5_events%ROWTYPE; c cv_product_private.s5_confirmations%ROWTYPE;
 cfg cv_product_private.s5_policy%ROWTYPE; enabled boolean:=false; has_pointer boolean:=false;
 desired text; request_key uuid; hash text; hits int;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST' THEN RAISE insufficient_privilege; END IF;
 -- Acquire exclusive before s5_lock's shared lock; never upgrade two shared
 -- holders concurrently. Ordinary reservation, public reads, publication and
 -- operator controls use the same interlock. Failed races roll back atomically.
 IF action='rename' THEN PERFORM pg_advisory_xact_lock(3303,55); END IF;
 u:=cv_product_private.s5_lock(target);
 IF action NOT IN ('rename-status','rename-check','rename','rename-receipt') OR action IS NULL THEN RAISE invalid_parameter_value; END IF;
 IF action IN ('rename','rename-receipt') THEN
   IF jsonb_typeof(command) IS DISTINCT FROM 'object'
     OR NOT command ?& ARRAY['slug','oldSlug','oldState','publicationRevision','snapshotId','requestId','accept']
     OR command-ARRAY['slug','oldSlug','oldState','publicationRevision','snapshotId','requestId','accept']<>'{}'::jsonb
     OR command->'accept' IS DISTINCT FROM 'true'::jsonb
     OR jsonb_typeof(command->'oldSlug') IS DISTINCT FROM 'string'
     OR jsonb_typeof(command->'oldState') IS DISTINCT FROM 'string'
     OR command->>'oldState' NOT IN ('reserved','verified')
     OR jsonb_typeof(command->'publicationRevision') IS DISTINCT FROM 'number'
     OR command->>'publicationRevision' !~ '^[0-9]{1,16}$'
     OR (command->>'publicationRevision')::numeric>9007199254740991
     OR coalesce(command->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
     OR (command->'snapshotId' IS DISTINCT FROM 'null'::jsonb AND coalesce(command->>'snapshotId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
   THEN RAISE invalid_parameter_value; END IF;
   request_key:=(command->>'requestId')::uuid;
   hash:=encode(sha256(convert_to(jsonb_build_array('s5-rename-v1',u,sid,target,command)::text,'UTF8')),'hex');
   SELECT * INTO r FROM cv_product_private.s5_address_changes WHERE owner_id=u AND request_id=request_key;
   IF FOUND THEN
     IF r.site_id<>target OR r.actor_sid<>sid THEN RAISE insufficient_privilege; END IF;
     IF r.request_digest<>hash THEN RAISE SQLSTATE 'PT409'; END IF;
     RETURN jsonb_build_object('state','confirmed','siteId',r.site_id,'requestId',r.request_id,'slug',r.new_slug,
       'publicationRevision',r.publication_revision,'snapshotId',r.snapshot_id);
   END IF;
   IF action='rename-receipt' THEN RETURN jsonb_build_object('state','unknown'); END IF;
 END IF;
 SELECT * INTO STRICT cfg FROM cv_product_private.s5_policy WHERE singleton;
 SELECT * INTO d FROM cv_product_private.s5_domains WHERE owner_id=u AND site_id=target;
 SELECT * INTO a FROM cv_product_private.s5_addresses WHERE owner_id=u AND site_id=target;
 has_pointer:=FOUND;
 IF has_pointer THEN
   SELECT * INTO STRICT e FROM cv_product_private.s5_events WHERE owner_id=u AND site_id=target AND publication_revision=a.publication_revision;
   SELECT * INTO STRICT c FROM cv_product_private.s5_confirmations WHERE owner_id=u AND site_id=target AND publication_revision=a.publication_revision;
 END IF;
 enabled:=coalesce(cfg.rename_enabled AND cfg.private_enabled AND cfg.publish_enabled AND cfg.visitor_enabled AND cfg.path_ready
   AND d.state IN ('reserved','verified') AND NOT EXISTS(SELECT FROM cv_product_private.s5_publish_stops WHERE owner_id=u)
   AND NOT EXISTS(SELECT FROM cv_product_private.s5_site_stops WHERE site_id=target)
   AND (NOT has_pointer OR a.slug=d.slug AND a.route_state=d.state AND c.snapshot_id IS NOT DISTINCT FROM e.snapshot_id
     AND (c.slug=a.slug AND c.route_state=a.route_state OR EXISTS(
       SELECT FROM cv_product_private.s5_address_changes h WHERE h.owner_id=u AND h.site_id=target AND h.new_slug=a.slug
         AND a.route_state='reserved' AND h.publication_revision=a.publication_revision AND h.snapshot_id IS NOT DISTINCT FROM e.snapshot_id))
     AND (e.snapshot_id IS NULL OR c.confirmation->'accept'='true'::jsonb AND c.confirmation->>'notice'='public-link-noindex-v1')),false);
 IF action='rename-status' THEN
   IF command IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
   RETURN jsonb_build_object('enabled',enabled);
 END IF;
 IF NOT enabled THEN RAISE insufficient_privilege; END IF;
 IF action='rename-check' AND (jsonb_typeof(command) IS DISTINCT FROM 'object' OR command-'slug'<>'{}'::jsonb) THEN RAISE invalid_parameter_value; END IF;
 desired:=command->>'slug';
 IF jsonb_typeof(command->'slug') IS DISTINCT FROM 'string' OR desired COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$'
    OR desired LIKE 'xn--%' OR desired IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets',
     'login','register','dashboard','account','sites','cdn','security','billing','root','status','help')
 THEN RAISE invalid_parameter_value; END IF;
 INSERT INTO cv_product_private.s5_lookup_windows AS l(owner_id,since_at,attempts)
 VALUES(u,clock_timestamp(),1) ON CONFLICT(owner_id) DO UPDATE SET
   since_at=CASE WHEN l.since_at<=clock_timestamp()-interval '1 hour' THEN clock_timestamp() ELSE l.since_at END,
   attempts=CASE WHEN l.since_at<=clock_timestamp()-interval '1 hour' THEN 1 ELSE l.attempts+1 END
 RETURNING attempts INTO hits;
 IF hits>cfg.hourly_addresses THEN RAISE SQLSTATE 'PT429'; END IF;
 IF action='rename-check' THEN
   RETURN jsonb_build_object('available',NOT cv_product_private.s5_slug_exists(desired));
 END IF;
 IF command->>'oldSlug' IS DISTINCT FROM d.slug OR command->>'oldState' IS DISTINCT FROM d.state
   OR (command->>'publicationRevision')::bigint IS DISTINCT FROM coalesce(a.publication_revision,0)
   OR (command->>'snapshotId')::uuid IS DISTINCT FROM e.snapshot_id OR cv_product_private.s5_slug_exists(desired)
 THEN RAISE SQLSTATE 'PT409'; END IF;
 -- Reuse the existing hourly address budget and cap actual mutations.
 IF (SELECT count(*) FROM cv_product_private.s5_address_changes WHERE owner_id=u AND changed_at>clock_timestamp()-interval '1 hour')>=3
 THEN RAISE SQLSTATE 'PT429'; END IF;
 INSERT INTO cv_product_private.s5_address_changes(owner_id,site_id,actor_sid,request_id,old_slug,old_state,new_slug,
   publication_revision,snapshot_id,request_digest)
 VALUES(u,target,sid,request_key,d.slug,d.state,desired,coalesce(a.publication_revision,0),e.snapshot_id,hash)
 RETURNING * INTO r;
 UPDATE cv_product_private.s5_domains SET slug=desired,state='reserved' WHERE owner_id=u AND site_id=target AND slug=d.slug;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 IF has_pointer THEN
   UPDATE cv_product_private.s5_addresses SET slug=desired,route_state='reserved'
     WHERE owner_id=u AND site_id=target AND slug=a.slug AND publication_revision=a.publication_revision;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 END IF;
 PERFORM cv_product_private.s5_lock(target);
 RETURN jsonb_build_object('state','confirmed','siteId',r.site_id,'requestId',r.request_id,'slug',r.new_slug,
   'publicationRevision',r.publication_revision,'snapshotId',r.snapshot_id);
END $rename$;
REVOKE ALL ON FUNCTION cv_product_private.s5_rename_address(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_s5_projection;
