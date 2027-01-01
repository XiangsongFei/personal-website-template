-- Operator-only, per-release decision. The external review checks come from
-- signed-off records independent of this database, never from an owner DTO.
CREATE FUNCTION cv_product_private.s5_reclaim_address(target uuid,principal uuid,label text,request_key uuid,
   release_key uuid,epoch_key uuid,evidence jsonb) RETURNS text
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $operator$
DECLARE
 l cv_product_private.s5_release_log%ROWTYPE; c cv_product_private.s5_release_scope%ROWTYPE;
 prev cv_product_private.s5_release_log%ROWTYPE; action text;
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR request_key IS NULL OR release_key IS NULL
    OR epoch_key IS NULL OR target IS NULL OR principal IS NULL OR label IS NULL OR evidence IS NULL
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 SELECT * INTO prev FROM cv_product_private.s5_release_log WHERE owner_id=principal AND request_id=request_key;
 IF FOUND THEN
  IF prev.site_id<>target OR prev.slug<>label OR prev.expected<>release_key::text OR prev.epoch<>epoch_key
     OR prev.op NOT IN ('reclaim','freeze') THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN prev.op;
 END IF;
 SELECT * INTO STRICT c FROM cv_product_private.s5_release_scope WHERE site_id=target FOR UPDATE;
 SELECT * INTO STRICT l FROM cv_product_private.s5_release_log WHERE site_id=target ORDER BY seq DESC LIMIT 1;
 IF NOT c.enabled OR c.epoch<>epoch_key OR l.epoch<>epoch_key OR l.request_id<>release_key OR
    l.owner_id<>principal OR l.slug<>label OR l.op<>'release'
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_domains d WHERE d.site_id=target AND d.slug=label
       AND d.owner_id=principal AND d.state='reserved')
 THEN RAISE SQLSTATE 'PT409'; END IF;
 IF c.disputed OR c.protected OR label IN ('ops','company','xiangsongfei','admin','api','hr','www','cms-admin')
    OR evidence->'ordinary'='false'::jsonb OR evidence->'verifiedCompany'='true'::jsonb OR
    evidence->'disputed'='true'::jsonb OR evidence->'specialRights'='true'::jsonb
 THEN action:='freeze';
 ELSE
  IF l.expires_at>clock_timestamp() OR evidence IS DISTINCT FROM
    '{"ordinary":true,"verifiedCompany":false,"disputed":false,"specialRights":false,"routeClosed":true,"cacheCleared":true,"imagesRevoked":true,"recoveryChecked":true}'::jsonb
    OR EXISTS(SELECT FROM cv_product_private.s5_address_changes WHERE old_slug=label)
    OR EXISTS(SELECT FROM cv_product_private.s5_suspended WHERE owner_id=principal)
    OR EXISTS(SELECT FROM cv_product_private.s5_site_stops WHERE site_id=target)
    OR EXISTS(SELECT FROM cv_product_private.s5_publish_stops WHERE owner_id=principal)
    OR EXISTS(SELECT FROM cv_product_private.s5_addresses WHERE site_id=target AND
       (slug<>label OR owner_id<>principal OR publication_revision<>l.revision OR route_state<>'reserved'))
    OR coalesce((SELECT max(publication_revision) FROM cv_product_private.s5_events WHERE site_id=target),0)<>l.revision
    OR EXISTS(SELECT FROM cv_product_private.s5_events WHERE site_id=target AND publication_revision=l.revision AND snapshot_id IS NOT NULL)
  THEN RAISE SQLSTATE 'PT409'; END IF;
  IF l.revision>0 THEN
   DELETE FROM cv_product_private.s5_addresses WHERE site_id=target AND slug=label AND owner_id=principal AND publication_revision=l.revision;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  END IF;
  DELETE FROM cv_product_private.s5_domains WHERE site_id=target AND slug=label AND owner_id=principal AND state='reserved';
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  action:='reclaim';
 END IF;
 INSERT INTO cv_product_private.s5_release_log(owner_id,site_id,slug,request_id,epoch,expected,op,revision)
 VALUES(principal,target,label,request_key,epoch_key,release_key::text,action,l.revision);
 RETURN action;
END $operator$;
REVOKE ALL ON FUNCTION cv_product_private.s5_reclaim_address(uuid,uuid,text,uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_writer,ecv_product_request,ecv_s5_projection;
