CREATE FUNCTION cv_recruit.org_profile_ok(info jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text; v text;
BEGIN
 IF jsonb_typeof(info) IS DISTINCT FROM 'object' OR octet_length(info::text)>5200 OR
 info-ARRAY['zh','en','city','industry','size','website','about','responsibility']<>'{}' THEN RETURN false;END IF;
 FOR k,v IN SELECT * FROM jsonb_each_text(info) LOOP
  IF jsonb_typeof(info->k)<>'string' OR btrim(v)<>v OR v~'[[:cntrl:]@]'
   OR length(v) NOT BETWEEN 1 AND (CASE WHEN k IN ('about','responsibility') THEN 400 ELSE 100 END) THEN RETURN false;END IF;
  IF k='website' THEN
   IF v!~'^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,24}/?$'
   OR v~'[.](internal|local|localhost|lan|test|onion|example)/?$' THEN RETURN false;END IF;
  ELSIF normalize(v,NFKC)~*'(https?:|www[.]|([0-9][ .+-]*){7}|微信|手机|电话|邮箱)' THEN RETURN false;
  END IF;
 END LOOP;
 RETURN true;
END $$;

-- One-use addressing reference issued by the intended recipient. The
-- reference carries no authorization. Only that account can accept an invite.
CREATE FUNCTION cv_recruit.team(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op';t cv_recruit.team_invites; level text; person uuid; item uuid:=(x->>'id')::uuid;
BEGIN
 IF EXISTS(SELECT FROM cv_recruit.staff WHERE account=u) THEN RAISE insufficient_privilege;END IF;
 IF op='teamInbox' THEN
  RETURN jsonb_build_object('window',(SELECT jsonb_build_object('ref',ref,'expires',expires) FROM cv_recruit.invite_windows
     WHERE account=u AND expires>clock_timestamp()),
   'applications',(SELECT coalesce(jsonb_agg(q),'[]') FROM
     (SELECT a.id,a.org,o.label AS name,a.expires FROM cv_recruit.membership_requests a
       JOIN cv_recruit.orgs o ON o.id=a.org WHERE a.applicant=u AND a.expires>clock_timestamp()
       AND cv_recruit.verified(a.org) ORDER BY a.expires DESC,a.id LIMIT 100) q),
   'invites',(SELECT coalesce(jsonb_agg(r),'[]') FROM
     (SELECT i.id,i.org,o.label AS name,i.access,i.expires FROM cv_recruit.team_invites i JOIN cv_recruit.orgs o ON o.id=i.org
      WHERE i.recipient=u AND i.state='pending' AND i.expires>clock_timestamp() AND cv_recruit.verified(i.org)
      AND cv_recruit.access(u,i.org) IS NULL AND NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=i.sender) AND cv_recruit.live(i.sender) AND cv_recruit.permitted(i.sender,9)
      AND cv_recruit.access(i.sender,i.org) IN ('owner','admin') ORDER BY i.created DESC,i.id LIMIT 30) r));
 END IF;
 IF x->'human' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
 IF op='openWindow' THEN
  INSERT INTO cv_recruit.invite_windows(account,expires) VALUES(u,clock_timestamp()+interval '24 hours')
   ON CONFLICT(account) DO UPDATE SET expires=excluded.expires,ref=excluded.ref;
  RETURN '{"confirmed":true}';
 ELSIF op='closeWindow' THEN
  DELETE FROM cv_recruit.invite_windows WHERE account=u;
  UPDATE cv_recruit.team_invites SET state='cancelled' WHERE recipient=u AND state='pending';
  RETURN '{"confirmed":true}';
 END IF;
 level:=cv_recruit.access(u,company);
 IF op='leave' THEN
  IF level IS NULL OR level='owner' THEN RAISE insufficient_privilege; END IF;
  PERFORM cv_recruit.invalidate(u,company,true);
  UPDATE cv_recruit.team_invites SET state='cancelled' WHERE org=company AND sender=u AND state='pending';
  DELETE FROM cv_recruit.members WHERE account=u AND org=company;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 ELSIF NOT cv_recruit.verified(company) THEN RAISE insufficient_privilege;
 ELSIF op='inviteMember' THEN
  IF NOT coalesce(level IN ('owner','admin'),false) OR NOT coalesce(x->>'access' IN ('admin','hr','viewer'),false)
   OR (x->>'access'='admin' AND level<>'owner') THEN RAISE insufficient_privilege;END IF;
  IF (SELECT count(*) FROM cv_recruit.team_invites WHERE org=company AND created>clock_timestamp()-interval '24 hours')>=30 THEN RAISE SQLSTATE 'PT429';END IF;
  DELETE FROM cv_recruit.invite_windows WHERE ref=item AND expires>clock_timestamp() RETURNING account INTO person;
  IF NOT FOUND OR NOT cv_recruit.live(person) OR NOT cv_recruit.permitted(person,9) OR person=u
    OR EXISTS(SELECT FROM cv_recruit.restrictions WHERE member=person AND released IS NULL)
    OR cv_recruit.access(person,company) IS NOT NULL OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=person)
   THEN RAISE insufficient_privilege;END IF;
  UPDATE cv_recruit.team_invites SET state='expired' WHERE org=company AND recipient=person AND state='pending' AND expires<=clock_timestamp();
  IF EXISTS(SELECT FROM cv_recruit.team_invites WHERE org=company AND recipient=person AND state='pending') THEN RAISE SQLSTATE 'PT409'; END IF;
  INSERT INTO cv_recruit.team_invites(org,sender,recipient,access) VALUES(company,u,person,x->>'access') RETURNING * INTO t;
  RETURN jsonb_build_object('id',t.id,'expires',t.expires);
 ELSIF op='replyMember' THEN
  SELECT * INTO t FROM cv_recruit.team_invites WHERE id=item AND org=company AND recipient=u AND state='pending'
   AND expires>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR level IS NOT NULL OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=t.sender) OR NOT cv_recruit.live(t.sender) OR NOT cv_recruit.permitted(t.sender,9)
   OR NOT coalesce(cv_recruit.access(t.sender,company) IN ('owner','admin'),false)
   OR NOT coalesce(x->>'decision' IN ('joined','declined'),false) THEN RAISE insufficient_privilege; END IF;
  IF x->>'decision'='joined' THEN
   INSERT INTO cv_recruit.members(org,account,access) VALUES(company,u,t.access);
   DELETE FROM cv_recruit.membership_requests WHERE org=company AND applicant=u;
  END IF;
  UPDATE cv_recruit.team_invites SET state=x->>'decision' WHERE id=t.id;
 ELSE RAISE invalid_parameter_value;END IF;
 IF op='leave' OR x->>'decision'='joined' THEN UPDATE cv_recruit.orgs SET rev=rev+1 WHERE id=company; END IF;
 RETURN '{"confirmed":true}';
END $$;
