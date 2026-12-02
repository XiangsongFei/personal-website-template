import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';

// All comparisons use the same independent read-only connection. This
// projection deliberately excludes the share token digest and Owner notes.
export function bindJ6NativeShareObservation({run,identity,port,query,take}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/,'J6_C_NATIVE_SHARE_RUN');
  assert.match(identity,/^[a-f0-9]{64}$/,'J6_C_NATIVE_SHARE_CATALOG');
  assert.ok(Number.isInteger(port)&&port>1023&&port<65536&&typeof query==='function'&&typeof take==='function');
  const root='/private/tmp/ecv-'+run;
  return async (siteId,shareId)=>{
    assert.ok(uuid(siteId)&&uuid(shareId),'J6_C_NATIVE_SHARE_KEYS');
    const target=literal(siteId),share=literal(shareId);
    take({sql:1});
    const value=JSON.parse(await query(`BEGIN READ ONLY;
      SET LOCAL search_path=pg_catalog;
      SELECT json_build_object(
        'guard',current_database()='ecv_s49_r02' AND session_user='supabase_admin' AND current_user=session_user
          AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
          AND current_setting('server_version_num')='170012' AND current_setting('j1a.run',true)=${literal(run)}
          AND current_setting('data_directory')=${literal(root+'/pg')}
          AND current_setting('unix_socket_directories')=${literal(root+'/pgsock')}
          AND current_setting('port')=${literal(String(port))}
          AND (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
            (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex')
            FROM pg_control_system())=${literal(identity)},
        'publication',(SELECT json_build_object('siteId',p.site_id,'revision',p.publication_revision,'snapshotId',p.snapshot_id,
          'outboxSHA',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.publication_revision)::text,
            '[]'),'UTF8')),'hex') FROM site_private.publication_outbox o WHERE o.site_id=p.site_id))
          FROM site_data.site_publications p WHERE p.site_id=${target}),
        'share',(SELECT json_build_object('shareId',s.id,'assetId',s.asset_id,'nativeVersion',s.native_version,
          'sha256',s.file_sha256,'size',f.byte_size,'expiresAt',s.expires_at,'revokedAt',s.revoked_at)
          FROM site_private.pdf_shares s
          JOIN site_private.s49_files f ON (f.site_id,f.asset_id,f.object_version,f.sha256)=
            (s.site_id,s.asset_id,s.object_version,s.file_sha256)
          JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.native_version)=
            (s.site_id,s.asset_id,s.object_version,s.native_version)
          JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.version=s.native_version::text
            AND o.name=s.site_id::text||'/'||s.asset_id::text||'/'||s.object_version::text||'.pdf'
          WHERE (s.site_id,s.id)=(${target},${share}) AND f.kind IN ('pdf-zh','pdf-en')
            AND o.archived_at IS NULL AND NOT o.is_delete_marker));
      ROLLBACK;`));
    assert.equal(value.guard,true,'J6_C_NATIVE_SHARE_TARGET_DRIFT');
    assert.ok(value.publication?.siteId===siteId&&value.share?.shareId===shareId,'J6_C_NATIVE_SHARE_READBACK');
    return {publication:value.publication,share:value.share};
  };
}
