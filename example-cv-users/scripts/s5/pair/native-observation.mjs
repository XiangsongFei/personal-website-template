// Observer composition only. The J6 harness owns the fresh, pinned connection,
// accounts each read, and executes the whole transaction on that connection.
import {literal} from '../../j1-a/sql.mjs';
import {j6CatalogFence} from '../../j6/native-target.mjs';
import {admissionReader} from './admission.mjs';
import {requireScope} from './window.mjs';

export function nativeObservation(scope,{identity,observe,lookup}){
  const fence=j6CatalogFence({run:scope.target,identity});
  async function query(sql,signal){
    signal.throwIfAborted();
    const rows=JSON.parse(await observe('BEGIN READ ONLY;\n'+fence+'\n'+sql+';\nROLLBACK;'));
    signal.throwIfAborted();
    requireScope(Array.isArray(rows)&&rows.length===1);
    return rows;
  }
  const readAdmission=admissionReader(scope,{lookup,async readGrant([uid,siteId,sid,grant],signal){
    const site=scope.select(siteId);
    requireScope(site.ownerId===uid&&site.sid===sid&&site.grantId===grant);
    return query(`SELECT json_agg(json_build_object('uid',g.auth_user_id,'sid',g.auth_session_id,
      'grantId',g.id,'siteId',s.id,'expiresAt',floor(extract(epoch FROM
        least(g.expires_at,g.absolute_expires_at,a.not_after))*1000)::bigint))
      FROM site_private.business_session_grants g
      JOIN site_private.user_security_state sec ON sec.auth_user_id=g.auth_user_id AND sec.security_epoch=g.security_epoch
        AND sec.business_enabled AND NOT sec.security_hold AND sec.hold_reason='none'
      JOIN auth.sessions a ON (a.id,a.user_id)=(g.auth_session_id,g.auth_user_id)
      JOIN auth.users u ON u.id=a.user_id AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
        AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
      JOIN site_data.sites s ON s.owner_auth_user_id=g.auth_user_id AND s.status='active' AND s.deleted_at IS NULL
      JOIN site_data.site_members m ON m.site_id=s.id AND m.auth_user_id=g.auth_user_id AND m.role='owner' AND m.state='active'
      WHERE (g.auth_user_id,s.id,g.auth_session_id,g.id)=(${[uid,siteId,sid,grant].map(literal).join(',')})
        AND g.purpose='business' AND g.revoked_at IS NULL AND g.issued_at<=statement_timestamp()
        AND g.last_renewed_at<=statement_timestamp() AND (a.not_after IS NULL OR a.not_after>statement_timestamp())
        AND least(g.expires_at,g.absolute_expires_at)>statement_timestamp()`,signal);
  }});
  async function observeRelease({target,command},signal){
    const site=scope.select(target);
    const [row]=await query(`SELECT json_agg(json_build_object('eventId',o.id,'state',o.state,'receipt',r.result))
      FROM site_private.operation_requests r
      JOIN site_private.publication_revisions v ON (v.site_id,v.operation_id)=(r.site_id,r.id)
      JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id,o.publication_revision,o.event_type)=
        (v.site_id,v.operation_id,v.publication_revision,v.state)
      JOIN site_data.site_publications p ON (p.site_id,p.publication_revision,p.state,p.changed_at)=
        (v.site_id,v.publication_revision,v.state,v.changed_at) AND p.snapshot_id IS NOT DISTINCT FROM v.snapshot_id
      WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id)=
        (${[target,site.ownerId,site.sid,command.requestId].map(literal).join(',')})
        AND r.canonical_request=jsonb_build_object('operation','j6-public-release-v1','siteId',r.site_id,
          'owner',r.actor_auth_user_id,'session',r.actor_session_id,'command',${literal(JSON.stringify(command))}::jsonb)::text
        AND r.operation=${literal(command.action==='publish'?'publish_site':'unpublish_site')}
        AND r.state='succeeded' AND r.expires_at>statement_timestamp()
        AND r.payload_digest=encode(sha256(convert_to(r.canonical_request,'UTF8')),'hex')
        AND r.result->>'digest'=r.payload_digest AND r.result->'changed'='true'::jsonb
        AND r.result->'pointer'=jsonb_build_object('revision',v.publication_revision,'snapshotId',v.snapshot_id)`,signal);
    return row;
  }
  return {readAdmission,observeRelease};
}
