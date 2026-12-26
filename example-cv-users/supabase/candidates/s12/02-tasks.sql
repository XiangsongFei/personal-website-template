BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s12_target',true) IS DISTINCT FROM 'local-agent'
 OR NOT EXISTS(SELECT FROM recruiting.runtime WHERE NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE FUNCTION site_api.recruiting(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who uuid:=hr.actor();company uuid:=(cmd->>'org')::uuid;op text:=cmd->>'op';
 rid uuid:=(cmd->>'request')::uuid; target uuid:=(cmd->>'task')::uuid; level text;
 item recruiting.tasks;post matching.jobs;ticket recruiting.proposals;prior recruiting.events;
 fp bytea:=sha256(convert_to(cmd::text,'UTF8'));answer jsonb;card jsonb;context jsonb;
 state_next text;sent_id uuid;writing boolean:=op NOT IN ('list','view','find','inspect');
BEGIN
 IF NOT EXISTS(SELECT FROM recruiting.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
 level:=matching.require_role(who,company,writing);
 IF level NOT IN ('OWNER','ADMIN','HR') THEN RAISE insufficient_privilege; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x.updated DESC,x.id),'[]') FROM
   (SELECT id,goal,state,revision,updated FROM recruiting.tasks
    WHERE org=company AND (level<>'HR' OR creator=who) ORDER BY updated DESC,id LIMIT 100) x);
 END IF;
 IF writing THEN
  IF rid IS NULL THEN RAISE invalid_parameter_value; END IF;
  SELECT * INTO prior FROM recruiting.events WHERE actor=who AND request=rid;
  IF FOUND THEN
   IF prior.digest<>fp THEN RAISE SQLSTATE 'PT409'; END IF;
   IF NOT EXISTS(SELECT FROM recruiting.tasks WHERE id=prior.task AND org=company AND (level<>'HR' OR creator=who))
    THEN RAISE insufficient_privilege; END IF;
   RETURN prior.receipt;
  END IF;
 END IF;
 IF op='create' THEN
  SELECT * INTO post FROM matching.jobs WHERE org=company AND id=(cmd->>'job')::uuid AND revision=(cmd->>'jobRevision')::int;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  IF (SELECT count(*) FROM recruiting.tasks WHERE org=company)>=100 THEN RAISE invalid_parameter_value; END IF;
  PERFORM recruiting.admit(who,company,op,rid);
  INSERT INTO recruiting.tasks(org,creator,job,job_revision,goal,jd)
    VALUES(company,who,post.id,post.revision,cmd->>'goal',cmd->>'jd') RETURNING * INTO item;
 ELSE
  SELECT * INTO item FROM recruiting.tasks WHERE id=target AND org=company AND (level<>'HR' OR creator=who);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO post FROM matching.jobs WHERE org=company AND id=item.job AND revision=item.job_revision;
  context:=jsonb_build_object('org',company,'job',item.job,'revision',item.job_revision);
  IF op='view' THEN
   answer:=jsonb_build_object('id',item.id,'goal',item.goal,'state',item.state,'revision',item.revision,
     'jd',item.jd,'jobRevision',item.job_revision,'spec',post.spec,'updated',item.updated,
     'events',(SELECT count(*) FROM recruiting.events WHERE task=item.id),
     'progress',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'state',inbox.state_of(i),'created',i.created)
       ORDER BY i.created DESC),'[]') FROM recruiting.proposals p JOIN hr.intents i ON i.id=p.sent WHERE p.task=item.id));
   IF item.state='ACTIVE' AND post.id IS NOT NULL THEN
    SELECT * INTO ticket FROM recruiting.proposals WHERE task=target AND actor=who AND basis=item.revision AND expires>clock_timestamp() AND sent IS NULL;
    IF FOUND THEN
     card:=site_api.match_results(context||jsonb_build_object('action','inspect','id',ticket.talent_id,'version',ticket.version));
     IF card->'contact'='true' THEN
      answer:=answer||jsonb_build_object('proposal',jsonb_build_object('id',ticket.id,'text',ticket.draft,'expires',ticket.expires,'card',card));
     END IF;
    END IF;
   END IF;
   RETURN answer;
  END IF;
  IF item.revision IS DISTINCT FROM (cmd->>'revision')::int OR item.state='CANCELLED'
    OR (post.id IS NULL AND op NOT IN ('cancel','pause')) THEN RAISE SQLSTATE 'PT409'; END IF;
  IF op='find' AND item.state='ACTIVE' THEN
   RETURN site_api.match_results(context||jsonb_build_object('action','find','page',cmd->'page','only',cmd->'only'));
  ELSIF op='inspect' AND item.state='ACTIVE' THEN
   RETURN site_api.match_results(context||jsonb_build_object('action','inspect','id',cmd->'id','version',cmd->'version'));
  END IF;
  IF NOT writing THEN RAISE insufficient_privilege; END IF;
  PERFORM recruiting.admit(who,company,op,rid);
  state_next:=item.state;
  IF op='edit' AND item.state='DRAFT' THEN
   item.jd:=cmd->>'jd';
  ELSIF op='confirm' AND item.state='DRAFT' AND cmd->'human'='true' THEN
   item.confirmed_by:=who;state_next:='ACTIVE';
  ELSIF op='pause' AND item.state='ACTIVE' THEN state_next:='PAUSED';
  ELSIF op='resume' AND item.state='PAUSED' THEN state_next:='ACTIVE';
  ELSIF op='cancel' AND cmd->'human'='true' THEN state_next:='CANCELLED';
  ELSIF op='prepare' AND item.state='ACTIVE' THEN
   card:=site_api.match_results(context||jsonb_build_object('action','inspect','id',cmd->'id','version',cmd->'version'));
   IF card->'contact' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
   INSERT INTO recruiting.proposals(task,actor,basis,talent_id,version,draft)
    VALUES(target,who,item.revision+1,(cmd->>'id')::uuid,(cmd->>'version')::int,cmd->>'text') RETURNING * INTO ticket;
  ELSIF op='execute' AND item.state='ACTIVE' AND cmd->'human'='true' THEN
   SELECT * INTO ticket FROM recruiting.proposals WHERE task=target AND id=(cmd->>'proposal')::uuid
    AND actor=who AND basis=item.revision AND expires>clock_timestamp() AND sent IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   card:=site_api.match_results(context||jsonb_build_object('action','inspect','id',ticket.talent_id,'version',ticket.version));
   IF card->'contact' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
   -- Independent internal key prevents linking a replayed S10 receipt to a new task.
   sent_id:=(site_api.notifications(jsonb_build_object('action','intent','org',company,'id',ticket.talent_id,
    'revision',ticket.version,'request',gen_random_uuid()))->>'id')::uuid;
   UPDATE recruiting.proposals SET confirmed_at=clock_timestamp(),sent=sent_id WHERE id=ticket.id;
  ELSE RAISE invalid_parameter_value; END IF;
  UPDATE recruiting.tasks SET state=state_next,jd=item.jd,confirmed_by=item.confirmed_by,
    revision=revision+1,updated=clock_timestamp() WHERE id=target RETURNING * INTO item;
 END IF;
 answer:=jsonb_build_object('id',item.id,'revision',item.revision,'state',item.state);
 INSERT INTO recruiting.events VALUES(who,rid,item.id,item.revision,op,fp,answer,clock_timestamp());
 RETURN answer;
END $$;
ALTER FUNCTION site_api.recruiting(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.recruiting(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.recruiting(jsonb) TO s5_gateway;
COMMIT;
