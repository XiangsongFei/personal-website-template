CREATE FUNCTION cv_recruit.run(x jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $run$
DECLARE u uuid:=cv_product_private.actor(false);site uuid;company uuid:=(x->>'org')::uuid;op text:=x->>'op';
 request_id uuid:=(x->>'request')::uuid; out_data jsonb;destination uuid;prior cv_recruit.receipts;part smallint;access_role text;
 fingerprint bytea:=sha256(convert_to(x::text,'UTF8'));
 writing boolean:=op NOT IN ('self','source','website','consentLog','teamInbox','organizations','members','reviewQueue','browse','inspect','badge','inbox','sent','jobs','match','compare','tasks','taskDetail','usage','reports','desk','receipt');
BEGIN
 IF NOT __EVENT_CONTRACT__
  THEN RAISE insufficient_privilege;END IF;
 IF op IS NULL OR u IS NULL OR NOT cv_recruit.live(u) THEN RAISE insufficient_privilege;END IF;
 SELECT w.site_id INTO STRICT site FROM cv_product_private.workspaces w WHERE w.owner_id=u;
 IF op='modules' THEN
  RETURN jsonb_build_object('stages',(SELECT coalesce(jsonb_agg(stage ORDER BY stage),'[]') FROM cv_recruit.rollout
    WHERE cv_recruit.permitted(u,stage)),
   'duty',(SELECT duty FROM cv_recruit.staff WHERE account=u AND expires>clock_timestamp()))
   || CASE WHEN x->'badge'='true' AND cv_recruit.permitted(u,10)
      THEN cv_recruit.inbox(u,NULL,'{"op":"badge"}') ELSE '{}'::jsonb END;
 END IF;
 IF op='receipt' THEN
  SELECT * INTO prior FROM cv_recruit.receipts WHERE actor=u AND request=request_id;
  IF NOT FOUND OR NOT cv_recruit.permitted(u,prior.stage) THEN RAISE insufficient_privilege;END IF;
  IF prior.action IN ('approve','reject','resolve','holdSender','holdOrg','releaseHold') THEN
   IF NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND expires>clock_timestamp()
      AND duty=CASE WHEN prior.action IN ('resolve','holdSender','holdOrg','releaseHold') THEN 'operations' ELSE 'review' END) THEN RAISE insufficient_privilege;END IF;
  ELSIF prior.action IN ('editOrg','submitOrg','disableOrg') THEN
   IF NOT EXISTS(SELECT FROM cv_recruit.orgs WHERE id=prior.org AND owner_id=u) THEN RAISE insufficient_privilege;END IF;
  ELSIF prior.org IS NOT NULL AND prior.action NOT IN ('apply','replyMember','leave','block','unblock') THEN
   access_role:=cv_recruit.access(u,prior.org);
   IF NOT cv_recruit.permitted(u,9) OR NOT cv_recruit.verified(prior.org)
    OR NOT coalesce(access_role IN ('hr','admin','owner'),false)
    OR (prior.action IN ('changeRole','remove','admit','decline','inviteMember') AND access_role='hr')
    THEN RAISE insufficient_privilege;END IF;
  END IF;
  -- Existence and status only. Never restore an approval, message or profile.
  RETURN jsonb_build_object('recorded',true,'operation',prior.action,'at',prior.stamp);
 END IF;
 part:=CASE
  WHEN op IN ('self','source','website','consentLog','saveDraft','publishCard','revokeContact','pause','withdraw') THEN 8
  WHEN op IN ('teamInbox','openWindow','closeWindow','inviteMember','replyMember','leave','organizations','reviewQueue','members','approve','reject','apply','admit','decline','changeRole','remove',
    'createOrg','editOrg','submitOrg','disableOrg','star','unstar','browse','inspect') THEN 9
  WHEN op IN ('badge','readAll','propose','sent','cancelIntent','reply','block','unblock','preferences','read','inbox') THEN 10
  WHEN op IN ('match','saveJob','jobs','compare') THEN 11
  WHEN op IN ('tasks','taskDetail','newTask','editTask','activate','stopTask','resumeTask','cancelTask','arm','execute') THEN 12
  WHEN op IN ('usage','reports','report','resolve','desk','holdSender','holdOrg','releaseHold') THEN 13
 END;
 IF part IS NULL THEN RAISE invalid_parameter_value;END IF;
 IF NOT cv_recruit.permitted(u,part) OR op='compare' AND NOT cv_recruit.permitted(u,8) THEN RAISE insufficient_privilege;END IF;
 IF op IN ('holdOrg','holdSender') AND (NOT cv_recruit.permitted(u,9) OR NOT cv_recruit.permitted(u,10)) OR
   op='report' AND x?'id' AND NOT cv_recruit.permitted(u,10) THEN RAISE insufficient_privilege;END IF;
 IF writing THEN
  IF request_id IS NULL THEN RAISE invalid_parameter_value;END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||u,0));
 ELSIF request_id IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
 IF company IS NOT NULL THEN
  IF writing THEN PERFORM pg_advisory_xact_lock(hashtextextended('recruit:org:'||company,0)); END IF;
  access_role:=cv_recruit.access(u,company);
 END IF;
 IF op IN ('browse','inspect','star','unstar','sent','propose','cancelIntent','jobs','saveJob','match') OR part=12
  OR op='usage' AND company IS NOT NULL THEN
  IF company IS NULL OR access_role IS NULL OR NOT cv_recruit.verified(company) OR NOT cv_recruit.permitted(u,9)
   OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=u)
   OR access_role='viewer' AND op NOT IN ('browse','inspect','jobs','match')
   OR op IN ('arm','execute','propose') AND (NOT cv_recruit.permitted(u,8) OR NOT cv_recruit.permitted(u,10))
   OR part=12 AND op NOT IN ('stopTask','cancelTask') AND NOT cv_recruit.permitted(u,11)
    THEN RAISE insufficient_privilege;END IF;
 END IF;
 IF (part IN (9,12) OR (part=11 AND op<>'compare') OR op IN ('sent','propose','cancelIntent'))
  AND EXISTS(SELECT FROM cv_recruit.restrictions WHERE member=u AND released IS NULL) THEN RAISE insufficient_privilege; END IF;
 IF writing THEN
  SELECT * INTO prior FROM cv_recruit.receipts WHERE actor=u AND request=request_id;
  IF FOUND THEN
   IF prior.fingerprint<>fingerprint THEN RAISE SQLSTATE 'PT409';END IF;
   IF prior.org IS NOT NULL AND access_role IS NULL AND op NOT IN ('block','unblock','apply','approve','reject','disableOrg','replyMember','leave') THEN RAISE insufficient_privilege;END IF;
   IF op IN ('approve','reject','resolve','holdSender','holdOrg','releaseHold') AND NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND expires>clock_timestamp()
       AND duty=CASE WHEN op IN ('resolve','holdSender','holdOrg','releaseHold') THEN 'operations' ELSE 'review' END) THEN RAISE insufficient_privilege;END IF;
   IF op='arm' THEN
    -- A retry may only return an existing usable approval. Never issue a
    -- replacement or spend a unit when processing a prior request.
    SELECT account INTO destination FROM cv_recruit.cards WHERE handle=(x->>'id')::uuid;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||destination,0));
    IF NOT cv_recruit.verified(company) OR cv_product_private.actor(false) IS DISTINCT FROM u
      THEN RAISE insufficient_privilege;END IF;
    IF NOT EXISTS(SELECT FROM cv_recruit.tickets k JOIN cv_recruit.tasks t ON t.id=k.task
      JOIN cv_recruit.jobs j ON j.id=t.job AND j.rev=t.job_rev JOIN cv_recruit.cards c ON c.handle=k.handle AND c.rev=k.rev
      WHERE k.id=(prior.result->>'ticket')::uuid AND k.actor=u AND k.used IS NULL AND k.expires>clock_timestamp()
        AND t.state='active' AND t.rev=k.basis AND t.org=company AND (t.owner_id=u OR access_role IN ('admin','owner'))
        AND c.contact AND cv_recruit.live(c.account) AND cv_recruit.permitted(c.account,8) AND cv_recruit.permitted(c.account,10)
        AND cv_recruit.contactable(c.account,company)
        AND k.generations=(SELECT array_agg(generation ORDER BY stage) FROM cv_recruit.rollout WHERE stage BETWEEN 8 AND 12))
      THEN RAISE SQLSTATE 'PT409';END IF;
    PERFORM cv_recruit.check_contact_window(company,destination);
    IF NOT EXISTS(SELECT FROM cv_recruit.limits l WHERE l.scope='team:'||company AND l.expires>clock_timestamp()
      AND l.slots>=(SELECT count(*) FROM cv_recruit.tasks WHERE org=company AND state='active')
      AND l.allowance>=(SELECT count(*) FROM cv_recruit.usage z WHERE z.scope=l.scope
        AND z.occurred>=date_trunc('month',clock_timestamp(),'UTC')))
      THEN RAISE SQLSTATE 'PT429';END IF;
   END IF;
   RETURN prior.result;
  END IF;
 END IF;
 IF cv_product_private.actor(false) IS DISTINCT FROM u THEN RAISE insufficient_privilege;END IF;
 IF part=8 THEN out_data:=cv_recruit.profile(u,site,x);
 ELSIF op IN ('browse','inspect','star','unstar') OR part=11 THEN out_data:=cv_recruit.directory(u,company,x);
 ELSIF op IN ('teamInbox','openWindow','closeWindow','inviteMember','replyMember','leave') THEN out_data:=cv_recruit.team(u,company,x);
 ELSIF part=9 THEN out_data:=cv_recruit.organization(u,company,x);
 ELSIF part=10 THEN out_data:=cv_recruit.inbox(u,company,x);
 ELSIF part=12 THEN out_data:=cv_recruit.assist(u,company,x);
 ELSE out_data:=cv_recruit.operations(u,company,x);END IF;
 IF writing THEN
  INSERT INTO cv_recruit.receipts(actor,request,stage,org,action,fingerprint,result)
   VALUES(u,request_id,part,company,op,fingerprint,out_data);
 END IF;
 IF op IN ('browse','match','inspect') AND (cv_product_private.actor(false) IS DISTINCT FROM u OR
    NOT cv_recruit.live(u) OR NOT cv_recruit.permitted(u,8) OR NOT cv_recruit.permitted(u,9)
    OR NOT cv_recruit.verified(company) OR cv_recruit.access(u,company) IS DISTINCT FROM access_role
    OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=u)) THEN RAISE insufficient_privilege;END IF;
 -- A manual decision may have waited on a case, organization or receipt
 -- lock. Recheck the actor and live duty after those waits. An exception
 -- rolls back the entire action, including the new receipt.
 IF op IN ('approve','reject','resolve','holdSender','holdOrg','releaseHold') AND
    (cv_product_private.actor(false) IS DISTINCT FROM u OR NOT cv_recruit.live(u)
     OR NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND expires>clock_timestamp()
        AND duty=CASE WHEN op IN ('approve','reject') THEN 'review' ELSE 'operations' END))
    THEN RAISE insufficient_privilege;END IF;
 IF octet_length(out_data::text)>131072 THEN RAISE SQLSTATE 'PT503';END IF;
 RETURN out_data;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
 WHEN invalid_text_representation OR check_violation OR numeric_value_out_of_range OR not_null_violation THEN RAISE invalid_parameter_value;
END $run$;
DO $$ DECLARE f regprocedure; BEGIN
 FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='cv_recruit'::regnamespace AND proowner='ecv_product_writer'::regrole LOOP
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION cv_recruit.run(jsonb) TO ecv_product_request;
