CREATE FUNCTION cv_recruit.case_allowed(person uuid,r cv_recruit.reports) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.author<>person AND NOT EXISTS(
  SELECT FROM cv_recruit.intents i JOIN cv_recruit.orgs o ON o.id=i.org
   WHERE i.id=r.intent AND (person IN (i.sender,o.owner_id)
    OR EXISTS(SELECT FROM cv_recruit.members m WHERE m.org=i.org AND m.account=person)))
$$;
-- Only the originating recipient may tie a complaint to a real record.
-- A grant to handle reports conveys neither team access nor Auth management.
CREATE FUNCTION cv_recruit.moderate(u uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item cv_recruit.reports; original cv_recruit.intents; op text:=x->>'op';
BEGIN
 IF x->'human' IS DISTINCT FROM 'true'::jsonb OR NOT coalesce(x->>'reason' IN ('safety','verification','consent'),false)
 OR NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND duty='operations' AND expires>clock_timestamp())
 THEN RAISE insufficient_privilege;END IF;
 SELECT r.* INTO item FROM cv_recruit.reports r WHERE r.id=(x->>'id')::uuid AND cv_recruit.case_allowed(u,r) AND intent IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF item.rev IS DISTINCT FROM (x->>'revision')::int THEN RAISE SQLSTATE 'PT409';END IF;
 SELECT * INTO original FROM cv_recruit.intents WHERE id=item.intent AND recipient=item.author;
 IF NOT FOUND OR original.sender=u OR
    (op<>'releaseHold' AND EXISTS(SELECT FROM cv_recruit.staff WHERE account=original.sender))
 OR EXISTS(SELECT FROM cv_recruit.orgs WHERE id=original.org AND owner_id=u)
 OR EXISTS(SELECT FROM cv_recruit.members WHERE org=original.org AND account=u)
 THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||original.sender,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('recruit:org:'||original.org,0));
 IF op='releaseHold' THEN
  UPDATE cv_recruit.restrictions SET released=clock_timestamp() WHERE report=item.id AND released IS NULL;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
 ELSIF op IN ('holdSender','holdOrg') AND item.state='review' THEN
  IF EXISTS(SELECT FROM cv_recruit.restrictions WHERE report=item.id) THEN RAISE SQLSTATE 'PT409';END IF;
  INSERT INTO cv_recruit.restrictions(report,authority,member,org,reason)
   VALUES(item.id,u,CASE WHEN op='holdSender' THEN original.sender END,CASE WHEN op='holdOrg' THEN original.org END,x->>'reason');
  IF op='holdSender' THEN
    PERFORM cv_recruit.invalidate(original.sender,NULL,true);
    UPDATE cv_recruit.team_invites SET state='cancelled' WHERE original.sender IN (sender,recipient) AND state='pending';
    UPDATE cv_recruit.invite_windows SET expires=clock_timestamp() WHERE account=original.sender AND expires>clock_timestamp();
    UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE applicant=original.sender AND expires>clock_timestamp();
  ELSE
    PERFORM cv_recruit.invalidate(NULL,original.org,true);
    UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE org=original.org AND expires>clock_timestamp();
    UPDATE cv_recruit.team_invites SET state='cancelled' WHERE org=original.org AND state='pending';
  END IF;
 ELSE RAISE insufficient_privilege;END IF;
 UPDATE cv_recruit.reports SET rev=rev+1 WHERE id=item.id;
 RETURN jsonb_build_object('confirmed',true,'revision',item.rev+1,'reason',x->>'reason');
END $$;
