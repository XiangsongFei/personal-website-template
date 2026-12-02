import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {shareReaderRole} from '../s49/local-database.node.mjs';
import {j6CatalogFence,j6aSourceInputs} from './native-target.mjs';

const ownerRpc='site_api.j6_share_owner(uuid,text,text,text)';
const originalRpc='site_api.s411_share_owner(text,text,text)';
const readerRpc='site_private.pdf_share_resolve(text,uuid)';
const witnessRole='ecv_s49_witness_login';

export function j6ShareWindowSql({run,identity},{owner,reader}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/,'J6_C_SHARE_WINDOW_RUN');
  const input=j6aSourceInputs(run),account=input.accounts['pdf-reader'];
  assert.ok(owner.slot==='alice'&&owner.uid===input.accounts.alice.uid&&reader.uid===account.uid&&
    [owner.siteId,owner.grantId,owner.uid,owner.sid,reader.uid,reader.sid].every(uuid)&&owner.sid!==reader.sid,
    'J6_C_SHARE_WINDOW_PRINCIPALS');
  const [site,grant,uid,sid,readerUid,readerSid]=[owner.siteId,owner.grantId,owner.uid,owner.sid,reader.uid,reader.sid].map(literal);
  const fence=j6CatalogFence({run,identity});
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);`;
  const closed=`EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled
      AND reader_uid IS NULL AND reader_sid IS NULL)
    AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
    AND NOT EXISTS(SELECT FROM site_private.pdf_shares WHERE revoked_at IS NULL AND expires_at>clock_timestamp())
    AND NOT EXISTS(SELECT FROM site_private.pdf_share_read_leases)
    AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('${shareReaderRole}','${witnessRole}') AND rolcanlogin)
    AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename IN ('${shareReaderRole}','${witnessRole}'))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
      WHERE has_function_privilege(r,'${ownerRpc}','EXECUTE') OR has_function_privilege(r,'${originalRpc}','EXECUTE'))
    AND NOT has_function_privilege('${shareReaderRole}','${readerRpc}','EXECUTE')`;
  return {
    open:`${transaction}
      DO $scope$ DECLARE deadline timestamptz; BEGIN
        IF NOT (${closed})
          OR NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id=${literal(input.sourceRunId)} AND closed_at IS NOT NULL)
          OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
          OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
          OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
          OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND public_read_enabled
            AND NOT write_enabled AND NOT outbox_enabled)
          OR EXISTS(SELECT FROM site_data.site_members WHERE auth_user_id=${readerUid})
          OR EXISTS(SELECT FROM site_private.business_session_grants WHERE auth_user_id=${readerUid})
          OR NOT EXISTS(SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
            WHERE (s.id,u.id,u.email)=(${readerSid},${readerUid},${literal(account.email)})
              AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
              AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
              AND (s.not_after IS NULL OR s.not_after>clock_timestamp()))
        THEN RAISE EXCEPTION 'J6_C_SHARE_WINDOW_SCOPE' USING ERRCODE='42501'; END IF;
        SELECT least(j.closes_at,p.expires_at,b.expires_at,b.absolute_expires_at,s.not_after) INTO STRICT deadline
          FROM site_private.j6_runtime j
          JOIN site_private.s411_publication_grants p ON (p.site_id,p.owner_uid,p.owner_sid,p.business_grant_id)=(${site},${uid},${sid},${grant})
          JOIN site_private.business_session_grants b ON (b.id,b.auth_user_id,b.auth_session_id)=(p.business_grant_id,p.owner_uid,p.owner_sid)
          JOIN auth.sessions s ON (s.id,s.user_id)=(p.owner_sid,p.owner_uid)
          WHERE j.singleton AND j.owner_enabled AND j.read_enabled AND p.revoked_at IS NULL AND b.revoked_at IS NULL;
        IF deadline IS NULL OR deadline<=clock_timestamp()+interval '15 seconds'
        THEN RAISE EXCEPTION 'J6_C_SHARE_WINDOW_DEADLINE' USING ERRCODE='42501'; END IF;
        UPDATE auth.sessions SET not_after=least(coalesce(not_after,deadline),deadline) WHERE (id,user_id)=(${readerSid},${readerUid});
        INSERT INTO site_private.pdf_share_grants(site_id,owner_uid,owner_sid,grant_id,granted_at,expires_at)
          VALUES(${site},${uid},${sid},${grant},clock_timestamp(),deadline);
        UPDATE site_private.pdf_share_runtime SET owner_enabled=true,reader_enabled=true,reader_uid=${readerUid},reader_sid=${readerSid}
          WHERE singleton;
      END $scope$;
      ALTER ROLE ${shareReaderRole} LOGIN PASSWORD NULL;
      ALTER ROLE ${witnessRole} LOGIN PASSWORD NULL;
      GRANT USAGE ON SCHEMA site_private TO ${shareReaderRole};
      GRANT EXECUTE ON FUNCTION ${readerRpc} TO ${shareReaderRole};
      GRANT EXECUTE ON FUNCTION ${ownerRpc} TO authenticated;
      COMMIT;`,
    close:`${transaction}
      UPDATE site_private.pdf_share_runtime SET owner_enabled=false,reader_enabled=false,reader_uid=NULL,reader_sid=NULL WHERE singleton;
      UPDATE site_private.pdf_shares SET revoked_at=clock_timestamp() WHERE site_id=${site} AND revoked_at IS NULL;
      UPDATE site_private.pdf_share_grants SET revoked_at=clock_timestamp()
        WHERE (site_id,owner_uid,owner_sid,grant_id)=(${site},${uid},${sid},${grant}) AND revoked_at IS NULL;
      DELETE FROM site_private.pdf_share_read_leases WHERE (reader_uid,reader_sid)=(${readerUid},${readerSid});
      REVOKE EXECUTE ON FUNCTION ${ownerRpc} FROM authenticated;
      REVOKE EXECUTE ON FUNCTION ${readerRpc} FROM ${shareReaderRole};
      REVOKE USAGE ON SCHEMA site_private FROM ${shareReaderRole};
      ALTER ROLE ${shareReaderRole} NOLOGIN PASSWORD NULL;
      ALTER ROLE ${witnessRole} NOLOGIN PASSWORD NULL;
      COMMIT;`,
    observeClosed:`BEGIN READ ONLY;
      ${fence}
      SELECT (${closed});
      ROLLBACK;`,
  };
}
