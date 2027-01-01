CREATE FUNCTION cv_product_private.s5_address_lifecycle(target uuid,action text,command jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $life$
DECLARE
 owner_key uuid; session_key uuid; personal cv_product_private.s5_domains%ROWTYPE;
 cfg cv_product_private.s5_release_scope%ROWTYPE; last_op cv_product_private.s5_release_log%ROWTYPE;
 receipt cv_product_private.s5_release_log%ROWTYPE; revision bigint; snap uuid; version text;
 op_key uuid; observed timestamptz; status text; domain_tx text;
BEGIN
 IF action IN ('release','cancel') THEN PERFORM pg_advisory_xact_lock(3303,55); END IF;
 owner_key:=cv_product_private.s5_lock(target);
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated' OR
    current_setting('request.method',true) IS DISTINCT FROM 'POST' THEN RAISE insufficient_privilege; END IF;
 session_key:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 SELECT * INTO cfg FROM cv_product_private.s5_release_scope c WHERE c.site_id=target;
 SELECT * INTO last_op FROM cv_product_private.s5_release_log l
  WHERE l.site_id=target AND l.owner_id=owner_key ORDER BY l.seq DESC LIMIT 1;
 SELECT d.xmin::text INTO domain_tx FROM cv_product_private.s5_domains d WHERE d.owner_id=owner_key AND d.site_id=target;
 SELECT * INTO personal FROM cv_product_private.s5_domains d WHERE d.owner_id=owner_key AND d.site_id=target;
 SELECT a.publication_revision,e.snapshot_id INTO revision,snap
  FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,owner_id,publication_revision)
  WHERE a.site_id=target AND a.owner_id=owner_key;
 revision:=coalesce(revision,0);
 observed:=clock_timestamp();
 status:=CASE
  WHEN NOT coalesce(cfg.enabled,false) OR personal.site_id IS NULL THEN 'disabled'
  WHEN personal.state<>'reserved' OR personal.slug IN ('ops','company','xiangsongfei')
    OR cfg.protected OR cfg.disputed OR last_op.op='freeze' THEN 'frozen'
  WHEN last_op.op='release' THEN
   CASE WHEN last_op.epoch<>cfg.epoch OR last_op.slug<>personal.slug OR last_op.revision<>revision OR snap IS NOT NULL
     THEN 'frozen' WHEN last_op.expires_at>observed THEN 'recovering' ELSE 'review' END
  WHEN snap IS NOT NULL THEN 'published'
  WHEN revision>0 THEN 'withdrawn'
  ELSE 'held' END;
 version:=encode(sha256(convert_to(jsonb_build_array('release-v1',owner_key,target,cfg.epoch,
  personal.slug,domain_tx,revision,snap,last_op.request_id)::text,'UTF8')),'hex');
 IF action='release-info' THEN
  IF command IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('state',status,'slug',personal.slug,'version',version,'revision',revision,
   'remaining',CASE WHEN status='recovering' THEN ceil(extract(epoch FROM last_op.expires_at-observed)/86400)::int ELSE 0 END,
   'until',CASE WHEN status IN ('recovering','review') THEN floor(extract(epoch FROM last_op.expires_at)*1000)::bigint END);
 END IF;
 IF action NOT IN ('release','cancel') OR action IS NULL OR jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR command-ARRAY['requestId','slug','version','accept']<>'{}'::jsonb
    OR command->'accept' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(command->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(command->>'version','') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(command->'slug') IS DISTINCT FROM 'string'
 THEN RAISE invalid_parameter_value; END IF;
 op_key:=(command->>'requestId')::uuid;
 SELECT * INTO receipt FROM cv_product_private.s5_release_log l WHERE l.owner_id=owner_key AND l.request_id=op_key;
 IF FOUND THEN
  IF receipt.site_id<>target OR receipt.op<>action OR receipt.expected<>command->>'version'
     OR receipt.slug<>command->>'slug' OR receipt.actor_sid IS DISTINCT FROM session_key
  THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN jsonb_build_object('state','confirmed','requestId',op_key,'siteId',target,'action',action);
 END IF;
 -- If operator review won the lock, the original reservation has already
 -- gone. A cancel from the same owner and release epoch is a stale operation,
 -- just as it is immediately before that commit. Never mutate a successor.
 IF action='cancel' AND personal.site_id IS NULL AND cfg.enabled AND NOT cfg.protected AND NOT cfg.disputed
    AND last_op.op='reclaim' AND last_op.slug=command->>'slug' AND last_op.epoch=cfg.epoch
 THEN RAISE SQLSTATE 'PT409'; END IF;
 IF status IN ('disabled','frozen') THEN RAISE insufficient_privilege; END IF;
 IF command->>'version' IS DISTINCT FROM version OR command->>'slug' IS DISTINCT FROM personal.slug
    OR (action='release' AND status NOT IN ('held','withdrawn','published'))
    OR (action='cancel' AND status<>'recovering')
 THEN RAISE SQLSTATE 'PT409'; END IF;
 IF action='release' AND snap IS NOT NULL THEN
  -- Reuse the regular CAS and append the regular immutable withdrawal event
  -- in this transaction. No extra write grant on the publication tables.
  IF EXISTS(SELECT FROM cv_product_private.s5_events e WHERE e.owner_id=owner_key AND e.request_id=op_key)
  THEN RAISE SQLSTATE 'PT409'; END IF;
  PERFORM cv_product_api.s5_release(target,'submit',jsonb_build_object('requestId',op_key,
    'sourceVersionId',NULL,'publicationRevision',revision,'action','withdraw'));
  revision:=revision+1;
 END IF;
 IF EXISTS(SELECT FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,owner_id,publication_revision)
   WHERE a.site_id=target AND (a.slug<>personal.slug OR a.route_state<>'reserved' OR e.snapshot_id IS NOT NULL OR a.publication_revision<>revision))
 THEN RAISE SQLSTATE 'PT409'; END IF;
 INSERT INTO cv_product_private.s5_release_log(owner_id,site_id,slug,request_id,actor_sid,epoch,expected,op,revision,expires_at)
 VALUES(owner_key,target,personal.slug,op_key,session_key,cfg.epoch,version,action,revision,
   CASE WHEN action='release' THEN clock_timestamp()+interval '720 hours' END);
 RETURN jsonb_build_object('state','confirmed','requestId',op_key,'siteId',target,'action',action);
END $life$;
REVOKE ALL ON FUNCTION cv_product_private.s5_address_lifecycle(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_s5_projection;
