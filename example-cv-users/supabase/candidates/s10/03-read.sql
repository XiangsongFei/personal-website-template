BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres' OR current_setting('listen_addresses')<>''
 OR inet_server_addr() IS NOT NULL OR current_setting('ecv.s10_target',true) IS DISTINCT FROM 'inbox-fixture'
 OR EXISTS(SELECT FROM inbox.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE FUNCTION inbox.list_for(who uuid,target uuid,page_number int) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE level text; batch jsonb; total int; pref inbox.preferences; blocked jsonb;
BEGIN
 IF page_number IS NULL OR page_number NOT BETWEEN 0 AND 1000 THEN RAISE invalid_parameter_value; END IF;
 IF target IS NOT NULL THEN
  PERFORM FROM hr.organizations WHERE id=target AND status='VERIFIED' AND valid_until>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  level:=hr.role_for(target,who);
  IF NOT coalesce(level IN ('OWNER','ADMIN','HR'),false) THEN RAISE insufficient_privilege; END IF;
 END IF;
 SELECT * INTO pref FROM inbox.preferences WHERE recipient=who;
 SELECT coalesce(jsonb_agg(jsonb_build_object('org',b.org,'company',CASE WHEN o.status='VERIFIED' AND o.valid_until>statement_timestamp() THEN o.profile->>'zh' ELSE '企业不可用' END,'companyEn',CASE WHEN o.status='VERIFIED' AND o.valid_until>statement_timestamp() THEN o.profile->>'en' ELSE 'Company unavailable' END) ORDER BY b.blocked_at DESC),'[]')
 INTO blocked FROM inbox.blocked b JOIN hr.organizations o ON o.id=b.org WHERE b.recipient=who AND target IS NULL;
 SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id,'org',r.org,'company',r.zh,'companyEn',r.en,
  'state',r.state,'created',r.created,'expires',r.expires,'read',CASE WHEN target IS NULL THEN r.read_at IS NOT NULL OR r.state<>'PENDING' END,
  'name',CASE WHEN target IS NOT NULL AND r.state='PENDING' THEN r.person_name END)) ORDER BY r.created DESC,r.id)
 INTO batch FROM (
  SELECT i.id,i.org,i.created,i.expires,inbox.state_of(i) AS state,CASE WHEN o.status='VERIFIED' AND o.valid_until>statement_timestamp() THEN o.profile->>'zh' ELSE '企业不可用' END zh,CASE WHEN o.status='VERIFIED' AND o.valid_until>statement_timestamp() THEN o.profile->>'en' ELSE 'Company unavailable' END en,
   d.read_at,p.fields->>'name' person_name
   FROM hr.intents i JOIN hr.organizations o ON o.id=i.org LEFT JOIN inbox.deliveries d ON d.intent=i.id
   LEFT JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision AND p.contact
   WHERE (target IS NULL AND d.recipient=who) OR
     (target IS NOT NULL AND i.org=target AND (level IN ('OWNER','ADMIN') OR i.sender=who))
   ORDER BY i.created DESC,i.id LIMIT 13 OFFSET page_number*12) r;
 IF target IS NULL THEN
  SELECT count(*) INTO total FROM inbox.deliveries d JOIN hr.intents i ON d.intent=i.id
   WHERE d.recipient=who AND d.read_at IS NULL AND inbox.state_of(i)='PENDING';
 END IF;
 RETURN jsonb_build_object('rows',coalesce(batch-12,'[]'::jsonb),'more',coalesce(jsonb_array_length(batch)>12,false),
 'unread',coalesce(total,0),'accepting',coalesce(pref.accepting,true),'badges',coalesce(pref.badges,true),'blocked',blocked);
END $$;
ALTER FUNCTION inbox.list_for(uuid,uuid,int) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION inbox.list_for(uuid,uuid,int) FROM PUBLIC;
COMMIT;
