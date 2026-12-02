import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {issuer,literal,project} from '../j1-a/sql.mjs';
import {j5WorkspaceSignature} from './native-rpc.mjs';
import {j5CatalogFence,j5SourceInputs} from './native-target.mjs';
import {j6CatalogFence,j6aSourceInputs} from '../j6/native-target.mjs';

const id=value=>{
  assert.ok(uuid(value),'J5_WINDOW_UUID');
  return literal(value)+'::uuid';
};
const baseClosed=`EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)`;
const storageRoles="'supabase_storage_admin','ecv_s49_verifier_login','ecv_s49_witness_login'";

// The caller supplies the exact qualification returned by the pinned native
// bootstrap. Storage RPCs, publication, and ordinary text grants stay closed.
export function j5PrivateWindowSql({run,identity},qualification,{afterFiles=false,durationSeconds=90,releasePreparation=false}={}){
  assert.equal(typeof afterFiles,'boolean','J5_WINDOW_FILE_STAGE');
  assert.ok(Number.isInteger(durationSeconds)&&durationSeconds>=30&&durationSeconds<=1200,'J5_WINDOW_DURATION');
  const deadline="clock_timestamp()+interval '"+(durationSeconds+30)+" seconds'";
  assert.equal(typeof releasePreparation,'boolean','J5_WINDOW_PREPARATION_PROFILE');
  const mediaPreparation=releasePreparation&&run.startsWith('j6-b-');
  const sharePreparation=releasePreparation&&run.startsWith('j6-c-');
  assert.ok(!releasePreparation||(mediaPreparation||sharePreparation)===afterFiles,'J6_RELEASE_FILE_PREPARATION');
  const inputs=releasePreparation?j6aSourceInputs(run):j5SourceInputs(run);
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
  const [sourceId,runId,workerUid,workerSid]=[inputs.sourceRunId,inputs.workspaceRunId,worker.uid,worker.sid].map(id);
  const ownerArgs=owners.map(owner=>[owner.siteId,owner.uid,owner.sid,owner.grantId,owner.proofId,owner.siteRequest].map(id));
  const ownerRows=ownerArgs.map(row=>'('+row.join(',')+')').join(',');
  const sourceOwners=ownerArgs.map(row=>'('+row.slice(0,5).join(',')+')').join(',');
  const pinFiles=`INSERT INTO site_private.j5_file_handoffs
    SELECT ${runId},${sourceId},f.site_id,f.asset_id,f.object_version,r.native_version
      FROM site_private.s49_native_permits p
      JOIN site_private.s49_run_owners o
        ON (o.run_id,o.site_id,o.owner_uid,o.owner_sid,o.grant_id,o.issued_proof_id)
          =(p.run_id,p.site_id,p.owner_uid,p.owner_sid,p.grant_id,p.issued_proof_id)
      JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(p.site_id,p.asset_id)
      JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.upload_request_id)=
        (f.site_id,f.asset_id,f.object_version,p.prepare_key)
      JOIN site_private.s49_file_receipts receipt ON (receipt.site_id,receipt.request_id,receipt.asset_id)=(p.site_id,p.prepare_key,p.asset_id)
      JOIN site_private.s49_native_creations n ON (n.permit_id,n.native_version)=(p.id,r.native_version)
      JOIN storage.objects obj ON obj.bucket_id='users-site-assets-private' AND obj.version=r.native_version::text
        AND obj.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||
          (CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END)
      WHERE p.run_id=${sourceId} AND (o.site_id,o.owner_uid,o.owner_sid,o.grant_id,o.issued_proof_id) IN (${sourceOwners})
        AND p.revoked_at IS NOT NULL AND receipt.state='ready' AND pg_xact_status(n.registry_xid)='committed'
        AND obj.archived_at IS NULL AND NOT obj.is_delete_marker
        AND obj.xmin::text=(n.registry_xid::text::numeric%4294967296)::text;
    DO $files$ BEGIN
      IF NOT EXISTS(SELECT FROM site_private.j5_file_handoffs WHERE workspace_run_id=${runId})
        OR EXISTS(SELECT FROM site_private.s49_native_permits p JOIN site_private.s49_file_receipts r
          ON (r.site_id,r.request_id,r.asset_id)=(p.site_id,p.prepare_key,p.asset_id)
          WHERE p.run_id=${sourceId} AND r.state='ready' AND NOT EXISTS(
            SELECT FROM site_private.j5_file_handoffs h
            WHERE (h.workspace_run_id,h.site_id,h.asset_id)=(${runId},p.site_id,p.asset_id)))
      THEN RAISE EXCEPTION 'J5_FILE_HANDOFF_INCOMPLETE' USING ERRCODE='42501'; END IF;
    END $files$;`;
  const filesClosed=`NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id<>${sourceId} OR closed_at IS NULL)
    AND EXISTS(SELECT FROM site_private.s49_native_runs r
      WHERE (r.id,r.project_ref,r.auth_issuer,r.generation,r.worker_uid,r.worker_sid)=
      (${sourceId},${literal(project)},${literal(issuer)},${literal(generation)},${workerUid},${workerSid})
      AND r.closed_at>=r.opens_at)
    AND (SELECT count(*) FROM site_private.s49_run_owners
      WHERE run_id=${sourceId} AND (site_id,owner_uid,owner_sid,grant_id,issued_proof_id) IN (${sourceOwners}))=2
    AND NOT EXISTS(SELECT FROM site_private.s49_native_permits p
      LEFT JOIN site_private.s49_file_receipts f ON (p.site_id,p.prepare_key)=(f.site_id,f.request_id)
      WHERE p.revoked_at IS NULL OR f.request_id IS NULL)
    AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN (${storageRoles}) AND rolcanlogin)
    AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename IN (${storageRoles}))
    AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace='site_api'::regnamespace
      AND left(proname,9)='s49_file_' AND has_function_privilege('authenticated',oid,'EXECUTE'))
    AND NOT has_function_privilege('authenticated','site_api.s49_prepare_upload(uuid,text,text,integer,text,text)','EXECUTE')
    AND NOT has_function_privilege('authenticated','site_api.s49_claim_upload(uuid,uuid,uuid)','EXECUTE')
    AND NOT has_function_privilege('authenticated','s49_storage_gate.allow_object(text,text,text,boolean)','EXECUTE')
    AND NOT has_function_privilege('ecv_s49_verifier_login','site_private.s49_authorize_verify(uuid,uuid,uuid,uuid,xid8,uuid)','EXECUTE')
    AND NOT has_function_privilege('ecv_s49_verifier_login','site_private.s49_seal_verified_file(uuid,uuid,uuid,uuid,integer,text,text)','EXECUTE')
    AND NOT pg_has_role('supabase_storage_admin','ecv_s49_storage_service','SET')
    AND NOT has_schema_privilege('ecv_s49_storage_service','storage','USAGE')`;
  const fence=(releasePreparation?j6CatalogFence:j5CatalogFence)({run,identity});
  const closedReleasePrerequisite=releasePreparation?`
    OR EXISTS(SELECT FROM site_private.j6_runtime WHERE owner_enabled OR read_enabled)
    OR EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE enabled)
    ${mediaPreparation?`OR NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton AND NOT enabled
      AND reader_uid IS NULL AND reader_sid IS NULL)
    OR EXISTS(SELECT FROM site_private.j6_media_read_leases WHERE expires_at>clock_timestamp())`:''}
    ${sharePreparation?`OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
    OR EXISTS(SELECT FROM site_private.pdf_share_read_leases)`:''}`:'';
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3410,1);
    SELECT pg_advisory_xact_lock(3303,5);`;
  return {
    open:`${transaction}
      DO $window$ BEGIN
        IF NOT (${baseClosed}) OR NOT (${afterFiles?filesClosed:'NOT EXISTS(SELECT FROM site_private.s49_native_runs)'})
          ${closedReleasePrerequisite}
          OR EXISTS(SELECT FROM s49_text_bridge.windows) OR EXISTS(SELECT FROM s49_text_bridge.contexts)
          OR EXISTS(SELECT FROM site_private.j5_workspace_contexts)
          OR EXISTS(SELECT FROM site_private.j5_file_handoffs)
          OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
          OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)
          OR has_function_privilege('authenticated',${literal(j5WorkspaceSignature)},'EXECUTE')
          OR NOT EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=(${workerSid},${workerUid})
            AND not_after>${deadline})
          OR NOT EXISTS(SELECT FROM site_private.proof_generations
            WHERE key_id=${literal(generation)} AND revoked_at IS NULL AND verify_until>${deadline})
          OR (SELECT count(*) FROM s49_bootstrap.scopes p
            JOIN site_private.s410_history_grants h
              ON (h.site_id,h.owner_uid,h.owner_sid,h.business_grant_id)=(p.site_id,p.owner_uid,p.owner_sid,p.grant_id)
            JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(p.grant_id,p.owner_uid,p.owner_sid)
            JOIN auth.sessions s ON (s.id,s.user_id)=(p.owner_sid,p.owner_uid)
            WHERE (p.site_id,p.owner_uid,p.owner_sid,p.grant_id,p.proof_id,p.site_request) IN (${ownerRows})
              AND p.run_id=${sourceId} AND p.generation=${literal(generation)} AND p.closed_at IS NOT NULL
              AND pg_xact_status(p.site_xid)='committed' AND pg_xact_status(p.issue_xid)='committed'
              AND pg_xact_status(p.register_xid)='committed' AND h.revoked_at IS NULL AND g.revoked_at IS NULL
              AND least(s.not_after,h.expires_at,g.expires_at,g.absolute_expires_at)>${deadline})<>2
        THEN RAISE EXCEPTION 'J5_PRIVATE_WINDOW_SCOPE' USING ERRCODE='42501'; END IF;
      END $window$;
      WITH wall(at) AS (SELECT clock_timestamp())
      INSERT INTO site_private.s49_native_runs(id,project_ref,auth_issuer,opens_at,expires_at,generation,worker_uid,worker_sid)
        SELECT ${runId},${literal(project)},${literal(issuer)},at,at+interval '${durationSeconds} seconds',${literal(generation)},${workerUid},${workerSid} FROM wall;
      INSERT INTO site_private.s49_run_owners(run_id,site_id,owner_uid,owner_sid,grant_id,issued_proof_id)
        VALUES ${ownerArgs.map(row=>'('+[runId,...row.slice(0,5)].join(',')+')').join(',')};
      ${afterFiles?pinFiles:''}
      INSERT INTO s49_text_bridge.windows VALUES (${runId});
      UPDATE site_private.s410_history_runtime SET read_enabled=true,joint_qualification=true WHERE singleton;
      UPDATE site_private.j5_restore_runtime SET enabled=true WHERE singleton;
      GRANT EXECUTE ON FUNCTION ${j5WorkspaceSignature} TO authenticated;
      COMMIT;`,
    close:`${transaction}
      DO $window$ BEGIN
        IF NOT (${baseClosed}) OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE id<>${runId} AND closed_at IS NULL)
          ${closedReleasePrerequisite}
          OR EXISTS(SELECT FROM s49_text_bridge.windows WHERE run_id<>${runId})
          OR EXISTS(SELECT FROM s49_text_bridge.contexts)
          OR EXISTS(SELECT FROM site_private.j5_workspace_contexts)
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
        AND NOT EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
        AND NOT EXISTS(SELECT FROM s49_text_bridge.windows)
        AND NOT EXISTS(SELECT FROM s49_text_bridge.contexts)
        AND NOT EXISTS(SELECT FROM site_private.j5_workspace_contexts)
        AND NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE read_enabled OR joint_qualification)
        AND NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE enabled)
        AND NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE enabled)
        AND NOT EXISTS(SELECT FROM site_private.s411_publication_grants WHERE revoked_at IS NULL)
        AND NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE owner_enabled OR reader_enabled)
        AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
        AND NOT EXISTS(SELECT FROM site_private.pdf_shares WHERE revoked_at IS NULL AND expires_at>clock_timestamp())
        AND NOT has_function_privilege('authenticated',${literal(j5WorkspaceSignature)},'EXECUTE');
      ROLLBACK;`,
  };
}
