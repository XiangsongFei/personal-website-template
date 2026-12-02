import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {outboxRole,outboxSignatures} from '../s411/outbox-flow.mjs';
import {j6CatalogFence} from './native-target.mjs';

export function j6OutboxWindowSql({run,identity},{siteId,eventIds},{recoverySource=false}={}){
  assert.match(run,recoverySource?/^j6-c-[a-f0-9]{16}$/:/^j6-b-[a-f0-9]{16}$/,'J6_B_OUTBOX_WINDOW_RUN');
  assert.ok(uuid(siteId)&&Array.isArray(eventIds)&&eventIds.length>=1&&eventIds.length<=4&&
    eventIds.every(uuid)&&new Set(eventIds).size===eventIds.length,'J6_B_OUTBOX_ORIGINALS');
  const fence=j6CatalogFence({run,identity});
  const transaction=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);`;
  const idle=`EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled)
    AND to_regrole('${outboxRole}') IS NULL
    AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename='${outboxRole}')
    AND NOT EXISTS(SELECT FROM site_private.publication_outbox WHERE state='leased')`;
  const sites=literal(siteId);
  const events=eventIds.map(literal).join(',');
  return {
    open:`${transaction}
      DO $outbox$ BEGIN
        IF NOT (${idle})
          OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND read_enabled
            AND closes_at>clock_timestamp()+interval '20 seconds')
          OR NOT EXISTS(SELECT FROM site_private.s411_publication_grants WHERE site_id=${sites} AND revoked_at IS NULL
            AND expires_at>clock_timestamp()+interval '20 seconds')
          OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND public_read_enabled AND NOT write_enabled)
          OR (SELECT count(*) FROM site_private.publication_outbox o
            JOIN site_private.publication_revisions p
              ON (p.site_id,p.publication_revision,p.operation_id)=(o.site_id,o.publication_revision,o.operation_id)
            JOIN site_private.operation_requests r ON (r.site_id,r.id)=(o.site_id,o.operation_id)
            WHERE o.site_id=${sites} AND o.id IN (${events}) AND o.state='pending' AND r.state='succeeded')<>${eventIds.length}
          OR EXISTS(SELECT FROM site_private.publication_outbox WHERE id NOT IN (${events}))
        THEN RAISE EXCEPTION 'J6_B_OUTBOX_WINDOW_SCOPE' USING ERRCODE='42501'; END IF;
      END $outbox$;
      CREATE ROLE ${outboxRole} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE ON SCHEMA site_private TO ${outboxRole};
      GRANT EXECUTE ON FUNCTION ${outboxSignatures.join(',')} TO ${outboxRole};
      UPDATE site_private.text_publication_runtime SET outbox_enabled=true WHERE singleton;
      COMMIT;`,
    close:`${transaction}
      UPDATE site_private.text_publication_runtime SET outbox_enabled=false WHERE singleton;
      DO $outbox$ BEGIN
        IF to_regrole('${outboxRole}') IS NOT NULL THEN
          ALTER ROLE ${outboxRole} NOLOGIN;
          REVOKE EXECUTE ON FUNCTION ${outboxSignatures.join(',')} FROM ${outboxRole};
          REVOKE USAGE ON SCHEMA site_private FROM ${outboxRole};
          DROP ROLE ${outboxRole};
        END IF;
      END $outbox$;
      COMMIT;`,
    observeClosed:`BEGIN READ ONLY;
      ${fence}
      SELECT (${idle});
      ROLLBACK;`,
  };
}
