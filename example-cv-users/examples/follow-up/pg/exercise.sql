CREATE FUNCTION fixture.uid(n int) RETURNS uuid IMMUTABLE LANGUAGE sql AS $$SELECT lpad(n::text,32,'0')::uuid$$;
SET search_path=fixture,cv_contact_candidate,cv_recruit,pg_catalog;
INSERT INTO orgs VALUES(uid(3),uid(9),'approved','2040-01-01 UTC');
INSERT INTO members VALUES(uid(4),uid(3),uid(1),'hr');
INSERT INTO jobs VALUES(uid(5),uid(3),1);
INSERT INTO choices VALUES(uid(6),uid(2),true),(uid(7),uid(2),true);
CREATE FUNCTION fixture.step(n int,who int,op text,rev int,mail int DEFAULT NULL) RETURNS jsonb
 LANGUAGE sql AS $$ SELECT transition(uid(who),uid(1000+n),op,rev,CASE WHEN op='request' THEN uid(n) END,CASE WHEN op='request' THEN uid(5) END,uid(mail)) $$;
CREATE FUNCTION fixture.checkit(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'failed %',label; END IF; RAISE NOTICE 'PASS %',label; END $$;
DO $$
DECLARE i int;v jsonb;
BEGIN
 FOR i IN 20..31 LOOP
  INSERT INTO intents VALUES(uid(i),uid(3),uid(1),uid(2),1,'accepted');
  v:=step(i,1,'request',0);PERFORM checkit(v->>'state'='waiting' AND NOT v?'selected','requested private '||i);
  PERFORM step(i,2,'agree',1);PERFORM step(i,2,'choose',2,6);PERFORM step(i,2,'confirm',3);
  PERFORM checkit(NOT step(i,1,'read',0)?'selected','one-sided '||i);
 END LOOP;
 BEGIN
  PERFORM step(20,1,'request',0);
  RAISE EXCEPTION 'duplicate admitted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'NOT_ALLOWED' AND SQLERRM<>'UNAVAILABLE' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM transition(uid(1),uid(5555),'request',0,uid(20),uid(5),NULL);
  RAISE EXCEPTION 'duplicate intent';
 EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS duplicate request denied'; END;
 PERFORM checkit(step(20,1,'approve',3)->>'stale'='true','stale writer');
 PERFORM checkit(step(21,1,'withdraw',4)->>'state'='withdrawn','cancel');
 PERFORM checkit(step(22,2,'decline',4)->>'state'='declined','decline');
 PERFORM checkit(step(23,2,'withdraw',4)->>'state'='withdrawn','withdraw personal');
 UPDATE timepoint SET t=t+interval '71 hours 59 minutes';
 PERFORM checkit(step(20,1,'approve',4)->>'selected'=uid(6)::text,'71:59 approved');
 PERFORM checkit(step(20,1,'approve',4)->>'stale'='true','duplicate');
 PERFORM step(28,1,'approve',4);
 PERFORM step(24,1,'approve',4);PERFORM step(24,2,'edit',5);
 PERFORM checkit(NOT step(24,1,'read',0)?'selected','old hidden');
 PERFORM step(24,2,'choose',6,7);PERFORM step(24,2,'confirm',7);
 PERFORM checkit(NOT step(24,1,'read',0)?'selected','new unconfirmed');
 UPDATE timepoint SET t=t+interval '1 minute';
 v:=transition(uid(1),uid(5027),'request',0,uid(27),uid(5),NULL);
 PERFORM checkit(v->>'state'='waiting' AND NOT v?'selected','fresh request at unread 72h boundary');
 PERFORM checkit((SELECT state='expired' AND selected IS NULL FROM exchange WHERE id=uid(1027)),'prior pending retired');
 PERFORM checkit((SELECT count(*)=1 FROM events WHERE id=uid(1027) AND action='timeout'),'pending timeout audited once');
 PERFORM checkit(step(25,1,'read',0)->>'state'='expired','72:00');
 PERFORM checkit(step(24,1,'approve',8)->>'selected'=uid(7)::text,'renewed');
 UPDATE timepoint SET t=t+interval '1 hour';
 PERFORM checkit(step(26,1,'read',0)->>'state'='expired','73:00');
 UPDATE timepoint SET t=t+interval '22 hours 58 minutes';
 PERFORM checkit(step(20,1,'read',0)->>'selected'=uid(6)::text,'23:59');
 UPDATE timepoint SET t=t+interval '1 minute';
 v:=transition(uid(1),uid(5028),'request',0,uid(28),uid(5),NULL);
 PERFORM checkit(v->>'state'='waiting' AND NOT v?'selected','fresh request at unread 24h boundary');
 PERFORM checkit((SELECT state='expired' AND selected IS NULL AND visible_until IS NULL FROM exchange WHERE id=uid(1028)),'prior shared retired');
 PERFORM checkit((SELECT count(*)=1 FROM events WHERE id=uid(1028) AND action='timeout'),'sharing timeout audited once');
 PERFORM checkit(step(20,1,'read',0)->>'state'='expired','24:00');
 PERFORM checkit(step(24,1,'read',0)->>'state'='shared','new interval');
END $$;
