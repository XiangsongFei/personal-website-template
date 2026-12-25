-- Called only after the owner-scoped signed release entry has acquired the
-- existing owner/session lock. No writes, no read of private drafts or reviews.
CREATE FUNCTION cv_product_private.s5_committed_history(target uuid,action text,command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $history$
DECLARE
 u uuid:=cv_product_private.s5_lock(target);
 cutoff bigint; requested bigint; tab text; row_ record;
 items jsonb:='[]'::jsonb; item jsonb; n int:=0; next_rev bigint;
 current_rev bigint:=0; previous bigint; previous_visible boolean; is_visible boolean;
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND publication_history_enabled)
 THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(command) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
 IF action='history-list' THEN
   IF NOT command ?& ARRAY['tab','before'] OR command-ARRAY['tab','before']<>'{}'::jsonb
      OR coalesce(command->>'tab','') NOT IN ('activity','versions')
      OR (command->'before' IS DISTINCT FROM 'null'::jsonb AND
        (jsonb_typeof(command->'before') IS DISTINCT FROM 'number' OR coalesce(command->>'before','') !~ '^[1-9][0-9]{0,15}$'
          OR (command->>'before')::numeric>9007199254740991))
   THEN RAISE invalid_parameter_value; END IF;
   tab:=command->>'tab'; cutoff:=(command->>'before')::bigint;
 ELSIF action='history-detail' THEN
   IF command-'revision'<>'{}'::jsonb OR jsonb_typeof(command->'revision') IS DISTINCT FROM 'number'
      OR coalesce(command->>'revision','') !~ '^[1-9][0-9]{0,15}$' OR (command->>'revision')::numeric>9007199254740991
   THEN RAISE invalid_parameter_value; END IF;
   requested:=(command->>'revision')::bigint;
 ELSE RAISE invalid_parameter_value; END IF;
 SELECT a.publication_revision INTO current_rev FROM cv_product_private.s5_addresses a
   WHERE a.owner_id=u AND a.site_id=target;
 current_rev:=coalesce(current_rev,0);
 FOR row_ IN
   SELECT e.publication_revision rev,e.changed_at,e.snapshot_id,e.version_id,
     CASE WHEN action='history-detail' THEN e.snapshot END AS snapshot,
     c.owner_id consent_owner,c.slug,c.route_state,c.confirmation,c.version_id consent_version,c.snapshot_id consent_snapshot,
     prior.publication_revision prior_rev,prior.snapshot_id prior_snapshot
   FROM cv_product_private.s5_events e
   LEFT JOIN cv_product_private.s5_confirmations c ON c.owner_id=e.owner_id AND c.site_id=e.site_id
     AND c.publication_revision=e.publication_revision AND c.request_id=e.request_id AND c.actor_sid=e.actor_sid
     AND c.request_digest=e.request_digest
   LEFT JOIN cv_product_private.s5_events prior ON prior.owner_id=e.owner_id AND prior.site_id=e.site_id
     AND prior.publication_revision=e.publication_revision-1
   WHERE e.owner_id=u AND e.site_id=target
     AND (requested IS NULL OR e.publication_revision=requested AND e.snapshot_id IS NOT NULL)
     AND (cutoff IS NULL OR e.publication_revision<cutoff)
     AND (tab IS DISTINCT FROM 'versions' OR e.snapshot_id IS NOT NULL)
   ORDER BY e.publication_revision DESC LIMIT 21
 LOOP
   is_visible:=row_.snapshot_id IS NOT NULL;
   previous:=row_.prior_rev; previous_visible:=row_.prior_snapshot IS NOT NULL;
   IF row_.consent_owner IS DISTINCT FROM u OR row_.consent_version IS DISTINCT FROM row_.version_id
     OR row_.consent_snapshot IS DISTINCT FROM row_.snapshot_id
     OR row_.rev>current_rev OR (row_.rev=1 AND NOT is_visible)
     OR (row_.rev>1 AND previous IS DISTINCT FROM row_.rev-1)
     OR (NOT is_visible AND (NOT previous_visible OR row_.confirmation IS NOT NULL))
     OR (is_visible AND (row_.confirmation->'accept' IS DISTINCT FROM 'true'::jsonb
       OR row_.confirmation->>'notice' IS DISTINCT FROM 'public-link-noindex-v1'
       OR row_.confirmation->'languages' IS DISTINCT FROM '["zh","en"]'::jsonb
       OR row_.confirmation->>'version' IS DISTINCT FROM row_.version_id::text
       OR row_.confirmation->>'slug' IS DISTINCT FROM row_.slug
       OR row_.confirmation->>'routeState' IS DISTINCT FROM row_.route_state
       OR jsonb_typeof(row_.confirmation->'contact') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(row_.confirmation->'email') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(row_.confirmation->'links') IS DISTINCT FROM 'boolean'))
   THEN RAISE SQLSTATE 'PT503'; END IF;
   item:=jsonb_build_object('revision',row_.rev,'at',to_char(row_.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'action',CASE WHEN NOT is_visible THEN 'withdraw' WHEN row_.rev=1 THEN 'publish'
                   WHEN previous_visible THEN 'update' ELSE 'republish' END,
     'slug',row_.slug,'routeState',row_.route_state,'current',is_visible AND row_.rev=current_rev,
     'contact',row_.confirmation->'contact','email',row_.confirmation->'email','links',row_.confirmation->'links');
   IF requested IS NOT NULL THEN
     IF row_.snapshot IS NULL OR octet_length(row_.snapshot::text)>1900000 THEN RAISE SQLSTATE 'PT503'; END IF;
     PERFORM cv_product_private.s5_lock(target);
     RETURN jsonb_build_object('siteId',target,'entry',item,'snapshot',row_.snapshot);
   END IF;
   n:=n+1;
   IF n<=20 THEN items:=items||jsonb_build_array(item); next_rev:=row_.rev; END IF;
 END LOOP;
 IF requested IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM cv_product_private.s5_lock(target);
 RETURN jsonb_build_object('siteId',target,'items',items,'next',CASE WHEN n>20 THEN next_rev END);
END $history$;
REVOKE ALL ON FUNCTION cv_product_private.s5_committed_history(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api,ecv_s5_projection;
