import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {assertJ2ClosedBusinessState} from './business-recovery-point.mjs';

const tables={
  text:['site_data.draft_revisions','site_data.section_state','site_private.resume_text_revisions',
    'site_private.resume_text_receipts','site_private.resume_text_record_ids'],
  appearance:['site_private.j5_appearance_revisions'],
  methodPairs:['site_private.j5_method_pair_ids','site_private.j5_method_pair_revisions'],
  files:['site_private.s49_files','site_private.s49_ready_files','site_private.s49_file_operations',
    'site_private.s49_file_revisions','site_private.s49_file_audit','site_private.s49_file_receipts','site_private.s49_snapshot_files'],
  history:['site_private.j5_site_versions','site_private.j5_version_files','site_private.j5_restore_receipts',
    'site_private.text_publication_audit'],
  publication:['site_data.site_publications','site_data.published_snapshots','site_private.s411_snapshot_text',
    'site_private.j6_release_material','site_private.publication_revisions','site_private.operation_requests'],
  outbox:['site_private.publication_outbox'],
  shares:['site_private.pdf_shares','site_private.pdf_share_receipts'],
  aiLedger:['site_private.s412_ai_receipts'],
};

const nativeFiles=['site_private.s49_native_runs','site_private.s49_native_permits','site_private.s49_native_commands',
  'site_private.s49_native_leases','site_private.s49_native_creations','storage.buckets','storage.objects'];
const qualifiers=['business_session_grants','s410_history_grants','s411_publication_grants','pdf_share_grants','s412_ai_grants'];
const temporary=['postgres','supabase_auth_admin','supabase_storage_admin','ecv_s3_internal_api_login','ecv_s3_registration_login',
  'ecv_s411_outbox_login','ecv_s411_anonymous_login','ecv_s49_verifier_login','ecv_s49_witness_login',
  'ecv_pdf_share_reader_login','ecv_j6_media_reader','ecv_j6_anonymous_login'];
const mediaLookupRole='ecv_j6_stock_media_lookup';
const mediaLookupPolicy='j6_stock_private_bucket_lookup';
const sections=['profile','contact','links','site-text','education','experience','projects','skills','awards'];

