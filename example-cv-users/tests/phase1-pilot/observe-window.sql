-- $1 is an approved synthetic UID. Session labels are hashes of database UUIDs.
-- Record each window separately. This does not assert a JWT or prove R3 approval.
SELECT clock_timestamp() AS observed_at,
  encode(sha256(convert_to(u.id::text,'UTF8')),'hex') AS owner,
  u.email_confirmed_at IS NOT NULL AS confirmed,
  (SELECT count(*)::int FROM site_data.sites WHERE owner_auth_user_id=u.id) AS workspaces,
  EXISTS(SELECT FROM goal_c_r3_private.pilot p WHERE p.uid=u.id AND p.approved_until>statement_timestamp()) AS listed,
  encode(sha256(convert_to(s.id::text,'UTF8')),'hex') AS session_label,
  s.created_at AS session_started,g.issued_at,g.last_renewed_at,g.expires_at,g.absolute_expires_at,
  CASE WHEN g.id IS NOT NULL THEN g.revoked_at IS NOT NULL END AS revoked,
  statement_timestamp()>=g.expires_at AS past_business_deadline,
  (SELECT p.activity_enabled FROM goal_c_r3_private.pilot p WHERE p.uid=u.id) AS activity_enabled,
  (SELECT count(*)::int FROM site_private.grant_proofs pr
    WHERE pr.auth_user_id=u.id AND pr.auth_session_id=s.id AND pr.action='issue'
      AND pr.consumed_at IS NOT NULL) AS proofs_consumed
FROM auth.users u LEFT JOIN auth.sessions s ON s.user_id=u.id
LEFT JOIN site_private.business_session_grants g ON g.auth_user_id=u.id AND g.auth_session_id=s.id
WHERE u.id=$1::uuid;
