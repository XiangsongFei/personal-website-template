-- Candidate only. No public RPC and no addresses in receipts, choices or event history.
-- The reason is separate from closed. Historical closures are never inferred.
ALTER TABLE cv_contact_candidate.exchange ADD COLUMN IF NOT EXISTS directory_changed boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS current_account_choice ON cv_contact_candidate.choices(person) WHERE enabled;
CREATE OR REPLACE FUNCTION cv_contact_candidate.address(person_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $address$
 SELECT email::text FROM auth.users
 WHERE id=person_id AND email_confirmed_at IS NOT NULL AND deleted_at IS NULL
 AND is_anonymous IS FALSE AND email IS NOT NULL AND length(email) BETWEEN 3 AND 254
 AND (banned_until IS NULL OR banned_until<=statement_timestamp())
$address$;
CREATE OR REPLACE FUNCTION cv_contact_candidate.rotate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $rotate$
BEGIN
 UPDATE cv_contact_candidate.choices SET enabled=false WHERE person=OLD.id AND enabled;
 WITH retired AS (
  UPDATE cv_contact_candidate.exchange SET state='closed',revision=revision+1,updated=clock_timestamp(),selected=NULL,visible_until=NULL,
    directory_changed=(OLD.email IS DISTINCT FROM NEW.email AND NEW.email_confirmed_at IS NOT NULL AND NEW.email IS NOT NULL)
   WHERE person=OLD.id AND state IN ('agreed','chosen','confirming','shared') RETURNING id,revision,updated)
 INSERT INTO cv_contact_candidate.events SELECT id,revision,'directory-change','closed',updated FROM retired;
 RETURN NEW;
END $rotate$;
DO $listener$ BEGIN
IF EXISTS (SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='contact_address_changed') THEN
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='contact_address_changed' AND tgenabled='O' AND tgfoid='cv_contact_candidate.rotate()'::regprocedure)
 THEN RAISE EXCEPTION 'UNEXPECTED_LISTENER';END IF;
ELSE
CREATE TRIGGER contact_address_changed AFTER UPDATE OF email,email_confirmed_at ON auth.users
 FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email OR OLD.email_confirmed_at IS DISTINCT FROM NEW.email_confirmed_at)
 EXECUTE FUNCTION cv_contact_candidate.rotate();
END IF; END $listener$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cv_contact_candidate FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cv_contact_candidate TO ecv_product_writer;
GRANT EXECUTE ON FUNCTION cv_contact_candidate.transition(uuid,uuid,text,integer,uuid,uuid,uuid),
 cv_contact_candidate.address(uuid) TO ecv_product_writer;
