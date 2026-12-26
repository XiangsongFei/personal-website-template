BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres'
 OR current_setting('ecv.s9_target',true) IS DISTINCT FROM 'isolated-organizations'
 OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
 OR EXISTS(SELECT FROM hr.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

ALTER TABLE hr.organizations ADD COLUMN rejection_reason text
 CHECK (rejection_reason IS NULL OR (status='REJECTED' AND length(btrim(rejection_reason)) BETWEEN 1 AND 500));

ALTER TABLE hr.events ADD COLUMN fingerprint bytea;
CREATE FUNCTION hr.available(person uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM talent.frozen f JOIN site_data.sites s ON s.id=f.site_id WHERE s.owner_auth_user_id=person)
$$;
ALTER FUNCTION hr.available(uuid) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION hr.available(uuid) FROM PUBLIC;
CREATE FUNCTION hr.home(who uuid) RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 WITH mine AS (
  SELECT o.*,hr.role_for(o.id,who) AS level FROM hr.organizations o
  WHERE o.owner_id=who OR EXISTS(SELECT FROM hr.members m WHERE m.org=o.id AND uid=who)
 ), accessible AS (
  SELECT *,status='VERIFIED' AND valid_until>clock_timestamp() AS ready FROM mine
 )
 SELECT jsonb_build_object(
 'tag',(SELECT tag FROM hr.people WHERE uid=who),
 'orgs',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'id',o.id,'profile',o.profile,'role',level,'status',CASE WHEN status='VERIFIED' AND NOT ready THEN 'EXPIRED' ELSE status END,
  'reason',CASE WHEN level='OWNER' THEN rejection_reason END,'revision',revision,'expires',valid_until,'members',(SELECT jsonb_agg(jsonb_build_object('tag',p.tag,'role',hr.role_for(o.id,p.uid)) ORDER BY p.tag)
   FROM hr.people p WHERE p.uid=o.owner_id OR EXISTS(SELECT FROM hr.members m WHERE m.org=o.id AND m.uid=p.uid)),
  'invitations',CASE WHEN level IN ('ADMIN','OWNER') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('tag',p.tag,'role',i.role,'state',
   CASE WHEN i.expires<=clock_timestamp() AND state='PENDING' THEN 'EXPIRED' ELSE state END) ORDER BY i.expires DESC)
    FROM hr.invites i JOIN hr.people p ON p.uid=i.recipient WHERE i.org=o.id),'[]') ELSE '[]'::jsonb END
 ) ORDER BY o.updated DESC,o.id) FROM accessible o),'[]'),
 'incoming',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'org',i.org,'profile',o.profile,'role',i.role,'expires',i.expires))
   FROM hr.invites i JOIN hr.organizations o ON o.id=i.org WHERE i.recipient=who AND i.state='PENDING' AND i.expires>clock_timestamp()
   AND hr.available(i.sender) AND o.status<>'DISABLED'),'[]'),
 'queue',coalesce((SELECT jsonb_agg(jsonb_build_object('org',id,'profile',profile,'revision',revision) ORDER BY updated)
   FROM hr.organizations WHERE status='PENDING' AND owner_id<>who AND hr.role_for(id,who) IS NULL
   AND EXISTS(SELECT FROM hr.runtime WHERE reviewer=who)),'[]'),
 'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('org',i.org,'id',i.id,'profile',o.profile,'state',i.state,'expires',i.expires) ORDER BY i.created DESC)
  FROM hr.intents i JOIN hr.organizations o ON o.id=i.org JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision
  JOIN site_data.sites s ON s.id=p.site_id WHERE s.owner_auth_user_id=who AND p.contact AND i.state<>'CANCELLED'
  AND i.expires>clock_timestamp() AND o.status='VERIFIED' AND o.valid_until>clock_timestamp()
  AND hr.available(i.sender) AND hr.role_for(o.id,i.sender) IN ('OWNER','ADMIN','HR')),'[]'))
$$;

