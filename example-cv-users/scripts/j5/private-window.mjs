import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {issuer,literal,project} from '../j1-a/sql.mjs';
import {j5WorkspaceSignature} from './native-rpc.mjs';
import {j5CatalogFence,j5SourceInputs} from './native-target.mjs';

const id=value=>{
  assert.ok(uuid(value),'J5_WINDOW_UUID');
  return literal(value)+'::uuid';
};
const baseClosed=`EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)`;

// The caller supplies the exact qualification returned by the pinned native
// bootstrap. Storage RPCs, publication, and ordinary text grants stay closed.
export function j5PrivateWindowSql({run,identity},qualification){
  const inputs=j5SourceInputs(run);
  const {owners,worker,generation}=qualification;
  assert.equal(owners.length,2,'J5_WINDOW_OWNERS');
  assert.deepEqual(owners.map(owner=>owner.slot),['alice','bob']);
  for(const actor of owners){
    assert.equal(actor.uid,inputs.accounts[actor.slot].uid);
    assert.equal(actor.siteRequest,inputs.siteKeys[actor.slot]);
    assert.equal(actor.proofId,inputs.sourceProofIds[actor.slot]);
  }
  assert.equal(worker.uid,inputs.accounts.worker.uid);
  assert.match(generation,/^s49-[a-f0-9]{20}$/);
  const [runId,workerUid,workerSid]=[inputs.sourceRunId,worker.uid,worker.sid].map(id);
  const ownerArgs=owners.map(owner=>[owner.siteId,owner.uid,owner.sid,owner.grantId,owner.proofId,owner.siteRequest].map(id));
  const ownerRows=ownerArgs.map(row=>'('+row.join(',')+')').join(',');
  const fence=j5CatalogFence({run,identity});
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3410,1);
    SELECT pg_advisory_xact_lock(3303,5);`;
  return {
    open:`${transaction}
      DO $window$ BEGIN
        IF NOT (${baseClosed}) OR EXISTS(SELECT FROM site_private.s49_native_runs)
          OR EXISTS(SELECT FROM s49_text_bridge.windows) OR EXISTS(SELECT FROM s49_text_bridge.contexts)
          OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
          OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)
          OR has_function_privilege('authenticated',${literal(j5WorkspaceSignature)},'EXECUTE')
          OR NOT EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=(${workerSid},${workerUid})
            AND not_after>clock_timestamp()+interval '2 minutes')
          OR (SELECT count(*) FROM s49_bootstrap.scopes p
            JOIN site_private.s410_history_grants h
              ON (h.site_id,h.owner_uid,h.owner_sid,h.business_grant_id)=(p.site_id,p.owner_uid,p.owner_sid,p.grant_id)
            JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(p.grant_id,p.owner_uid,p.owner_sid)
            JOIN auth.sessions s ON (s.id,s.user_id)=(p.owner_sid,p.owner_uid)
            WHERE (p.site_id,p.owner_uid,p.owner_sid,p.grant_id,p.proof_id,p.site_request) IN (${ownerRows})
              AND p.run_id=${runId} AND p.generation=${literal(generation)} AND p.closed_at IS NOT NULL
              AND pg_xact_status(p.site_xid)='committed' AND pg_xact_status(p.issue_xid)='committed'
              AND pg_xact_status(p.register_xid)='committed' AND h.revoked_at IS NULL AND g.revoked_at IS NULL
              AND least(s.not_after,h.expires_at,g.expires_at,g.absolute_expires_at)>clock_timestamp()+interval '2 minutes')<>2
        THEN RAISE EXCEPTION 'J5_PRIVATE_WINDOW_SCOPE' USING ERRCODE='42501'; END IF;
      END $window$;
      WITH wall(at) AS (SELECT clock_timestamp())
      INSERT INTO site_private.s49_native_runs(id,project_ref,auth_issuer,opens_at,expires_at,generation,worker_uid,worker_sid)
        SELECT ${runId},${literal(project)},${literal(issuer)},at,at+interval '90 seconds',${literal(generation)},${workerUid},${workerSid} FROM wall;
      INSERT INTO site_private.s49_run_owners(run_id,site_id,owner_uid,owner_sid,grant_id,issued_proof_id)
        VALUES ${ownerArgs.map(row=>'('+[runId,...row.slice(0,5)].join(',')+')').join(',')};
      INSERT INTO s49_text_bridge.windows VALUES (${runId});
      UPDATE site_private.s410_history_runtime SET read_enabled=true,joint_qualification=true WHERE singleton;
      UPDATE site_private.j5_restore_runtime SET enabled=true WHERE singleton;
      GRANT EXECUTE ON FUNCTION ${j5WorkspaceSignature} TO authenticated;
      COMMIT;`,
    close:`${transaction}
      DO $window$ BEGIN
        IF NOT (${baseClosed}) OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE id<>${runId} AND closed_at IS NULL)
          OR EXISTS(SELECT FROM s49_text_bridge.windows WHERE run_id<>${runId})
          OR EXISTS(SELECT FROM s49_text_bridge.contexts)
        THEN RAISE EXCEPTION 'J5_PRIVATE_WINDOW_CLOSE_SCOPE' USING ERRCODE='42501'; END IF;
      END $window$;
      REVOKE EXECUTE ON FUNCTION ${j5WorkspaceSignature} FROM authenticated;
      UPDATE site_private.j5_restore_runtime SET enabled=false WHERE singleton;
      UPDATE site_private.s410_history_runtime SET read_enabled=false,joint_qualification=false WHERE singleton;
      DELETE FROM s49_text_bridge.windows WHERE run_id=${runId};
      UPDATE site_private.s49_native_runs SET closed_at=clock_timestamp() WHERE id=${runId} AND closed_at IS NULL;
      COMMIT;`,
    observeClosed:`BEGIN READ ONLY;
      ${fence}
      SELECT (${baseClosed})
        AND NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
        AND NOT EXISTS(SELECT FROM s49_text_bridge.windows)
        AND NOT EXISTS(SELECT FROM s49_text_bridge.contexts)
        AND NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE read_enabled OR joint_qualification)
        AND NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE enabled)
        AND NOT has_function_privilege('authenticated',${literal(j5WorkspaceSignature)},'EXECUTE');
      ROLLBACK;`,
  };
}
