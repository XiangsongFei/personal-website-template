-- Isolated candidate only. The trusted service supplies the actor from the
-- authenticated request, never a client field. No public RPC or grants.
BEGIN;
CREATE SCHEMA IF NOT EXISTS cv_contact_candidate;
REVOKE ALL ON SCHEMA cv_contact_candidate FROM PUBLIC;
SET LOCAL search_path=pg_catalog,cv_contact_candidate;
CREATE TABLE IF NOT EXISTS cv_contact_candidate.exchange(
 id uuid PRIMARY KEY, intent uuid NOT NULL REFERENCES cv_recruit.intents(id),
 company uuid NOT NULL, job uuid NOT NULL, recruiter uuid NOT NULL, person uuid NOT NULL,
 intent_rev integer NOT NULL, job_rev integer NOT NULL, member_id uuid,
 state text NOT NULL CHECK(state IN ('waiting','agreed','chosen','confirming','shared','withdrawn','declined','expired','closed','stopped')),
 revision integer NOT NULL DEFAULT 1, deadline timestamptz NOT NULL, visible_until timestamptz,
 selected uuid, changed boolean NOT NULL DEFAULT false, updated timestamptz NOT NULL,
 CHECK(person<>recruiter), CHECK((state='shared')=(visible_until IS NOT NULL)),
 CHECK((state IN ('chosen','confirming','shared'))=(selected IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_exchange ON cv_contact_candidate.exchange(intent)
 WHERE state IN ('waiting','agreed','chosen','confirming','shared');
CREATE TABLE IF NOT EXISTS cv_contact_candidate.events(
 id uuid REFERENCES cv_contact_candidate.exchange(id), version integer, action text NOT NULL,
 state text NOT NULL, at_time timestamptz NOT NULL, PRIMARY KEY(id,version)
);
-- An opaque, independently approved directory reference. No account email.
CREATE TABLE IF NOT EXISTS cv_contact_candidate.choices(
 id uuid PRIMARY KEY, person uuid NOT NULL, enabled boolean NOT NULL DEFAULT true
);
CREATE OR REPLACE FUNCTION cv_contact_candidate.transition(
 actor uuid, request_id uuid, action_name text, expected integer, intent_id uuid DEFAULT NULL,
 job_id uuid DEFAULT NULL, choice uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
 SET search_path=pg_catalog,cv_contact_candidate AS $body$
DECLARE
 r cv_contact_candidate.exchange%ROWTYPE;
 a cv_recruit.intents%ROWTYPE;
 j cv_recruit.jobs%ROWTYPE;
 o cv_recruit.orgs%ROWTYPE;
 member uuid; ts timestamptz; initial boolean; candidate boolean;
 event_name text; stale boolean:=false;
BEGIN
 IF actor IS NULL OR request_id IS NULL OR action_name IS NULL THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 IF choice IS NOT NULL AND action_name<>'choose' THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 SELECT * INTO r FROM cv_contact_candidate.exchange WHERE id=request_id FOR UPDATE;
 initial:=NOT FOUND;
 IF initial THEN
  IF action_name<>'request' OR expected IS DISTINCT FROM 0 OR intent_id IS NULL OR job_id IS NULL THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
  r.id:=request_id; r.intent:=intent_id; r.job:=job_id;
 ELSE
  IF actor NOT IN(r.person,r.recruiter) OR action_name='request' THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 END IF;
 SELECT * INTO STRICT a FROM cv_recruit.intents WHERE id=r.intent FOR SHARE;
 SELECT * INTO j FROM cv_recruit.jobs WHERE id=r.job FOR SHARE;
 SELECT * INTO o FROM cv_recruit.orgs WHERE id=a.org FOR SHARE;
 SELECT id INTO member FROM cv_recruit.members WHERE org=a.org AND account=a.sender AND access IN ('hr','admin') FOR SHARE;
 ts:=clock_timestamp();
 IF initial THEN
  IF actor IS DISTINCT FROM a.sender THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
  r.company:=a.org;r.person:=a.recipient;r.recruiter:=a.sender;r.intent_rev:=a.rev;
  r.job_rev:=j.rev;r.member_id:=member;r.revision:=0;r.changed:=false;
 END IF;
 candidate:=actor=r.person;
 IF NOT initial AND ts<r.updated THEN RAISE EXCEPTION 'CLOCK'; END IF;
 IF initial OR r.state IN ('waiting','agreed','chosen','confirming','shared') THEN
  IF (job_id IS NOT NULL AND job_id<>r.job) OR (intent_id IS NOT NULL AND intent_id<>r.intent)
   OR a.state IS DISTINCT FROM 'accepted' OR a.org IS DISTINCT FROM r.company OR a.rev IS DISTINCT FROM r.intent_rev
   OR a.sender IS DISTINCT FROM r.recruiter OR a.recipient IS DISTINCT FROM r.person
   OR o.state IS DISTINCT FROM 'approved' OR o.expires IS NULL OR o.expires<=ts
   OR j.org IS DISTINCT FROM r.company OR j.rev IS DISTINCT FROM r.job_rev
   OR member IS DISTINCT FROM r.member_id OR (member IS NULL AND o.owner_id IS DISTINCT FROM r.recruiter)
   OR EXISTS(SELECT 1 FROM cv_recruit.blocked WHERE account=r.person AND org=r.company)
   OR (r.selected IS NOT NULL AND NOT EXISTS(SELECT 1 FROM choices WHERE id=r.selected AND person=r.person AND enabled)) THEN
   IF initial THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
   r.state:='closed';event_name:='invalidated';
  ELSIF initial THEN
   -- A new explicit request must not depend on anyone having read the old
   -- record. Retire only elapsed grants and audit in the same transaction.
   WITH retired AS (
    UPDATE exchange SET state='expired',revision=revision+1,updated=ts,
      visible_until=NULL,selected=NULL
    WHERE intent=r.intent AND state IN ('waiting','agreed','chosen','confirming','shared')
      AND updated<=ts AND coalesce(visible_until,deadline)<=ts
    RETURNING id,revision
   )
   INSERT INTO events SELECT id,revision,'timeout','expired',ts FROM retired;
   r.state:='waiting';r.deadline:=ts+interval '72 hours';event_name:='request';
  ELSIF ts>=coalesce(r.visible_until,r.deadline) THEN
   r.state:='expired';event_name:='timeout';
  ELSIF action_name<>'read' AND expected IS DISTINCT FROM r.revision THEN stale:=true;
  ELSIF action_name<>'read' THEN
   event_name:=action_name;
   CASE
    WHEN action_name='withdraw' AND r.state<>'shared' THEN r.state:='withdrawn';
    WHEN action_name='decline' AND candidate AND r.state<>'shared' THEN r.state:='declined';
    WHEN action_name='agree' AND candidate AND r.state='waiting' THEN r.state:='agreed';
    WHEN action_name='choose' AND candidate AND r.state IN('agreed','chosen') AND
     EXISTS(SELECT 1 FROM choices WHERE id=choice AND person=actor AND enabled) THEN r.state:='chosen';r.selected:=choice;
    WHEN action_name='confirm' AND candidate AND r.state='chosen' THEN r.state:='confirming';
    WHEN action_name='approve' AND NOT candidate AND r.state='confirming' THEN r.state:='shared';r.visible_until:=ts+interval '24 hours';r.changed:=false;
    WHEN action_name='edit' AND candidate AND r.state IN ('shared','confirming') THEN
     IF r.state='shared' THEN r.deadline:=ts+interval '72 hours'; END IF;
     r.state:='agreed';r.changed:=true;
    WHEN action_name='stop' AND r.state='shared' THEN r.state:='stopped';
    ELSE RAISE EXCEPTION 'NOT_ALLOWED';
   END CASE;
  END IF;
 ELSIF action_name<>'read' THEN stale:=true;
 END IF;
 IF event_name IS NOT NULL THEN
  r.revision:=r.revision+1;r.updated:=ts;
  IF r.state NOT IN('shared','confirming','chosen') THEN r.selected:=NULL; END IF;
  IF r.state<>'shared' THEN r.visible_until:=NULL; END IF;
  IF initial THEN
   INSERT INTO exchange(id,intent,company,job,recruiter,person,intent_rev,job_rev,member_id,state,revision,deadline,visible_until,selected,changed,updated)
   VALUES(r.id,r.intent,r.company,r.job,r.recruiter,r.person,r.intent_rev,r.job_rev,r.member_id,r.state,r.revision,r.deadline,r.visible_until,r.selected,r.changed,r.updated);
  ELSE UPDATE exchange SET state=r.state,revision=r.revision,updated=ts,deadline=r.deadline,
   visible_until=r.visible_until,selected=r.selected,changed=r.changed WHERE id=r.id; END IF;
  INSERT INTO events VALUES(r.id,r.revision,event_name,r.state,ts);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',r.id,'revision',r.revision,'state',r.state,'stale',stale,
  'deadline',CASE WHEN r.state IN ('waiting','agreed','chosen','confirming') THEN r.deadline END,
  'until',r.visible_until,'selected',CASE WHEN r.state='shared' OR (candidate AND r.state='chosen') THEN r.selected END));
END;
$body$;
REVOKE ALL ON FUNCTION cv_contact_candidate.transition(uuid,uuid,text,integer,uuid,uuid,uuid) FROM PUBLIC;
COMMIT;
