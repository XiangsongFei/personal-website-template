import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {issuer,literal,project} from '../j1-a/sql.mjs';
import {j6aCatalogFence,j6aSourceInputs} from './native-target.mjs';

export const j6AnonymousLogin='ecv_j6_anonymous_login';
const ownerRpc='site_api.j6_owner_release(uuid,text,jsonb)';
const readRpc='site_api.j6_current_public_release(text)';
const siteRpc='site_api.j6_release_site(uuid)';
const versionsRpc='site_api.j6_release_versions(uuid,uuid)';
const roleNames="'anon','authenticated','service_role','authenticator'";
const siteApiPrivileges=`SELECT FROM pg_proc p CROSS JOIN pg_roles r
  WHERE p.pronamespace='site_api'::regnamespace AND r.rolname IN (${roleNames})
    AND has_function_privilege(r.oid,p.oid,'EXECUTE')`;
const unrelatedClosed=`
  EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
  AND NOT EXISTS(SELECT FROM site_private.s410_history_grants WHERE revoked_at IS NULL)
  AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
  AND NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
  AND NOT EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
  AND EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
  AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT outbox_enabled)
  AND NOT EXISTS(SELECT FROM s49_text_bridge.windows)
  AND NOT EXISTS(SELECT FROM site_private.j6_release_contexts)`;
const releaseClosed=`
  EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  AND EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled AND closes_at IS NULL)
  AND EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
  AND NOT EXISTS(SELECT FROM site_private.s411_publication_grants WHERE revoked_at IS NULL)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT public_read_enabled AND NOT outbox_enabled)`;
function id(value){
  assert.ok(uuid(value),'J6_A_RELEASE_SCOPE_ID');
  return literal(value)+'::uuid';
}

