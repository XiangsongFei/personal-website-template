CREATE FUNCTION cv_recruit.organization(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op';o cv_recruit.orgs;lvl text;target uuid:=(x->>'id')::uuid;person uuid;new_access text:=x->>'access';old_access text;
BEGIN
 IF op='organizations' THEN
  IF EXISTS(SELECT FROM cv_recruit.staff WHERE account=u) THEN RETURN '[]'::jsonb;END IF;
  IF coalesce((x->>'page')::int,0) NOT BETWEEN 0 AND 1000 THEN RAISE invalid_parameter_value;END IF;
  RETURN (SELECT coalesce(jsonb_agg(page_row),'[]') FROM (SELECT jsonb_build_object('org',a.id,'memberRef',m.id,'name',a.label,'state',CASE WHEN a.state='approved' AND a.expires<=clock_timestamp() THEN 'expired'
    WHEN a.state='approved' AND NOT cv_recruit.verified(a.id) THEN 'unavailable' ELSE a.state END,'revision',a.rev,
    'profile',CASE WHEN a.owner_id=u THEN a.profile ELSE a.profile-'responsibility' END,'expires',a.expires,
    'role',CASE WHEN a.owner_id=u THEN 'owner' ELSE m.access END,'reason',CASE WHEN a.owner_id=u THEN a.reason END) AS page_row FROM cv_recruit.orgs a LEFT JOIN cv_recruit.members m ON a.id=m.org AND m.account=u
    WHERE a.owner_id=u OR (m.account=u AND cv_recruit.verified(a.id)
      AND cv_recruit.access(u,a.id)=m.access)
    ORDER BY (a.owner_id=u) DESC,a.label,a.id LIMIT 13 OFFSET 12*coalesce((x->>'page')::int,0)) scoped);
 END IF;
 IF op='reviewQueue' THEN
  IF NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND duty='review' AND expires>clock_timestamp()) THEN RAISE insufficient_privilege;END IF;
  RETURN (SELECT coalesce(jsonb_agg(q),'[]') FROM (SELECT id AS org,label AS name,rev AS revision,profile FROM cv_recruit.orgs
    WHERE state='pending' AND owner_id<>u AND NOT EXISTS(SELECT FROM cv_recruit.members WHERE account=u AND org=cv_recruit.orgs.id) AND cv_recruit.access(u,id) IS NULL ORDER BY id LIMIT 15) q);
 END IF;
 IF EXISTS(SELECT FROM cv_recruit.staff WHERE account=u) AND op NOT IN ('approve','reject') THEN RAISE insufficient_privilege; END IF;
 IF op IN ('createOrg','editOrg') AND (jsonb_typeof(x->'name') IS DISTINCT FROM 'string' OR
    length(btrim(x->>'name')) NOT BETWEEN 1 AND 90 OR x->>'name'~'[[:cntrl:]@]') THEN RAISE invalid_parameter_value;END IF;
 IF op IN ('createOrg','editOrg') AND x?'profile' AND NOT cv_recruit.org_profile_ok(x->'profile') THEN RAISE invalid_parameter_value;END IF;
 IF op='createOrg' THEN
  IF (SELECT count(*) FROM cv_recruit.orgs WHERE owner_id=u)>=12 THEN RAISE SQLSTATE 'PT429';END IF;
  INSERT INTO cv_recruit.orgs(owner_id,label,profile) VALUES(u,btrim(x->>'name'),coalesce(x->'profile','{}')) RETURNING * INTO o;
  RETURN jsonb_build_object('org',o.id,'revision',o.rev);
 END IF;
 SELECT * INTO o FROM cv_recruit.orgs WHERE id=company;
 IF NOT FOUND OR o.state='disabled' THEN RAISE insufficient_privilege; END IF;
 lvl:=cv_recruit.access(u,company);
 IF op='members' THEN
  IF NOT cv_recruit.verified(company) OR NOT coalesce(lvl IN ('owner','admin'),false) THEN RAISE insufficient_privilege;END IF;
  RETURN jsonb_build_object('sent',(SELECT coalesce(jsonb_agg(i),'[]') FROM
   (SELECT id,access,expires,CASE WHEN state='pending' AND expires<=clock_timestamp() THEN 'expired' ELSE state END AS state
     FROM cv_recruit.team_invites WHERE org=company ORDER BY created DESC LIMIT 30) i),'members',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'access',m.access)),'[]')
   FROM cv_recruit.members m WHERE org=company),'applications',(SELECT coalesce(jsonb_agg(id),'[]')
   FROM cv_recruit.membership_requests WHERE org=company AND expires>clock_timestamp()));
 END IF;
 IF op='apply' THEN
  IF lvl IS NOT NULL OR NOT cv_recruit.verified(company) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO cv_recruit.membership_requests(org,applicant) VALUES(company,u)
   ON CONFLICT(org,applicant) DO UPDATE SET id=gen_random_uuid(),expires=excluded.expires
    WHERE cv_recruit.membership_requests.expires<=clock_timestamp() RETURNING id INTO target;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
  RETURN jsonb_build_object('application',target);
 END IF;
 IF (x->>'revision')::int IS DISTINCT FROM o.rev THEN RAISE SQLSTATE 'PT409'; END IF;
 IF op IN ('approve','reject') THEN
  IF lvl IS NOT NULL OR o.owner_id=u OR EXISTS(SELECT FROM cv_recruit.members WHERE account=u AND org=company) OR o.state<>'pending' OR x->'human' IS DISTINCT FROM 'true'::jsonb OR NOT EXISTS(
    SELECT FROM cv_recruit.staff WHERE account=u AND duty='review' AND expires>clock_timestamp())
    THEN RAISE insufficient_privilege; END IF;
  IF op='reject' AND (jsonb_typeof(x->'reason') IS DISTINCT FROM 'string' OR length(btrim(x->>'reason')) NOT BETWEEN 1 AND 240)
   THEN RAISE invalid_parameter_value;END IF;
  o.state:=CASE WHEN op='approve' THEN 'approved' ELSE 'rejected' END;
  o.reason:=CASE WHEN op='reject' THEN btrim(x->>'reason') END;
  o.expires:=CASE WHEN op='approve' THEN clock_timestamp()+interval '7 days' END;
 ELSIF op IN ('editOrg','submitOrg','disableOrg') THEN
  IF lvl IS DISTINCT FROM 'owner' OR op='editOrg' AND o.state='pending'
   OR op='submitOrg' AND o.state NOT IN ('draft','rejected')
   OR op='disableOrg' AND x->'human' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege;END IF;
  IF op='editOrg' THEN o.label:=btrim(x->>'name');o.profile:=coalesce(x->'profile',o.profile); END IF;
  o.state:=CASE op WHEN 'editOrg' THEN 'draft' WHEN 'submitOrg' THEN 'pending' ELSE 'disabled' END;
  o.reason:=NULL;o.expires:=NULL;
  PERFORM cv_recruit.invalidate(NULL,company,true);
  DELETE FROM cv_recruit.membership_requests WHERE org=company;
  UPDATE cv_recruit.team_invites SET state='cancelled' WHERE org=company AND state='pending';
 ELSE
  IF NOT coalesce(lvl IN ('owner','admin'),false) OR NOT cv_recruit.verified(company)
    OR x->'human' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege;END IF;
  IF op IN ('admit','changeRole') AND (NOT coalesce(new_access IN ('viewer','hr','admin'),false)
     OR new_access='admin' AND lvl<>'owner') THEN RAISE insufficient_privilege;END IF;
  IF op IN ('admit','decline') THEN
   DELETE FROM cv_recruit.membership_requests WHERE org=company AND id=target AND expires>clock_timestamp() RETURNING applicant INTO person;
   IF NOT FOUND OR NOT cv_recruit.live(person) OR NOT cv_recruit.permitted(person,9) OR person IN (u,o.owner_id)
     OR EXISTS(SELECT FROM cv_recruit.restrictions WHERE member=person AND released IS NULL)
     OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=person) THEN RAISE insufficient_privilege;END IF;
   IF op='admit' THEN
    UPDATE cv_recruit.team_invites SET state='cancelled' WHERE org=company AND recipient=person AND state='pending';
    INSERT INTO cv_recruit.members(org,account,access) VALUES(company,person,new_access); END IF;
  ELSIF op IN ('changeRole','remove') THEN
   SELECT account,access INTO person,old_access FROM cv_recruit.members WHERE org=company AND id=target;
   IF NOT FOUND OR person=u OR old_access='admin' AND lvl<>'owner' THEN RAISE insufficient_privilege;END IF;
   PERFORM cv_recruit.invalidate(person,company,true);
   UPDATE cv_recruit.team_invites SET state='cancelled' WHERE org=company AND sender=person AND state='pending';
   IF op='changeRole' THEN UPDATE cv_recruit.members SET access=new_access WHERE org=company AND account=person;
   ELSE DELETE FROM cv_recruit.members WHERE org=company AND account=person; END IF;
  ELSE RAISE invalid_parameter_value;END IF;
 END IF;
 UPDATE cv_recruit.orgs SET label=o.label,profile=o.profile,rev=rev+1,state=o.state,reason=o.reason,expires=o.expires WHERE id=company;
 RETURN jsonb_build_object('org',company,'revision',o.rev+1,'state',o.state);
END $$;
