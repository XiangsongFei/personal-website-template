-- Run with psql in an already authorised read-only operator session.
-- Bind exact actor, Session, site and operation UUIDs. Empty results remain UNKNOWN.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='15s';
WITH target AS (
 SELECT project_ref FROM site_private.business_runtime WHERE singleton AND project_ref='__GOAL_C_PROJECT_REF__'
)
SELECT 'intro_receipt' AS source, o.state::text AS state, o.payload_digest
 FROM target,site_private.operation_requests o
 WHERE o.site_id=:'site_id'::uuid AND o.actor_auth_user_id=:'actor_id'::uuid
   AND o.actor_session_id=:'session_id'::uuid AND o.request_id=:'operation_id'::uuid AND o.operation='save_text_draft'
UNION ALL
SELECT 'resume_receipt','saved',r.digest
 FROM target,site_private.resume_text_receipts r
 WHERE r.site_id=:'site_id'::uuid AND r.actor_uid=:'actor_id'::uuid
   AND r.actor_sid=:'session_id'::uuid AND r.request_id=:'operation_id'::uuid
UNION ALL
SELECT 'qualification_receipt',
 CASE WHEN EXISTS(SELECT FROM site_private.grant_proofs p
     WHERE p.proof_id=i.proof_id AND p.auth_user_id=i.uid AND p.auth_session_id=i.sid
       AND p.project_ref=target.project_ref AND p.action='issue' AND p.consumed_at IS NOT NULL) THEN 'applied'
      WHEN a.registered_at IS NOT NULL THEN 'registered' ELSE 'authorized' END,
 a.proof->>'payload_digest'
 FROM target,goal_c_r3_private.intents i JOIN goal_c_r3_private.authorizations a USING(proof_id)
 WHERE (i.proof_id,i.uid,i.sid)=(:'operation_id'::uuid,:'actor_id'::uuid,:'session_id'::uuid);
ROLLBACK;
