import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {j6CatalogFence,j6aSourceInputs} from './native-target.mjs';

const signature='site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid)';
const readerPrivileges=`SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role
  WHERE has_function_privilege(role,'${signature}','EXECUTE')`;
const disabled=`EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton AND NOT enabled
    AND reader_uid IS NULL AND reader_sid IS NULL)
  AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases WHERE expires_at>clock_timestamp())
  AND NOT EXISTS(${readerPrivileges})`;

export function j6MediaWindowSql({run,identity},{reader,addresses}){
  assert.match(run,/^j6-b-[a-f0-9]{16}$/,'J6_B_MEDIA_WINDOW_RUN');
  const account=j6aSourceInputs(run).accounts['media-reader'];
  assert.ok(reader.uid===account.uid&&uuid(reader.sid),'J6_B_MEDIA_WINDOW_READER');
  assert.deepEqual(addresses.map(row=>row.hostname),
    ['s49-acceptance-alice.sites.example.test','s49-acceptance-bob.sites.example.test']);
  assert.ok(addresses.length===2&&addresses.every(row=>uuid(row.siteId)&&uuid(row.uid)&&row.uid!==reader.uid)&&
    addresses[0].siteId!==addresses[1].siteId&&addresses[0].uid!==addresses[1].uid,'J6_B_MEDIA_WINDOW_SITES');
  const pairs=addresses.map(row=>'('+literal(row.siteId)+'::uuid,'+literal(row.hostname)+')').join(',');
  const fence=j6CatalogFence({run,identity});
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);`;
  const uid=literal(reader.uid),sid=literal(reader.sid);
  return {
    open:`${transaction}
      DO $media$ BEGIN
        IF NOT (${disabled})
          OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND read_enabled
            AND closes_at>clock_timestamp()+interval '5 seconds')
          OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND public_read_enabled
            AND NOT write_enabled AND NOT outbox_enabled)
          OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
          OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
          OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
          OR (SELECT count(*) FROM site_data.site_domains WHERE (site_id,hostname_normalized) IN (${pairs})
            AND kind='test' AND is_primary AND state='active' AND verified_at IS NOT NULL)<>2
          OR EXISTS(SELECT FROM site_data.site_domains WHERE state='active' AND (site_id,hostname_normalized) NOT IN (${pairs}))
          OR NOT EXISTS(SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
            WHERE (s.id,u.id,u.email)=(${sid},${uid},${literal(account.email)})
              AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
              AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
              AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))
          OR EXISTS(SELECT FROM site_private.business_session_grants WHERE auth_user_id=${uid})
        THEN RAISE EXCEPTION 'J6_B_MEDIA_WINDOW_SCOPE' USING ERRCODE='42501'; END IF;
        UPDATE site_private.j6_media_runtime SET enabled=true,reader_uid=${uid},reader_sid=${sid} WHERE singleton;
      END $media$;
      GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;
      COMMIT;`,
    close:`${transaction}
      UPDATE site_private.j6_media_runtime SET enabled=false,reader_uid=NULL,reader_sid=NULL WHERE singleton;
      REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated;
      UPDATE site_private.j6_media_read_leases SET expires_at=clock_timestamp() WHERE expires_at>clock_timestamp();
      COMMIT;`,
    observeClosed:`BEGIN READ ONLY;
      ${fence}
      SELECT (${disabled});
      ROLLBACK;`,
  };
}