GRANT SELECT,INSERT,UPDATE ON cv_contact_candidate.exchange,cv_contact_candidate.choices TO ecv_product_writer;
GRANT INSERT ON cv_contact_candidate.events TO ecv_product_writer;
CREATE OR REPLACE FUNCTION cv_contact_candidate.visit(u uuid,x jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $visit$
DECLARE
 a cv_recruit.intents; prior cv_contact_candidate.exchange;
 op text:=x->>'action'; rid uuid:=(x->>'record')::uuid; expected integer:=(x->>'revision')::integer;
 selected_job uuid:=(x->>'job')::uuid; who boolean; picked uuid; directory uuid; label text;
 answer jsonb; current_time_at timestamptz; company_jobs jsonb;
BEGIN
 IF u IS DISTINCT FROM cv_product_private.actor(false) OR u IS NULL OR rid IS NULL OR expected IS NULL
 OR op IS NULL OR op NOT IN ('read','request','agree','choose','confirm','approve','edit','decline','withdraw','stop','renew')
 OR x-ARRAY['action','intent','record','revision','choice','job','op']<>'{}' THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO STRICT a FROM cv_recruit.intents WHERE id=(x->>'intent')::uuid FOR UPDATE;
 IF u NOT IN(a.sender,a.recipient) OR a.state<>'accepted' THEN RAISE insufficient_privilege;END IF;
 who:=u=a.recipient;
 SELECT * INTO prior FROM cv_contact_candidate.exchange WHERE intent=a.id ORDER BY updated DESC,revision ASC,id LIMIT 1 FOR UPDATE;
 IF NOT (cv_recruit.live(a.sender) AND cv_recruit.live(a.recipient) AND cv_recruit.verified(a.org)
    AND NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=a.sender)
    AND cv_recruit.permitted(a.sender,8) AND cv_recruit.permitted(a.sender,9) AND cv_recruit.permitted(a.sender,10)
    AND cv_recruit.permitted(a.sender,11) AND cv_recruit.permitted(a.recipient,8) AND cv_recruit.permitted(a.recipient,10)
    AND cv_recruit.contactable(a.recipient,a.org) AND coalesce(cv_recruit.access(a.sender,a.org) IN ('owner','admin','hr'),false)
    AND EXISTS(SELECT FROM cv_recruit.cards WHERE handle=a.handle AND rev=a.rev AND contact))
 THEN
  IF prior.state IN ('waiting','agreed','chosen','confirming','shared') THEN
   UPDATE cv_contact_candidate.exchange SET state='closed',revision=revision+1,updated=clock_timestamp(),selected=NULL,visible_until=NULL WHERE id=prior.id;
   INSERT INTO cv_contact_candidate.events VALUES(prior.id,prior.revision+1,'ineligible','closed',clock_timestamp());
  END IF;
  RETURN jsonb_build_object('state','closed','id',rid,'intent',a.id,'revision',0);
 END IF;
 IF prior.id IS NULL AND op='read' THEN
  IF NOT who THEN SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title) ORDER BY updated DESC,id),'[]') INTO company_jobs
   FROM cv_recruit.jobs WHERE org=a.org; END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('id',a.id,'intent',a.id,'state','accepted','revision',0,'jobs',company_jobs));
 END IF;
 IF prior.state='closed' AND prior.directory_changed AND op IN ('read','renew') THEN
  IF who OR prior.company<>a.org OR prior.person<>a.recipient OR prior.recruiter<>a.sender OR prior.intent_rev<>a.rev OR
    NOT EXISTS(SELECT FROM cv_recruit.jobs WHERE id=prior.job AND rev=prior.job_rev AND org=prior.company)
    OR prior.member_id IS DISTINCT FROM (SELECT id FROM cv_recruit.members WHERE org=a.org AND account=a.sender AND access IN ('admin','hr'))
    OR cv_contact_candidate.address(a.recipient) IS NULL THEN
   IF op='renew' THEN RAISE SQLSTATE 'PT409'; END IF;
   RETURN jsonb_build_object('id',prior.id,'intent',a.id,'state','closed','revision',prior.revision);
  END IF;
  IF op='read' THEN
   RETURN jsonb_build_object('id',prior.id,'intent',a.id,'state','closed','revision',prior.revision,'canRenew',true);
  END IF;
 END IF;
 IF op='request' THEN
  IF who OR prior.id IS NOT NULL OR rid<>a.id OR expected<>0 OR selected_job IS NULL THEN RAISE SQLSTATE 'PT409';END IF;
  rid:=gen_random_uuid();
 ELSE
  IF prior.id IS NULL OR (op<>'read' AND rid<>prior.id) THEN RAISE SQLSTATE 'PT409';END IF;
  rid:=prior.id;selected_job:=prior.job;
  IF op='renew' THEN
   IF who OR expected<>prior.revision OR NOT (prior.state='expired' OR (prior.state='closed' AND prior.directory_changed)) OR
     NOT EXISTS(SELECT FROM cv_recruit.jobs WHERE id=prior.job AND rev=prior.job_rev AND org=prior.company)
     THEN RAISE SQLSTATE 'PT409';END IF;
   IF prior.directory_changed THEN UPDATE cv_contact_candidate.exchange SET directory_changed=false WHERE id=rid; END IF;
   op:='request';rid:=gen_random_uuid();expected:=0;
  END IF;
 END IF;
 IF op='choose' THEN
  IF NOT who OR x->>'choice' IS DISTINCT FROM '1' THEN RAISE insufficient_privilege;END IF;
  SELECT id INTO STRICT directory FROM cv_contact_candidate.choices WHERE person=u AND enabled FOR SHARE;
 END IF;
 answer:=cv_contact_candidate.transition(u,rid,op,expected,a.id,selected_job,directory);
 picked:=(answer->>'selected')::uuid;
 answer:=(answer-'selected')||jsonb_build_object('intent',a.id);
 IF (answer->>'stale')::boolean THEN RETURN answer;END IF;
 IF answer->>'state' IN ('waiting','agreed','chosen','confirming','shared','expired') THEN
  SELECT title INTO label FROM cv_recruit.jobs WHERE id=selected_job AND org=a.org;
  answer:=answer||jsonb_build_object('jobTitle',label);
 END IF;
 IF who AND answer->>'state' IN ('agreed','chosen') THEN
  label:=cv_contact_candidate.address(u);
  IF label IS NULL THEN RETURN answer||'{"choices":[]}'::jsonb;END IF;
  INSERT INTO cv_contact_candidate.choices VALUES(gen_random_uuid(),u,true) ON CONFLICT DO NOTHING;
  answer:=answer||jsonb_build_object('choices',jsonb_build_array(jsonb_build_object('id',1,'label',label)));
  IF picked IS NOT NULL THEN answer:=answer||jsonb_build_object('selectedLabel',label);END IF;
 ELSIF answer->>'state'='shared' THEN
  SELECT cv_contact_candidate.address(person) INTO label FROM cv_contact_candidate.choices
   WHERE id=picked AND person=a.recipient AND enabled FOR SHARE;
  current_time_at:=clock_timestamp();
  IF label IS NULL OR (answer->>'until')::timestamptz<=current_time_at THEN RAISE insufficient_privilege;END IF;
  answer:=answer||jsonb_build_object('address',label,'remaining',floor(extract(epoch FROM ((answer->>'until')::timestamptz-current_time_at))*1000));
 END IF;
 RETURN answer;
END $visit$;
REVOKE ALL ON FUNCTION cv_contact_candidate.visit(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION cv_contact_candidate.visit(uuid,jsonb) TO ecv_product_writer;
