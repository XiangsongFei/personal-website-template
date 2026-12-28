CREATE FUNCTION cv_recruit.current_contact(i cv_recruit.intents) RETURNS text LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT CASE WHEN i.state<>'pending' THEN i.state WHEN i.expires<=clock_timestamp() THEN 'expired'
 WHEN NOT (NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=i.sender) AND cv_recruit.live(i.sender) AND cv_recruit.live(i.recipient) AND cv_recruit.verified(i.org)
 AND cv_recruit.permitted(i.sender,8) AND cv_recruit.permitted(i.recipient,10)
 AND cv_recruit.permitted(i.sender,9) AND cv_recruit.permitted(i.sender,10) AND cv_recruit.permitted(i.recipient,8)
 AND cv_recruit.contactable(i.recipient,i.org)
 AND coalesce(cv_recruit.access(i.sender,i.org) IN ('owner','admin','hr'),false)
 AND EXISTS(SELECT FROM cv_recruit.cards WHERE handle=i.handle AND rev=i.rev AND contact))
 THEN 'cancelled' ELSE 'pending' END
$$;
-- Called only after locking the organization and the recipient. Check on
-- both ticket preparation and execution, without disclosing recent activity.
CREATE FUNCTION cv_recruit.check_contact_window(company uuid,person uuid) RETURNS void
 LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM cv_recruit.intents WHERE org=company AND recipient=person AND state='pending' AND expires>clock_timestamp()) THEN RAISE SQLSTATE 'PT409';END IF;
 IF EXISTS(SELECT FROM cv_recruit.intents WHERE org=company AND recipient=person AND created>clock_timestamp()-interval '10 minutes')
  OR (SELECT count(*) FROM cv_recruit.intents WHERE org=company AND created>clock_timestamp()-interval '24 hours')>=10
  OR (SELECT count(*) FROM cv_recruit.intents WHERE recipient=person AND created>clock_timestamp()-interval '24 hours')>=5
  THEN RAISE SQLSTATE 'PT429';END IF;
