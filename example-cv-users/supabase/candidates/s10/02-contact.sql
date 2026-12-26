BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$ BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s10_target',true) IS DISTINCT FROM 'inbox-fixture'
 OR NOT EXISTS(SELECT FROM inbox.runtime WHERE singleton AND NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

-- Serialize an authorization disappearing with requests referencing its exact version.
CREATE FUNCTION inbox.retire_projection() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('s10:projection:'||OLD.id,0));
 UPDATE hr.intents SET state='CANCELLED' WHERE talent_id=OLD.id AND revision=OLD.revision AND state='PENDING';
 RETURN OLD;
END $$;
ALTER FUNCTION inbox.retire_projection() OWNER TO s9_writer;
REVOKE ALL ON FUNCTION inbox.retire_projection() FROM PUBLIC;
CREATE TRIGGER retire_proposals BEFORE DELETE ON talent.projection FOR EACH ROW EXECUTE FUNCTION inbox.retire_projection();

-- Keep the original S9 authorization checks, but prevent bypass via its legacy RPC.
ALTER FUNCTION site_api.enterprise(jsonb) RENAME TO enterprise_v9;
REVOKE ALL ON FUNCTION site_api.enterprise_v9(jsonb) FROM PUBLIC,s5_gateway;

CREATE FUNCTION inbox.state_of(i hr.intents) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE
 WHEN i.state='CANCELLED' AND EXISTS(SELECT FROM inbox.deliveries WHERE intent=i.id AND withdrawn_at IS NOT NULL) THEN 'WITHDRAWN'
 WHEN i.state<>'PENDING' THEN i.state
 WHEN i.expires<=statement_timestamp() THEN 'EXPIRED'
 WHEN NOT EXISTS(SELECT FROM talent.projection WHERE id=i.talent_id AND revision=i.revision AND contact)
   OR NOT EXISTS(SELECT FROM hr.organizations WHERE id=i.org AND status='VERIFIED' AND valid_until>statement_timestamp())
   OR NOT coalesce(hr.role_for(i.org,i.sender) IN ('OWNER','ADMIN','HR'),false)
   OR EXISTS(SELECT FROM talent.frozen f JOIN site_data.sites s ON f.site_id=s.id WHERE s.owner_auth_user_id=i.sender)
 THEN 'CANCELLED' ELSE 'PENDING' END
$$;
ALTER FUNCTION inbox.state_of(hr.intents) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION inbox.state_of(hr.intents) FROM PUBLIC;

