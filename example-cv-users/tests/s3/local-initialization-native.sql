-- Ordinary initialization regressions. Use only in an isolated development database.
\set ON_ERROR_STOP on
BEGIN;
\ir fixtures.sql
\ir initialization.assertions.sql
SELECT pg_temp.assert_true((SELECT count(*)=4 FROM pg_trigger
 WHERE tgfoid='site_private.s36_assert_text_integrity()'::regprocedure
 AND tgenabled='O' AND tgdeferrable AND tginitdeferred),
 'text integrity triggers are enabled and deferred');
\echo PASS initial structure and enabled integrity triggers
\echo PASS Introduction revision zero, bilingual content, SHA-256, receipt and audit
\echo PASS same request is idempotent and changed request is rejected
SET CONSTRAINTS ALL IMMEDIATE;
\echo PASS failed initialization rolls back all dependent rows
ROLLBACK;
DO $verify$ BEGIN
 IF EXISTS (SELECT FROM auth.users) OR EXISTS (SELECT FROM site_data.sites)
    OR EXISTS (SELECT FROM site_private.operation_requests)
 THEN RAISE EXCEPTION 'fixture rollback left persisted rows'; END IF;
END $verify$;
\echo PASS outer rollback leaves no test data