END $$;
CREATE FUNCTION cv_recruit.issue(u uuid,company uuid,profile uuid,version int) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c cv_recruit.cards; result uuid;
BEGIN
 SELECT * INTO c FROM cv_recruit.cards WHERE handle=profile AND rev=version;
 IF NOT FOUND OR c.account=u THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||c.account,0));
 IF NOT (cv_recruit.permitted(u,8) AND cv_recruit.permitted(u,9) AND cv_recruit.permitted(u,10) AND cv_recruit.permitted(c.account,8) AND cv_recruit.permitted(c.account,10)
   AND cv_recruit.live(c.account) AND cv_recruit.live(u) AND cv_recruit.verified(company)
   AND coalesce(cv_recruit.access(u,company) IN ('owner','admin','hr'),false)
   AND cv_recruit.contactable(c.account,company)
   AND EXISTS(SELECT FROM cv_recruit.cards WHERE handle=profile AND rev=version AND contact))
  THEN RAISE insufficient_privilege; END IF;
 UPDATE cv_recruit.intents SET state='expired' WHERE org=company AND recipient=c.account AND state='pending' AND expires<=clock_timestamp();
 PERFORM cv_recruit.check_contact_window(company,c.account);
 INSERT INTO cv_recruit.intents(org,sender,recipient,handle,rev,state) VALUES(company,u,c.account,profile,version,'pending') RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION cv_recruit.inbox(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op'; m cv_recruit.intents;target uuid:=(x->>'id')::uuid;
 page_no int:=coalesce((x->>'page')::int,0);page_size int:=CASE WHEN x?'page' THEN 12 ELSE 50 END;batch jsonb;unseen int;pref cv_recruit.prefs;
BEGIN
 IF page_no NOT BETWEEN 0 AND 1000 THEN RAISE invalid_parameter_value;END IF;
 IF op IN ('inbox','badge') THEN
  SELECT * INTO pref FROM cv_recruit.prefs WHERE account=u;
  IF op='badge' AND pref.badge IS FALSE THEN RETURN '{"unread":0}';END IF;
  SELECT count(*) INTO unseen FROM cv_recruit.intents i WHERE recipient=u AND NOT seen AND state='pending'
    AND cv_recruit.current_contact(i)='pending';
  IF op='badge' THEN RETURN jsonb_build_object('unread',unseen);END IF;
  SELECT coalesce(jsonb_agg(q ORDER BY q.created DESC,q.id),'[]') INTO batch FROM (
   SELECT i.id,i.org,cv_recruit.current_contact(i) AS state,i.created,i.seen,i.expires,
   CASE WHEN cv_recruit.verified(i.org) THEN o.label END AS company
   FROM cv_recruit.intents i JOIN cv_recruit.orgs o ON o.id=i.org WHERE i.recipient=u ORDER BY i.created DESC,i.id LIMIT (page_size+1) OFFSET page_no*page_size) q;
  RETURN jsonb_build_object('rows',batch-page_size,'more',jsonb_array_length(batch)>page_size,'unread',unseen,
   'preferences',jsonb_build_object('accepting',coalesce(pref.accepting,true),'badge',coalesce(pref.badge,true),'revision',coalesce(pref.rev,0)),
   -- Keep the UUID array for existing clients. Only project labels already
   -- visible in this recipient's own inbox, independently of the current page.
   'blockedCompanies',(SELECT coalesce(jsonb_object_agg(b.org,
     CASE WHEN cv_recruit.verified(b.org) THEN o.label END),'{}')
     FROM cv_recruit.blocked b JOIN cv_recruit.orgs o ON o.id=b.org
     WHERE b.account=u AND EXISTS(SELECT FROM cv_recruit.intents i
       WHERE i.recipient=u AND i.org=b.org)),
   'blocked',(SELECT coalesce(jsonb_agg(org),'[]') FROM cv_recruit.blocked WHERE account=u));
 ELSIF op='sent' THEN
  SELECT coalesce(jsonb_agg(q ORDER BY q.created DESC,q.id),'[]') INTO batch FROM (SELECT i.id,cv_recruit.current_contact(i) AS state,i.created,i.sender=u AS own
   FROM cv_recruit.intents i WHERE i.org=company AND (i.sender=u OR cv_recruit.access(u,company) IN ('owner','admin'))
    ORDER BY i.created DESC,i.id LIMIT (page_size+1) OFFSET page_no*page_size) q;
  IF x?'page' THEN RETURN jsonb_build_object('items',batch-page_size,'more',jsonb_array_length(batch)>page_size);END IF;
  RETURN (SELECT coalesce(jsonb_agg(value-'own'),'[]') FROM jsonb_array_elements(batch-page_size));
 ELSIF op='readAll' THEN
  UPDATE cv_recruit.intents SET seen=true WHERE recipient=u AND NOT seen AND state='pending';
 ELSIF op='preferences' THEN
  IF jsonb_typeof(x->'accepting') IS DISTINCT FROM 'boolean' OR jsonb_typeof(x->'badge') IS DISTINCT FROM 'boolean' THEN RAISE invalid_parameter_value; END IF;
  SELECT * INTO pref FROM cv_recruit.prefs WHERE account=u;
  IF x?'revision' AND coalesce(pref.rev,0) IS DISTINCT FROM (x->>'revision')::int THEN RAISE SQLSTATE 'PT409'; END IF;
  INSERT INTO cv_recruit.prefs(account,accepting,badge) VALUES(u,(x->>'accepting')::boolean,(x->>'badge')::boolean)
   ON CONFLICT(account) DO UPDATE SET accepting=excluded.accepting,badge=excluded.badge,rev=cv_recruit.prefs.rev+1;
  IF x->'accepting'='false' THEN PERFORM cv_recruit.invalidate(u,NULL,false);END IF;
 ELSIF op IN ('block','unblock') THEN
  IF NOT EXISTS(SELECT FROM cv_recruit.intents WHERE org=company AND recipient=u) THEN RAISE insufficient_privilege;END IF;
  IF op='block' THEN
   INSERT INTO cv_recruit.blocked VALUES(u,company) ON CONFLICT DO NOTHING;
   PERFORM cv_recruit.invalidate(u,company,false);
  ELSE DELETE FROM cv_recruit.blocked WHERE account=u AND org=company; END IF;
 ELSIF op='propose' AND x->'human'='true' THEN
  RETURN jsonb_build_object('id',cv_recruit.issue(u,company,target,(x->>'revision')::int));
 ELSE
  SELECT * INTO m FROM cv_recruit.intents WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege;END IF;
  IF op='read' AND m.recipient=u THEN UPDATE cv_recruit.intents SET seen=true WHERE id=target;
  ELSIF op='reply' AND m.recipient=u AND x->>'decision' IN ('accepted','declined','ignored') AND cv_recruit.current_contact(m)='pending' THEN
   UPDATE cv_recruit.intents SET seen=true,state=x->>'decision' WHERE id=target;
  ELSIF op='cancelIntent' AND m.sender=u AND m.org=company AND cv_recruit.current_contact(m)='pending' THEN
   UPDATE cv_recruit.intents SET seen=true,state='cancelled' WHERE id=target;
  ELSE RAISE insufficient_privilege;END IF;
 END IF;
 RETURN '{"confirmed":true}';
END $$;