CREATE FUNCTION site_api.notifications(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who uuid:=hr.actor(); op text:=cmd->>'action'; target uuid:=(cmd->>'org')::uuid; item uuid:=(cmd->>'id')::uuid;
 key_id uuid:=(cmd->>'request')::uuid; hashes bytea:=sha256(convert_to(cmd::text,'UTF8'));
 prior inbox.receipts; prop hr.intents; person uuid; level text; result jsonb; counter int;
BEGIN
 IF NOT EXISTS(SELECT FROM inbox.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
 IF op='badge' THEN
  IF EXISTS(SELECT FROM inbox.preferences WHERE recipient=who AND NOT badges) THEN RETURN '{"unread":0}'::jsonb; END IF;
  SELECT count(*) INTO counter FROM inbox.deliveries d JOIN hr.intents i ON d.intent=i.id
   WHERE d.recipient=who AND d.read_at IS NULL AND inbox.state_of(i)='PENDING';
  RETURN jsonb_build_object('unread',counter);
 END IF;
 IF op='mail' THEN RETURN inbox.list_for(who,target,(cmd->>'page')::int); END IF;
 IF op NOT IN ('intent','respond','withdraw','settings','mark','readAll','block','unblock') OR key_id IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('s10:key:'||who||':'||key_id,0));
 IF op IN ('intent','withdraw','respond') THEN
  PERFORM FROM hr.organizations WHERE id=target AND status='VERIFIED' AND valid_until>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  level:=hr.role_for(target,who);
  IF op<>'respond' AND NOT coalesce(level IN ('OWNER','ADMIN','HR'),false) THEN RAISE insufficient_privilege; END IF;
 END IF;
 SELECT * INTO prior FROM inbox.receipts WHERE actor=who AND request_id=key_id;
 IF FOUND THEN
  IF prior.fingerprint<>hashes THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN prior.outcome;
 END IF;
 -- Receipts never carry card fields or a contact address.
 result:=jsonb_build_object('confirmed',true);
 IF op='intent' THEN
  IF item IS NULL THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s10:projection:'||item,0));
  SELECT s.owner_auth_user_id INTO person FROM talent.projection p JOIN site_data.sites s ON p.site_id=s.id
   WHERE p.id=item AND p.revision=(cmd->>'revision')::int AND p.contact;
  IF person IS NULL OR person=who THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s10:recipient:'||person,0));
  IF EXISTS(SELECT FROM inbox.preferences WHERE recipient=person AND NOT accepting)
    OR EXISTS(SELECT FROM inbox.blocked WHERE recipient=person AND org=target) THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM hr.intents WHERE org=target AND talent_id=item AND revision=(cmd->>'revision')::int
     AND expires>clock_timestamp() AND state='PENDING') THEN RAISE SQLSTATE 'S9001'; END IF;
  IF (SELECT count(*) FROM hr.intents WHERE org=target AND created>clock_timestamp()-interval '24 hours') >=
     (SELECT daily_limit FROM inbox.runtime) OR
     (SELECT count(*) FROM inbox.deliveries d JOIN hr.intents i ON i.id=d.intent
       WHERE d.recipient=person AND i.created>clock_timestamp()-interval '24 hours')>=5 THEN RAISE SQLSTATE 'S9003'; END IF;
  PERFORM site_api.enterprise_v9(cmd);
  SELECT * INTO STRICT prop FROM hr.intents WHERE org=target AND talent_id=item AND sender=who AND state='PENDING'
    AND revision=(cmd->>'revision')::int AND expires>clock_timestamp() ORDER BY created DESC LIMIT 1;
  INSERT INTO hr.people(uid) VALUES(person) ON CONFLICT(uid) DO NOTHING;
  INSERT INTO inbox.deliveries(intent,recipient) VALUES(prop.id,person);
  result:=result||jsonb_build_object('id',prop.id,'org',target);
 ELSIF op IN ('withdraw','respond') THEN
  SELECT * INTO prop FROM hr.intents WHERE id=item AND org=target;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s10:projection:'||prop.talent_id,0));
  SELECT recipient INTO person FROM inbox.deliveries WHERE intent=item;
  IF person IS NULL OR (op='respond' AND person<>who) OR (op='withdraw' AND level='HR' AND prop.sender<>who)
   THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s10:recipient:'||person,0));
  SELECT * INTO STRICT prop FROM hr.intents WHERE id=item FOR UPDATE;
  IF inbox.state_of(prop)<>'PENDING' OR prop.expires<=clock_timestamp() THEN RAISE SQLSTATE 'PT409'; END IF;
  IF op='respond' THEN
   IF NOT coalesce(cmd->>'decision' IN ('ACCEPTED','DECLINED','IGNORED'),false) THEN RAISE invalid_parameter_value; END IF;
   PERFORM site_api.enterprise_v9(cmd);
  ELSE
   UPDATE hr.intents SET state='CANCELLED' WHERE id=item;
   UPDATE inbox.deliveries SET withdrawn_at=clock_timestamp() WHERE intent=item;
  END IF;
  UPDATE inbox.deliveries SET read_at=coalesce(read_at,clock_timestamp()) WHERE intent=item;
  result:=result||jsonb_build_object('org',target,'id',item);
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('s10:recipient:'||who,0));
  IF op='mark' THEN
   UPDATE inbox.deliveries SET read_at=coalesce(read_at,clock_timestamp()) WHERE intent=item AND recipient=who;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  ELSIF op='readAll' THEN
   UPDATE inbox.deliveries SET read_at=clock_timestamp() WHERE recipient=who AND read_at IS NULL;
  ELSIF op='settings' THEN
   IF jsonb_typeof(cmd->'badges') IS DISTINCT FROM 'boolean' OR jsonb_typeof(cmd->'accepting') IS DISTINCT FROM 'boolean'
    THEN RAISE invalid_parameter_value; END IF;
   INSERT INTO inbox.preferences VALUES(who,(cmd->>'accepting')::boolean,(cmd->>'badges')::boolean)
    ON CONFLICT(recipient) DO UPDATE SET accepting=excluded.accepting,badges=excluded.badges;
  ELSIF op='block' THEN
   IF NOT EXISTS(SELECT FROM inbox.deliveries d JOIN hr.intents i ON d.intent=i.id WHERE d.recipient=who AND i.org=target)
    THEN RAISE insufficient_privilege; END IF;
   INSERT INTO inbox.blocked(recipient,org) VALUES(who,target) ON CONFLICT DO NOTHING;
  ELSIF op='unblock' THEN
   DELETE FROM inbox.blocked WHERE recipient=who AND org=target;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  ELSE RAISE invalid_parameter_value; END IF;
  IF op='block' OR (op='settings' AND cmd->'accepting'='false') THEN
   UPDATE hr.intents i SET state='CANCELLED' FROM inbox.deliveries d WHERE i.id=d.intent AND d.recipient=who
    AND i.state='PENDING' AND (op='settings' OR i.org=target);
  END IF;
 END IF;
 INSERT INTO inbox.receipts(actor,request_id,op,fingerprint,outcome) VALUES(who,key_id,op,hashes,result);
 RETURN result;
END $$;
ALTER FUNCTION site_api.notifications(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.notifications(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.notifications(jsonb) TO s5_gateway;

CREATE FUNCTION site_api.enterprise(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; who uuid:=hr.actor(); target uuid:=(cmd->>'org')::uuid; level text;
BEGIN
 IF cmd->>'action' IN ('intent','respond') THEN RETURN site_api.notifications(cmd); END IF;
 result:=site_api.enterprise_v9(cmd);
 IF NOT EXISTS(SELECT FROM inbox.runtime WHERE enabled) THEN
  IF cmd->>'action'='home' THEN RETURN jsonb_set(result,'{requests}','[]'); END IF;
  IF cmd->>'action'='activity' THEN RETURN jsonb_set(result,'{sent}','[]'); END IF;
 END IF;
 IF cmd->>'action'='activity' THEN
  level:=hr.role_for(target,who);
  result:=jsonb_set(result,'{sent}',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'created',r.created,'state',r.state))
    FROM (SELECT i.id,i.created,inbox.state_of(i) AS state FROM hr.intents i WHERE i.org=target
    AND (level IN ('OWNER','ADMIN') OR (level='HR' AND i.sender=who)) ORDER BY i.created DESC,i.id LIMIT 30) r),'[]'));
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION site_api.enterprise(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.enterprise(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.enterprise(jsonb) TO s5_gateway;
COMMIT;
