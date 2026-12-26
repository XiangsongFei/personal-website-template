BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s11_target',true) IS DISTINCT FROM 'offline-match'
 OR NOT EXISTS(SELECT FROM matching.runtime WHERE NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

-- Only exact aliases on explicitly projected job facets may cross this boundary.
CREATE FUNCTION matching.facts(tags text[],experience text) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT '{"roles":[],"skills":[],"cities":[],"type":[]}'::jsonb ||
  coalesce(jsonb_object_agg(x.kind,x.codes),'{}') ||
  jsonb_build_object('years',CASE WHEN experience ~ '^([0-9]|[1-6][0-9]|70)$' THEN experience::int END)
 FROM (SELECT t.kind,jsonb_agg(t.code ORDER BY t.code) codes FROM matching.terms t WHERE t.aliases && tags GROUP BY t.kind) x
$$;
CREATE FUNCTION matching.keep(spec jsonb,facts jsonb,selected jsonb) RETURNS boolean
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM jsonb_array_elements_text(selected) AS s(k)
 WHERE (CASE WHEN k='years' THEN (facts->>k)::int >= (spec->>k)::int
             WHEN k='skills' AND coalesce(spec->>'skillMode','all')='all' THEN facts->k @> (spec->k)
             ELSE (facts->k) ?| ARRAY(SELECT jsonb_array_elements_text(spec->k)) END) IS NOT TRUE)
$$;
ALTER FUNCTION matching.facts(text[],text) OWNER TO s9_writer;
ALTER FUNCTION matching.keep(jsonb,jsonb,jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION matching.facts(text[],text),matching.keep(jsonb,jsonb,jsonb) FROM PUBLIC;

CREATE FUNCTION site_api.match_results(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=hr.actor();company uuid:=(cmd->>'org')::uuid; op text:=cmd->>'action';
 target uuid:=(cmd->>'job')::uuid; expected int:=(cmd->>'revision')::int;
 criteria jsonb; result jsonb; access_role text; selected jsonb; page_no int; person uuid; version_no int;
BEGIN
 IF NOT EXISTS(SELECT FROM matching.runtime WHERE enabled) OR NOT EXISTS(SELECT FROM inbox.runtime WHERE enabled)
 THEN RAISE insufficient_privilege; END IF;
 IF op='compare' THEN
  IF cmd-ARRAY['action','spec']<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
  PERFORM matching.validate_spec(cmd->'spec');
  SELECT jsonb_build_object('revision',p.revision,'facts',matching.facts(p.facets,p.fields->>'years'))
    INTO result FROM talent.projection p JOIN site_data.sites s ON s.id=p.site_id
    WHERE s.owner_auth_user_id=actor;
  RETURN coalesce(result,'null'::jsonb);
 END IF;
 access_role:=matching.require_role(actor,company,false);
 SELECT j.spec INTO criteria FROM matching.jobs j WHERE j.id=target AND j.org=company AND j.revision=expected;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 IF op='find' THEN
  selected:=cmd->'only';page_no:=(cmd->>'page')::int;
  IF page_no IS NULL OR page_no NOT BETWEEN 0 AND 1000 OR jsonb_typeof(selected) IS DISTINCT FROM 'array'
   THEN RAISE invalid_parameter_value; END IF;
  IF jsonb_array_length(selected)>5 OR EXISTS(SELECT FROM jsonb_array_elements_text(selected) AS f(k)
     WHERE k IS NULL OR k NOT IN ('skills','roles','cities','type','years') OR criteria->k IN ('null'::jsonb,'[]'::jsonb))
   THEN RAISE invalid_parameter_value; END IF;
 ELSIF op='inspect' THEN
  person:=(cmd->>'id')::uuid;version_no:=(cmd->>'version')::int;
  IF person IS NULL OR version_no IS NULL THEN RAISE invalid_parameter_value; END IF;
  selected:='[]';page_no:=0;
 ELSE RAISE invalid_parameter_value; END IF;
 -- Authorization is evaluated by the live projection RLS policy. Contact availability is
 -- independent of inclusion, sort, and explanation. S10 still rechecks every proposal.
 WITH hits AS MATERIALIZED (
   SELECT p.id,p.revision,p.contact,p.updated,p.site_id,matching.facts(p.facets,p.fields->>'years') facts
   FROM talent.projection p
   WHERE (person IS NULL OR (p.id=person AND p.revision=version_no))
    AND (selected='[]' OR matching.keep(criteria,matching.facts(p.facets,p.fields->>'years'),selected))
   ORDER BY p.updated DESC,p.id LIMIT 11 OFFSET page_no*10
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'revision',h.revision,'facts',h.facts,
   'contact',h.contact AND access_role<>'VIEWER' AND s.owner_auth_user_id<>actor
    AND NOT EXISTS(SELECT FROM inbox.preferences x WHERE x.recipient=s.owner_auth_user_id AND NOT x.accepting)
    AND NOT EXISTS(SELECT FROM inbox.blocked x WHERE x.org=company AND x.recipient=s.owner_auth_user_id)
    AND NOT EXISTS(SELECT FROM hr.intents i WHERE i.org=company AND i.talent_id=h.id
      AND ((i.state='PENDING' AND i.revision=h.revision AND i.expires>statement_timestamp())
       OR i.created>statement_timestamp()-interval '10 minutes'))
    AND (SELECT count(*) FROM hr.intents i WHERE i.org=company AND i.created>statement_timestamp()-interval '24 hours')
         <(SELECT daily_limit FROM inbox.runtime)
    AND (SELECT count(*) FROM inbox.deliveries d JOIN hr.intents i ON d.intent=i.id
         WHERE d.recipient=s.owner_auth_user_id AND i.created>statement_timestamp()-interval '24 hours')<5
  ) ORDER BY h.updated DESC,h.id),'[]'::jsonb) INTO result FROM hits h JOIN site_data.sites s ON s.id=h.site_id;
 IF op='inspect' THEN RETURN coalesce(result->0,'null'::jsonb); END IF;
 RETURN jsonb_build_object('items',result-10,'more',jsonb_array_length(result)>10);
END $$;
ALTER FUNCTION site_api.match_results(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.match_results(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.match_results(jsonb) TO s5_gateway;
COMMIT;
