BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s11_target',true) IS DISTINCT FROM 'offline-match'
 OR NOT EXISTS(SELECT FROM matching.runtime WHERE NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE FUNCTION matching.require_role(actor uuid,company uuid,writing boolean) RETURNS text
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE access_role text;
BEGIN
 IF NOT EXISTS(SELECT FROM matching.runtime WHERE enabled) OR NOT EXISTS(SELECT FROM inbox.runtime WHERE enabled)
 THEN RAISE insufficient_privilege; END IF;
 IF writing THEN
  PERFORM FROM hr.organizations WHERE id=company AND status='VERIFIED' AND valid_until>clock_timestamp() FOR UPDATE;
 ELSE
  PERFORM FROM hr.organizations WHERE id=company AND status='VERIFIED' AND valid_until>clock_timestamp() FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 access_role:=hr.role_for(company,actor);
 IF access_role IS NULL OR (writing AND access_role NOT IN ('OWNER','ADMIN','HR')) THEN RAISE insufficient_privilege; END IF;
 RETURN access_role;
END $$;
ALTER FUNCTION matching.require_role(uuid,uuid,boolean) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION matching.require_role(uuid,uuid,boolean) FROM PUBLIC;

CREATE FUNCTION site_api.matching(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=hr.actor(); company uuid:=(cmd->>'org')::uuid; op text:=cmd->>'action';
 target uuid:=(cmd->>'job')::uuid; rid uuid:=(cmd->>'request')::uuid; expected integer:=(cmd->>'revision')::int;
 spec_in jsonb:=cmd->'spec'; fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8'));
 prior matching.revisions; current_job matching.jobs;
BEGIN
 IF op='spaces' THEN
  IF NOT EXISTS(SELECT FROM matching.runtime WHERE enabled) OR NOT EXISTS(SELECT FROM inbox.runtime WHERE enabled)
   THEN RAISE insufficient_privilege; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'role',hr.role_for(o.id,actor),
    'profile',jsonb_build_object('zh',o.profile->>'zh','en',o.profile->>'en')) ORDER BY o.id),'[]')
   FROM hr.organizations o WHERE o.status='VERIFIED' AND o.valid_until>clock_timestamp() AND hr.role_for(o.id,actor) IS NOT NULL);
 END IF;
 PERFORM matching.require_role(actor,company,op='save');
 IF op='jobs' THEN
  RETURN (SELECT coalesce(jsonb_agg(j ORDER BY j.updated DESC,j.id),'[]')
   FROM (SELECT id,name,revision,spec,updated FROM matching.jobs WHERE org=company ORDER BY updated DESC,id LIMIT 50) j);
 END IF;
 IF op IS DISTINCT FROM 'save' OR rid IS NULL OR expected IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM matching.validate_spec(spec_in);
 SELECT * INTO prior FROM matching.revisions WHERE editor=actor AND request=rid;
 IF FOUND THEN
  IF prior.digest<>fingerprint THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN jsonb_build_object('id',prior.job,'revision',prior.revision);
 END IF;
 IF target IS NULL AND expected=0 THEN
  IF (SELECT count(*) FROM matching.jobs WHERE org=company)>=50 THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO matching.jobs(org,name,spec,revision) VALUES(company,coalesce(cmd->>'name',''),spec_in,1) RETURNING * INTO current_job;
 ELSE
  UPDATE matching.jobs SET name=coalesce(cmd->>'name',name),revision=revision+1,spec=spec_in,updated=clock_timestamp()
   WHERE org=company AND id=target AND revision=expected RETURNING * INTO current_job;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 END IF;
 INSERT INTO matching.revisions(job,revision,editor,request,digest)
  VALUES(current_job.id,current_job.revision,actor,rid,fingerprint);
 RETURN jsonb_build_object('id',current_job.id,'revision',current_job.revision);
END $$;
ALTER FUNCTION site_api.matching(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.matching(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.matching(jsonb) TO s5_gateway;
COMMIT;