export function j6ReleaseWindowSql({run,identity},qualification){
  const inputs=j6aSourceInputs(run);
  const {owners,generation}=qualification;
  assert.deepEqual(owners.map(row=>row.slot),['alice','bob']);
  assert.match(generation,/^s49-[a-f0-9]{20}$/);
  const addresses=owners.map(({slot,uid,sid,siteId,grantId,proofId,siteRequest,slug})=>{
    assert.equal(uid,inputs.accounts[slot].uid);
    assert.equal(proofId,inputs.sourceProofIds[slot]);
    assert.equal(siteRequest,inputs.siteKeys[slot]);
    assert.equal(slug,'s49-acceptance-'+slot);
    for(const value of [sid,siteId,grantId])assert.ok(uuid(value),'J6_A_RELEASE_SCOPE_ID');
    return {siteId,uid,sid,grantId,proofId,siteRequest,hostname:slug+'.sites.example.test'};
  });
  for(const key of ['siteId','uid','sid','grantId'])assert.notEqual(addresses[0][key],addresses[1][key]);
  const ownersValues=addresses.map(({siteId,uid,sid,grantId,proofId,siteRequest,hostname})=>
    '('+[...[siteId,uid,sid,grantId,proofId,siteRequest].map(id),literal(hostname)].join(',')+')').join(',');
  const domains=addresses.map(({siteId,hostname})=>'('+id(siteId)+','+literal(hostname)+')').join(',');
  const domainsClosed=`(SELECT count(*) FROM site_data.site_domains WHERE (site_id,hostname_normalized) IN (${domains})
      AND is_primary AND kind='test' AND state='reserved' AND verified_at IS NULL)=2
    AND NOT EXISTS(SELECT FROM site_data.site_domains WHERE state<>'reserved' OR verified_at IS NOT NULL)`;
  const fence=j6aCatalogFence({run,identity});
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);`;
  return {
    addresses:addresses.map(({siteId,uid,hostname})=>({siteId,uid,hostname})),
    open:`${transaction}
      DO $window$
      DECLARE expiry timestamptz:=clock_timestamp()+interval '180 seconds';
        affected integer;
      BEGIN
        IF NOT (${releaseClosed}) OR NOT (${unrelatedClosed}) OR EXISTS(${siteApiPrivileges})
          OR has_schema_privilege('anon','site_api','USAGE') OR to_regrole('${j6AnonymousLogin}') IS NOT NULL
          OR NOT (${domainsClosed})
          OR NOT EXISTS(SELECT FROM site_private.proof_generations WHERE key_id=${literal(generation)}
            AND revoked_at IS NULL AND verify_until>expiry+interval '15 seconds')
        THEN RAISE EXCEPTION 'J6_A_RELEASE_WINDOW_CLOSED_STATE' USING ERRCODE='42501'; END IF;
        INSERT INTO site_private.s411_publication_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
          SELECT e.site,e.uid,e.sid,e.grant_id,clock_timestamp(),expiry
          FROM (VALUES ${ownersValues}) e(site,uid,sid,grant_id,proof_id,request_id,hostname)
          JOIN s49_bootstrap.scopes p ON (p.site_id,p.owner_uid,p.owner_sid,p.grant_id,p.proof_id,p.site_request)=
            (e.site,e.uid,e.sid,e.grant_id,e.proof_id,e.request_id)
          JOIN auth.sessions s ON (s.id,s.user_id)=(e.sid,e.uid)
          JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(e.grant_id,e.uid,e.sid)
          JOIN site_data.site_domains d ON (d.site_id,d.hostname_normalized)=(e.site,e.hostname)
          WHERE p.run_id=${id(inputs.sourceRunId)} AND p.generation=${literal(generation)} AND p.closed_at IS NOT NULL
            AND pg_xact_status(p.site_xid)='committed' AND pg_xact_status(p.register_xid)='committed' AND pg_xact_status(p.issue_xid)='committed'
            AND g.purpose='business' AND g.revoked_at IS NULL AND least(g.expires_at,g.absolute_expires_at,s.not_after)>expiry+interval '15 seconds'
            AND d.kind='test' AND d.is_primary AND d.state='reserved' AND d.verified_at IS NULL;
        GET DIAGNOSTICS affected=ROW_COUNT;
        IF affected<>2 THEN RAISE EXCEPTION 'J6_A_RELEASE_WINDOW_OWNERS' USING ERRCODE='42501'; END IF;
        UPDATE site_data.site_domains SET state='active',verified_at=clock_timestamp()
          WHERE (site_id,hostname_normalized) IN (${domains});
        UPDATE site_private.s411_publication_runtime SET enabled=true WHERE singleton;
        UPDATE site_private.text_publication_runtime SET public_read_enabled=true WHERE singleton;
        UPDATE site_private.j6_runtime SET owner_enabled=true,read_enabled=true,closes_at=expiry WHERE singleton;
      END $window$;
      CREATE ROLE ${j6AnonymousLogin} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT anon TO ${j6AnonymousLogin} WITH ADMIN FALSE,INHERIT FALSE,SET TRUE;
      GRANT USAGE ON SCHEMA site_api TO anon;
      GRANT EXECUTE ON FUNCTION ${readRpc} TO anon;
      GRANT EXECUTE ON FUNCTION ${ownerRpc},${siteRpc},${versionsRpc} TO authenticated;
      COMMIT;`,
    close:`${transaction}
      UPDATE site_private.j6_runtime SET owner_enabled=false,read_enabled=false,closes_at=NULL WHERE singleton;
      UPDATE site_private.s411_publication_runtime SET enabled=false WHERE singleton;
      UPDATE site_private.s411_publication_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL
        AND site_id IN (${addresses.map(({siteId})=>id(siteId)).join(',')});
      UPDATE site_private.text_publication_runtime SET public_read_enabled=false WHERE singleton;
      UPDATE site_data.site_domains SET state='reserved',verified_at=NULL WHERE (site_id,hostname_normalized) IN (${domains});
      REVOKE EXECUTE ON FUNCTION ${ownerRpc},${siteRpc},${versionsRpc} FROM authenticated;
      REVOKE EXECUTE ON FUNCTION ${readRpc} FROM anon;
      REVOKE USAGE ON SCHEMA site_api FROM anon;
      DROP ROLE IF EXISTS ${j6AnonymousLogin};
      COMMIT;`,
    observeClosed:`BEGIN READ ONLY;
      ${fence}
      SELECT (${releaseClosed}) AND (${unrelatedClosed}) AND NOT EXISTS(${siteApiPrivileges})
        AND NOT has_schema_privilege('anon','site_api','USAGE') AND to_regrole('${j6AnonymousLogin}') IS NULL
        AND (${domainsClosed})
        AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename='${j6AnonymousLogin}');
      ROLLBACK;`,
  };
}