CREATE FUNCTION site_api.enterprise(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who uuid:=hr.actor(); operation_name text:=cmd->>'action'; target uuid:=(cmd->>'org')::uuid;
 token_id uuid:=(cmd->>'request')::uuid; other uuid; new_role text:=cmd->>'role';
 company hr.organizations; level text; previous text; invitation hr.invites; intent hr.intents;
 prior hr.events; fingerprint_in bytea; card talent.projection; data jsonb:=cmd->'profile'; approved boolean;
BEGIN
 IF operation_name='home' THEN RETURN hr.home(who); END IF;
 IF operation_name IN ('create','edit') AND (
    jsonb_typeof(data) IS DISTINCT FROM 'object' OR NOT (data ?& ARRAY['zh','en','city','industry','size','about','website','responsibility'])
    OR data-ARRAY['zh','en','city','industry','size','about','website','responsibility']<>'{}'::jsonb
    OR EXISTS(SELECT FROM jsonb_each(data) WHERE jsonb_typeof(value)<>'string' OR length(value#>>'{}')>800)
    OR coalesce(trim(data->>'zh')||trim(data->>'en'),'')='') THEN RAISE invalid_parameter_value; END IF;
 IF operation_name='create' THEN
  INSERT INTO hr.organizations(owner_id,profile) VALUES(who,data) RETURNING id INTO target;
 ELSE
  SELECT * INTO company FROM hr.organizations WHERE id=target FOR UPDATE;
  IF NOT FOUND OR company.status='DISABLED' THEN RAISE insufficient_privilege; END IF;
  level:=hr.role_for(target,who);
  approved:=company.status='VERIFIED' AND company.valid_until>clock_timestamp();
  IF operation_name='membersReply' THEN
   SELECT * INTO invitation FROM hr.invites WHERE org=target AND recipient=who AND id=(cmd->>'id')::uuid
    AND state='PENDING' AND expires>clock_timestamp() FOR UPDATE;
   IF NOT FOUND OR NOT hr.available(invitation.sender) OR level IS NOT NULL OR cmd->>'decision' NOT IN ('ACCEPTED','DECLINED') THEN RAISE insufficient_privilege; END IF;
   IF cmd->>'decision'='ACCEPTED' THEN INSERT INTO hr.members VALUES(target,who,invitation.role); END IF;
   UPDATE hr.invites SET state=cmd->>'decision' WHERE id=invitation.id;
  ELSIF operation_name='respond' THEN
   SELECT i.* INTO intent FROM hr.intents i JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision
    JOIN site_data.sites s ON s.id=p.site_id WHERE i.org=target AND i.id=(cmd->>'id')::uuid AND s.owner_auth_user_id=who
    AND i.state='PENDING' AND i.expires>clock_timestamp() AND p.contact;
   IF NOT FOUND OR NOT approved OR NOT hr.available(intent.sender) OR NOT coalesce(hr.role_for(target,intent.sender) IN ('OWNER','ADMIN','HR'),false)
     OR cmd->>'decision' NOT IN ('ACCEPTED','DECLINED','IGNORED') THEN RAISE insufficient_privilege; END IF;
   UPDATE hr.intents SET state=cmd->>'decision' WHERE id=intent.id;
  ELSIF operation_name IN ('approve','reject','edit','submit','disable') THEN
   IF operation_name IN ('approve','reject') THEN
    IF NOT EXISTS(SELECT FROM hr.runtime WHERE reviewer=who) OR level IS NOT NULL OR company.status<>'PENDING'
      THEN RAISE insufficient_privilege; END IF;
   ELSIF level IS DISTINCT FROM 'OWNER' THEN RAISE insufficient_privilege; END IF;
   IF (cmd->>'revision')::int IS DISTINCT FROM company.revision THEN RAISE SQLSTATE 'PT409'; END IF;
   IF operation_name='submit' AND (company.status NOT IN ('DRAFT','REJECTED') OR EXISTS(
      SELECT FROM jsonb_each_text(company.profile) WHERE key<>'website' AND trim(value)='')) THEN RAISE invalid_parameter_value; END IF;
   IF operation_name='edit' AND company.status='PENDING' THEN RAISE insufficient_privilege; END IF;
   IF operation_name='reject' AND (jsonb_typeof(cmd->'reason') IS DISTINCT FROM 'string' OR
      length(trim(cmd->>'reason')) NOT BETWEEN 1 AND 500 OR cmd->>'reason' ~ '^[[:space:]]*$')
     THEN RAISE invalid_parameter_value; END IF;
   UPDATE hr.organizations SET rejection_reason=CASE WHEN operation_name='reject' THEN trim(cmd->>'reason') END,status=CASE operation_name WHEN 'approve' THEN 'VERIFIED' WHEN 'reject' THEN 'REJECTED'
    WHEN 'submit' THEN 'PENDING' WHEN 'disable' THEN 'DISABLED' ELSE 'DRAFT' END,
    profile=CASE WHEN operation_name='edit' THEN data ELSE profile END,
    valid_until=CASE WHEN operation_name='approve' THEN clock_timestamp()+interval '7 days' END,
    revision=revision+1, updated=clock_timestamp() WHERE id=target;
   IF operation_name IN ('disable','edit') THEN
    UPDATE hr.intents SET state='CANCELLED' WHERE org=target AND state='PENDING';
    UPDATE hr.invites SET state='CANCELLED' WHERE org=target AND state='PENDING';
   END IF;
  ELSIF level IS NULL THEN RAISE insufficient_privilege;
  ELSIF operation_name IN ('invite','role','remove','leave') THEN
   SELECT uid INTO other FROM hr.people WHERE tag=cmd->>'tag';
   IF operation_name='leave' THEN other:=who;
   ELSIF level NOT IN ('OWNER','ADMIN') OR other=who THEN RAISE insufficient_privilege; END IF;
   IF other IS NULL OR other=company.owner_id OR EXISTS(SELECT FROM hr.runtime WHERE reviewer=other) THEN RAISE insufficient_privilege; END IF;
   previous:=hr.role_for(target,other);
   IF level='ADMIN' AND operation_name<>'leave' AND (previous='ADMIN' OR new_role='ADMIN') THEN RAISE insufficient_privilege; END IF;
   IF operation_name='invite' THEN
    IF previous IS NOT NULL THEN RAISE SQLSTATE 'PT409'; END IF;
    UPDATE hr.invites SET state='EXPIRED' WHERE org=target AND recipient=other AND state='PENDING' AND expires<=clock_timestamp();
    INSERT INTO hr.invites(org,recipient,sender,role) VALUES(target,other,who,new_role);
   ELSE
    IF previous IS NULL THEN RAISE SQLSTATE 'PT409'; END IF;
    IF operation_name='role' THEN UPDATE hr.members SET role=new_role WHERE org=target AND uid=other;
    ELSE DELETE FROM hr.members WHERE org=target AND uid=other; END IF;
    UPDATE hr.invites SET state='CANCELLED' WHERE org=target AND sender=other AND state='PENDING';
    UPDATE hr.intents SET state='CANCELLED' WHERE org=target AND sender=other AND state='PENDING';
   END IF;
  ELSIF NOT approved THEN RAISE insufficient_privilege;
  ELSIF operation_name='activity' THEN
   RETURN jsonb_build_object('saved',coalesce((SELECT jsonb_agg(item ORDER BY item.added DESC) FROM (
    SELECT p.id,p.fields,p.revision,p.contact,b.added FROM hr.bookmarks b JOIN talent.projection p ON p.id=b.talent_id
    WHERE b.org=target ORDER BY b.added DESC,p.id LIMIT 13 OFFSET ((cmd->>'page')::int*12)) item),'[]'),
    -- Terminal receipts survive revocation. No talent identifier or profile content is retained in the response.
    'sent',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(item)) ORDER BY item.created DESC) FROM (
     SELECT i.id,i.created,
      CASE WHEN i.state='PENDING' AND i.expires>clock_timestamp() THEN p.fields->>'name' END AS name,
      CASE WHEN i.state<>'PENDING' THEN i.state WHEN i.expires<=clock_timestamp() THEN 'EXPIRED'
       WHEN p.id IS NULL THEN 'CANCELLED' ELSE 'PENDING' END AS state
     FROM hr.intents i LEFT JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision AND p.contact AND hr.available(i.sender)
     WHERE i.org=target AND (level IN ('OWNER','ADMIN') OR (level='HR' AND i.sender=who)) ORDER BY i.created DESC LIMIT 30) item),'[]'));
  ELSIF operation_name IN ('saveTalent','unsave','intent') AND level IN ('OWNER','ADMIN','HR') THEN
   SELECT * INTO card FROM talent.projection WHERE id=(cmd->>'id')::uuid;
   IF NOT FOUND OR card.revision IS DISTINCT FROM (cmd->>'revision')::int THEN RAISE SQLSTATE 'PT409'; END IF;
   IF operation_name IN ('saveTalent','unsave') THEN
    fingerprint_in:=sha256(convert_to(cmd::text,'UTF8'));
    SELECT * INTO prior FROM hr.events WHERE uid=who AND request_id=token_id;
    IF FOUND THEN
     IF prior.fingerprint IS DISTINCT FROM fingerprint_in THEN RAISE SQLSTATE 'PT409'; END IF;
     RETURN jsonb_build_object('org',target);
    END IF;
   END IF;
   IF operation_name='saveTalent' THEN INSERT INTO hr.bookmarks(org,talent_id) VALUES(target,card.id);
   ELSIF operation_name='unsave' THEN DELETE FROM hr.bookmarks WHERE org=target AND talent_id=card.id;
   ELSE
    IF NOT card.contact OR EXISTS(SELECT FROM site_data.sites WHERE id=card.site_id AND owner_auth_user_id=who)
     THEN RAISE insufficient_privilege; END IF;
    IF EXISTS(SELECT FROM hr.intents WHERE org=target AND talent_id=card.id AND state='PENDING'
        AND revision=card.revision AND expires>clock_timestamp()) THEN RAISE SQLSTATE 'S9001'; END IF;
    IF EXISTS(SELECT FROM hr.intents WHERE org=target AND talent_id=card.id
        AND created>clock_timestamp()-interval '10 minutes') THEN RAISE SQLSTATE 'S9002'; END IF;
    INSERT INTO hr.intents(org,sender,talent_id,revision) VALUES(target,who,card.id,card.revision);
   END IF;
  ELSE RAISE insufficient_privilege; END IF;
 END IF;
 INSERT INTO hr.events(uid,request_id,org,operation,fingerprint) VALUES(who,token_id,target,operation_name,fingerprint_in);
 RETURN jsonb_build_object('org',target);
END $$;
ALTER FUNCTION hr.home(uuid) OWNER TO s9_writer;
ALTER FUNCTION site_api.enterprise(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION hr.home(uuid),site_api.enterprise(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.enterprise(jsonb) TO s5_gateway;
COMMIT;
