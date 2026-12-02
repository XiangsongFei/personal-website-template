import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {isTextSection} from '../../lib/editor/resume-text.ts';
import {literal} from '../j1-a/sql.mjs';
import {j3TargetFence} from './text-window.mjs';

function id(value){
  assert.ok(uuid(value),'J3_RECEIPT_UUID');
  return literal(value)+'::uuid';
}

// The observer can read after a lost reply without mutating the target. The
// operator connection must be different from the app or PostgREST connection.
export function observeJ3Receipts(target,attempts){
  assert.ok(Array.isArray(attempts)&&attempts.length>=1&&attempts.length<=25,'J3_RECEIPT_SCOPE');
  assert.equal(new Set(attempts.map(entry=>entry.requestId)).size,attempts.length,'J3_RECEIPT_KEYS');
  const rows=attempts.map(({siteId,section,expectedRevision,requestId,digest,uid,sid})=>{
    assert.ok(section==='introduction'||isTextSection(section),'J3_RECEIPT_SECTION');
    assert.ok(Number.isSafeInteger(expectedRevision)&&expectedRevision>=0&&expectedRevision<Number.MAX_SAFE_INTEGER,
      'J3_RECEIPT_BASIS');
    assert.match(digest,/^[a-f0-9]{64}$/,'J3_RECEIPT_DIGEST');
    return '('+[id(siteId),id(uid),id(sid),id(requestId),literal(section),
      expectedRevision+'::bigint',literal(digest)].join(',')+')';
  });
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${j3TargetFence(target)}
WITH attempted(site_id,uid,sid,request_id,section,basis,command_digest) AS (VALUES ${rows.join(',')}),
observed AS (
  SELECT a.request_id,CASE WHEN a.section='introduction' THEN EXISTS(
    SELECT FROM site_private.operation_requests o
    JOIN site_data.draft_revisions r ON (r.site_id,r.operation_id)=(o.site_id,o.id)
    JOIN site_private.text_publication_audit au ON (au.site_id,au.operation_id)=(o.site_id,o.id)
    WHERE (o.site_id,o.request_id,o.actor_auth_user_id,o.actor_session_id,o.payload_digest)=
      (a.site_id,a.request_id,a.uid,a.sid,a.command_digest)
      AND o.operation='save_text_draft' AND o.state='succeeded'
      AND r.section_key='introduction' AND r.site_revision=a.basis+1 AND r.actor_auth_user_id=a.uid
      AND au.actor_auth_user_id=a.uid AND au.actor_session_id=a.sid AND au.draft_revision=r.site_revision
      AND au.action='save_text_draft')
  ELSE EXISTS(
    SELECT FROM site_private.resume_text_receipts o
    JOIN site_private.resume_text_revisions r ON (r.site_id,r.section,r.request_id,r.revision)=(o.site_id,o.section,o.request_id,o.revision)
    WHERE (o.site_id,o.section,o.request_id,o.actor_uid,o.actor_sid,o.basis_revision,o.digest)=
      (a.site_id,a.section,a.request_id,a.uid,a.sid,a.basis,a.command_digest)
      AND r.revision=a.basis+1 AND r.actor_uid=a.uid AND r.occurred_at IS NOT NULL)
  END AS committed FROM attempted a
)
SELECT json_build_object('committed',(SELECT coalesce(json_agg(request_id ORDER BY request_id) FILTER(WHERE committed),'[]') FROM observed),
  'outbox',(SELECT count(*) FROM site_private.publication_outbox),
  'published',(SELECT count(*) FROM site_data.site_publications
    WHERE state<>'unpublished' OR snapshot_id IS NOT NULL OR publication_revision<>0));
ROLLBACK;`;
}

export function verifyJ3Receipts(attempts,observation){
  assert.equal(observation.outbox,0,'J3_RECEIPT_OUTBOX');
  assert.equal(observation.published,0,'J3_RECEIPT_PUBLICATION');
  return Array.isArray(observation.committed)&&observation.committed.length===attempts.length
    &&new Set(observation.committed).size===attempts.length&&attempts.every(entry=>observation.committed.includes(entry.requestId));
}