export function j2BusinessRecoverySql({siteIds,cluster,exporterPid=null,importSnapshot='',sourceWitness=true,expectedRun}) {
  assert.ok(Array.isArray(siteIds)&&siteIds.length===2&&siteIds[0]!==siteIds[1]&&siteIds.every(uuid),'J2_C2_SITE_SCOPE');
  assert.ok(/^[0-9a-f]{64}$/.test(cluster),'J2_C2_CLUSTER_ID');
  assert.ok(exporterPid===null||(Number.isSafeInteger(exporterPid)&&exporterPid>1),'J2_C2_EXPORT_PID');
  assert.ok(importSnapshot===''||/^SET TRANSACTION SNAPSHOT '[0-9A-F]{8}-[0-9A-F]{8}-[0-9]+';$/.test(importSnapshot),
    'J2_C2_EXPORT_SNAPSHOT');
  assert.equal(typeof sourceWitness,'boolean','J2_C2_NATIVE_OBJECT_WITNESS');
  assert.ok(expectedRun===undefined||
    (sourceWitness?/^(?:j2-b|j6-c)-[0-9a-f]{16}$/:/^j2-a-[0-9a-f]{16}$/).test(expectedRun),'J2_C2_EXPECTED_RUN');
  const marker=expectedRun?('='+literal(expectedRun)):"~ '^j2-[ab]-[0-9a-f]{16}$'";
  const sites='ARRAY['+siteIds.map(id=>literal(id)+'::uuid').join(',')+']';
  const rows=Object.entries(tables).flatMap(([domain,entries])=>entries.map(table=>
    `SELECT ${literal(domain)} AS domain,${literal(table)} AS relation,to_jsonb(source) AS row
      FROM ${table} source WHERE source.site_id=ANY(${sites})`))
    .concat(nativeFiles.map(table=>`SELECT 'files',${literal(table)},to_jsonb(source) FROM ${table} source`)).join('\nUNION ALL\n');
  const grants=qualifiers.map(table=>`(SELECT count(*) FROM site_private.${table} WHERE revoked_at IS NULL)`).join('+');
  const names=temporary.map(literal).join(',');
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${importSnapshot}
WITH pinned_assets AS (
  SELECT jsonb_build_object('siteId',f.site_id,'assetId',f.asset_id,'objectVersion',f.object_version,
    'nativeVersion',r.native_version,'kind',f.kind,'size',f.byte_size,'sha256',f.sha256) AS asset
  FROM site_private.s49_files f JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
  JOIN site_private.s49_native_permits p
    ON (p.site_id,p.asset_id,p.prepare_key)=(f.site_id,f.asset_id,r.upload_request_id)
  JOIN site_private.s49_file_receipts a
    ON (a.site_id,a.request_id,a.asset_id,a.state)=(p.site_id,p.prepare_key,p.asset_id,'ready')
  JOIN site_private.s49_native_creations n ON (n.permit_id,n.native_version)=(p.id,r.native_version)
  JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.version=r.native_version::text
    AND o.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||
      CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END
  WHERE f.site_id=ANY(${sites}) AND p.revoked_at IS NOT NULL AND o.archived_at IS NULL AND NOT o.is_delete_marker
    ${sourceWitness?`AND pg_xact_status(n.registry_xid)='committed'
      AND o.xmin::text=(n.registry_xid::text::numeric%4294967296)::text`:''}
), domain_rows AS (${rows}), domain_summary AS (
  SELECT domain,(CASE WHEN domain='files' THEN (SELECT count(*) FROM pinned_assets) ELSE count(*) END) AS count,
    encode(sha256(convert_to(jsonb_agg(jsonb_build_array(relation,row) ORDER BY relation,row::text)::text,'UTF8')),'hex') AS digest,
    count(*) FILTER(WHERE row->>'state'='unknown') AS unknown
  FROM domain_rows GROUP BY domain
), draft_bases AS (
  SELECT jsonb_build_object('siteId',s.id,'introduction',s.draft_revision,
    'appearance',(SELECT coalesce(max(r.revision),0) FROM site_private.j5_appearance_revisions r WHERE r.site_id=s.id),
    'methodPairs',(SELECT coalesce(max(r.revision),0) FROM site_private.j5_method_pair_revisions r WHERE r.site_id=s.id),
    'files',(SELECT coalesce(max(r.revision),0) FROM site_private.s49_file_revisions r WHERE r.site_id=s.id),
    'sections',(SELECT jsonb_object_agg(k,(
      SELECT coalesce(max(r.revision),0) FROM site_private.resume_text_revisions r WHERE (r.site_id,r.section)=(s.id,k)))
      FROM unnest(ARRAY[${sections.map(literal).join(',')}]) k)) AS basis
  FROM site_data.sites s WHERE s.id=ANY(${sites})
), uncertain AS (
  SELECT jsonb_build_object('domain','outbox','siteId',site_id,'id',id,'state',state,
    'attempts',attempt_count,'reservedUnits',0) AS hold
  FROM site_private.publication_outbox WHERE site_id=ANY(${sites}) AND state='unknown'
  UNION ALL
  SELECT jsonb_build_object('domain','aiLedger','siteId',site_id,'id',request_id,'state',state,
    'attempts',1,'reservedUnits',units)
  FROM site_private.s412_ai_receipts WHERE site_id=ANY(${sites}) AND state='unknown'
)
SELECT jsonb_build_object(
  'guard',inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AND session_user='supabase_admin'
    AND current_user=session_user AND current_setting('server_version_num')='170012'
    AND (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
      (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex')
      FROM pg_control_system())=${literal(cluster)}
    AND current_database()='ecv_s49_r02' AND current_setting('j1a.run',true) ${marker}
    AND NOT EXISTS(SELECT FROM site_data.sites WHERE id<>ALL(${sites}))
    AND NOT EXISTS(SELECT FROM site_private.s49_native_permits WHERE site_id<>ALL(${sites}))
    AND NOT EXISTS(SELECT FROM pg_proc f CROSS JOIN pg_roles r WHERE f.pronamespace='site_api'::regnamespace
      AND r.rolname IN ('anon','authenticated','authenticator','service_role') AND has_function_privilege(r.oid,f.oid,'EXECUTE'))
    AND (SELECT count(*) FROM storage.objects)=(SELECT count(*) FROM pinned_assets)
    AND (SELECT count(*) FROM site_private.s49_ready_files)=(SELECT count(*) FROM pinned_assets),
  'gates',jsonb_build_object(
    'business',NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready),
    'text',NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
      OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled),
    'outbox',NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled),
    'files',NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
      OR NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton AND NOT enabled AND reader_uid IS NULL AND reader_sid IS NULL),
    'history',NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
      OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled),
    'publication',NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT public_read_enabled)
      OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
      OR NOT EXISTS(SELECT FROM site_private.j6_runtime j WHERE singleton AND NOT owner_enabled AND NOT read_enabled
        AND (to_jsonb(j)->>'closes_at') IS NULL),
    'shareOwner',NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled),
    'shareReader',NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT reader_enabled AND reader_sid IS NULL AND reader_uid IS NULL),
    'ai',NOT EXISTS(SELECT FROM site_private.s412_ai_runtime WHERE singleton AND NOT enabled)),
  'authority',jsonb_build_object(
    'sessions',(SELECT count(*) FROM auth.sessions),
    'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
    'activeGrants',(${grants}),
    'activeGenerations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
    'activePermits',(SELECT count(*) FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
      +(SELECT count(*) FROM site_private.s49_native_runs WHERE closed_at IS NULL),
    'activeLeases',(SELECT count(*) FROM site_private.s49_native_leases WHERE expires_at>clock_timestamp())
      +(SELECT count(*) FROM site_private.pdf_share_read_leases WHERE expires_at>clock_timestamp())
      +(SELECT count(*) FROM site_private.j6_media_read_leases WHERE expires_at>clock_timestamp()),
    'liveShareCredentials',(SELECT count(*) FROM site_private.pdf_shares WHERE revoked_at IS NULL AND expires_at>clock_timestamp()),
    'temporaryRoles',(SELECT count(*) FROM pg_roles WHERE (rolname IN (${names}) AND (rolcanlogin OR rolcreaterole))
       OR rolname=${literal(mediaLookupRole)})
      +(SELECT count(*) FROM pg_policy WHERE polrelid='storage.buckets'::regclass AND polname=${literal(mediaLookupPolicy)}),
    'dispatchers',(SELECT count(*) FROM site_private.publication_outbox WHERE state='leased')
      +(SELECT count(*) FROM site_private.s412_ai_receipts WHERE state='pending'),
    'otherConnections',(SELECT count(*) FROM pg_stat_activity
      WHERE backend_type='client backend' AND pid<>pg_backend_pid() AND pid<>${exporterPid??0})),
  'domains',coalesce((SELECT jsonb_object_agg(domain,jsonb_build_object('rows',count,'sha256',digest)||
    CASE WHEN domain IN ('outbox','aiLedger') THEN jsonb_build_object('unknown',unknown) ELSE '{}'::jsonb END)
    FROM domain_summary),'{}'::jsonb),
  'draftBases',coalesce((SELECT jsonb_agg(basis ORDER BY basis->>'siteId') FROM draft_bases),'[]'::jsonb),
  'assets',coalesce((SELECT jsonb_agg(asset ORDER BY asset->>'siteId',asset->>'assetId') FROM pinned_assets),'[]'::jsonb),
  'unknown',coalesce((SELECT jsonb_agg(hold ORDER BY hold->>'domain',hold->>'id') FROM uncertain),'[]'::jsonb));
ROLLBACK;`;
}

export function readJ2BusinessRecovery({observe,pointId,cluster,snapshotSHA256,siteIds,stage,exporterPid,importSnapshot,expectedRun}){
  assert.ok(uuid(pointId)&&/^[0-9a-f]{64}$/.test(cluster)&&/^[0-9a-f]{64}$/.test(snapshotSHA256)&&
    ['source-before','source-after','restore-closed'].includes(stage),'J2_C2_OBSERVATION_BINDING');
  // The source carries the actual Storage registration XID. A logical
  // restore preserves business provenance rows and rewrites the tuple XIDs.
  const {guard,...value}=JSON.parse(observe(j2BusinessRecoverySql({siteIds,cluster,exporterPid,importSnapshot,
    sourceWitness:stage!=='restore-closed',expectedRun})));
  assert.equal(guard,true,'J2_C2_NATIVE_SOURCE_SCOPE');
  assertJ2ClosedBusinessState(value.gates,value.authority);
  return {pointId,cluster,snapshotSHA256,stage,...value};
}
