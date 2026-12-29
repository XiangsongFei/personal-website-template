SET search_path=fixture,cv_contact_candidate,cv_recruit,pg_catalog;
SELECT checkit(step(24,1,'read',0)->>'selected'=uid(7)::text,'restart reconnect');
DO $$
DECLARE i int;
BEGIN
 BEGIN PERFORM step(24,NULL,'read',0);RAISE EXCEPTION 'unexpected login';EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'UNAVAILABLE' THEN RAISE;END IF;END;
 PERFORM checkit(step(24,2,'stop',9)->>'state'='stopped','logout reentry and stop');
 FOR i IN 40..45 LOOP
  INSERT INTO intents VALUES(uid(i),uid(3),uid(1),uid(2),1,'accepted');
  PERFORM step(i,1,'request',0);PERFORM step(i,2,'agree',1);PERFORM step(i,2,'choose',2,6);PERFORM step(i,2,'confirm',3);PERFORM step(i,1,'approve',4);
 END LOOP;
 PERFORM checkit(transition(uid(1),uid(1045),'read',0,uid(45),uid(88))->>'state'='closed','same intent now bound to different job');
 UPDATE intents SET state='cancelled' WHERE id=uid(40);
 UPDATE intents SET org=uid(99) WHERE id=uid(41);
 PERFORM checkit(step(40,1,'read',0)->>'state'='closed','ended');
 PERFORM checkit(step(41,1,'read',0)->>'state'='closed','company');
 UPDATE members SET access='viewer';
 PERFORM checkit(step(42,1,'read',0)->>'state'='closed','member');
 UPDATE members SET access='hr';
 UPDATE jobs SET rev=2;
 PERFORM checkit(step(43,1,'read',0)->>'state'='closed','job revision');
 UPDATE jobs SET org=uid(99);
 PERFORM checkit(step(44,1,'read',0)->>'state'='closed','job detached');
 PERFORM checkit(NOT EXISTS(SELECT FROM events WHERE row_to_json(events)::text LIKE '%@%'),'no email in history');
END $$;
