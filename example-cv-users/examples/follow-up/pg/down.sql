BEGIN;
DROP FUNCTION IF EXISTS cv_contact_candidate.transition(uuid,uuid,text,integer,uuid,uuid,uuid);
-- Keep private records and event history for re-upgrade.
COMMIT;
