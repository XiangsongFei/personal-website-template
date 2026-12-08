import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {byteInventory,nativeFileBackendRoot} from './file-backup.mjs';

function tupleId(id) {
  assert.ok(uuid(id),'J4_CATALOG_UUID');
  return literal(id)+'::uuid';
}

export function j4RecoveryFence({run,label,identity}){
  assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_CATALOG_RUN');
  assert.ok(['source','restore'].includes(label),'J4_CATALOG_TARGET');
  assert.match(identity,/^[a-f0-9]{64}$/,'J4_CATALOG_CLUSTER');
  const marker=run+(label==='restore'?'-restore':'');
  const root=nativeFileBackendRoot(run)+(label==='restore'?'-restore':'');
  return `SET LOCAL search_path=pg_catalog;
DO $target$ BEGIN
  IF current_database()<>'ecv_s49_r02' OR session_user<>'supabase_admin' OR current_user<>session_user
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR current_setting('port')<>'55474'
    OR current_setting('server_version_num')<>'170012' OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(marker)}
    OR current_setting('data_directory') IS DISTINCT FROM ${literal(root+'/pg')}
    OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(root+'/pgsock')}
    OR (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
        (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex')
        FROM pg_control_system()) IS DISTINCT FROM ${literal(identity)}
  THEN RAISE EXCEPTION 'J4_CATALOG_TARGET_DRIFT' USING ERRCODE='42501'; END IF;
END $target$;`;
}

// Prove source XIDs on the stopped service's source database. After
// restore they are opaque historical values.
export function readJ4RecoveryCatalog({run,label,identity,nativeRun,sites}){
  assert.ok(Array.isArray(sites)&&sites.length===2&&new Set(sites).size===2,'J4_CATALOG_SITE_SCOPE');
  const marker=run+(label==='restore'?'-restore':'');
  const selected=sites.map(tupleId).join(',');
  const boundRun=tupleId(nativeRun);
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${j4RecoveryFence({run,label,identity})}
DO $closed$ BEGIN
  IF EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend')
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
    OR NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id=${boundRun} AND closed_at IS NOT NULL)
    OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM site_private.business_session_grants WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM site_private.proof_generations WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM auth.sessions) OR EXISTS(SELECT FROM auth.refresh_tokens)
    OR (SELECT count(*) FROM site_data.sites WHERE id IN (${selected}))<>2
    OR (SELECT count(*) FROM site_data.sites)<>2
    OR (SELECT count(*) FROM storage.buckets)<>1
    OR NOT EXISTS(SELECT FROM storage.buckets WHERE id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED')
  THEN RAISE EXCEPTION 'J4_CATALOG_NOT_CLOSED' USING ERRCODE='42501'; END IF;
END $closed$;
WITH ready AS (
  SELECT f.site_id,f.asset_id,f.object_version,r.native_version,f.kind,f.byte_size,f.sha256,r.verifier_sha256,
    r.upload_request_id,op.fingerprint,creation.registry_xid::text AS registry_xid,
    object.id AS registry_id,object.owner_id,
    ${label==='source'?"pg_xact_status(creation.registry_xid)='committed' AND object.xmin::text=(creation.registry_xid::text::numeric%4294967296)::text": "NULL::boolean"} AS source_commit
  FROM site_private.s49_files f
  JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
  JOIN site_private.s49_file_operations op ON (op.site_id,op.request_id,op.asset_id)=(r.site_id,r.upload_request_id,r.asset_id)
  JOIN site_private.s49_file_receipts receipt ON (receipt.site_id,receipt.request_id,receipt.asset_id)=(r.site_id,r.upload_request_id,r.asset_id)
  JOIN site_private.s49_native_permits permit ON (permit.site_id,permit.asset_id,permit.prepare_key)=(r.site_id,r.asset_id,r.upload_request_id)
  JOIN site_private.s49_native_creations creation ON (creation.permit_id,creation.native_version)=(permit.id,r.native_version)
  JOIN site_private.s49_native_runs run ON run.id=permit.run_id
  JOIN storage.objects object ON object.bucket_id='users-site-assets-private'
    AND object.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||
      CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END
    AND object.version=r.native_version::text AND object.owner_id=run.worker_uid::text
  WHERE permit.run_id=${boundRun} AND f.site_id IN (${selected}) AND receipt.state='ready' AND op.kind='upload'
)
SELECT json_build_object(
  'cluster',${literal(identity)},'marker',${literal(marker)},
  'assets',(SELECT count(*) FROM site_private.s49_files),
  'registry',(SELECT count(*) FROM storage.objects),
  'rows',(SELECT coalesce(json_agg(json_build_object(
    'siteId',site_id,'assetId',asset_id,'objectVersion',object_version,'nativeVersion',native_version,'kind',kind,
    'size',byte_size,'sha256',sha256,'verifierSHA',verifier_sha256,'originalKey',upload_request_id,'intentSHA',fingerprint,
    'registryId',registry_id,'registryXid',registry_xid,'registryOwner',owner_id,'sourceCommit',source_commit)
    ORDER BY site_id,asset_id),'[]') FROM ready),
  'history',(SELECT coalesce(json_agg(json_build_object('siteId',v.site_id,'assetId',v.asset_id,'slot',v.slot,
    'requestId',v.request_id,'revision',v.revision,'audit',audit.revision=v.revision,
    'receipt',receipt.state='ready' AND receipt.revision=v.revision AND receipt.asset_id IS NOT DISTINCT FROM v.asset_id)
    ORDER BY v.site_id,v.revision),'[]')
    FROM site_private.s49_file_revisions v
    LEFT JOIN site_private.s49_file_audit audit USING(site_id,request_id)
    LEFT JOIN site_private.s49_file_receipts receipt USING(site_id,request_id)));
ROLLBACK;`;
}

function normalize(run,reading,label){
  const {rows,assets,registry,history}=reading;
  assert.ok(Array.isArray(rows)&&Array.isArray(history),'J4_CATALOG_SHAPE');
  assert.equal(assets,rows.length,'J4_CATALOG_PENDING_OR_UNBOUND');
  assert.equal(registry,rows.length,'J4_CATALOG_ORPHANED_REGISTRY');
  const files=byteInventory(run,rows);
  for(const {verifierSHA,originalKey,intentSHA,registryId,registryXid,registryOwner,sourceCommit} of rows){
    assert.ok([verifierSHA,intentSHA].every(value=>/^[a-f0-9]{64}$/.test(value))
        &&[originalKey,registryId,registryOwner].every(uuid)&&/^[1-9][0-9]*$/.test(registryXid),'J4_CATALOG_RECEIPT');
    assert.equal(sourceCommit,label==='source'?true:null,'J4_CATALOG_SOURCE_COMMIT');
  }
  for(const {siteId,assetId,receipt,audit} of history){
    assert.equal(receipt,true,'J4_CATALOG_REFERENCE_RECEIPT');
    assert.equal(audit,true,'J4_CATALOG_REFERENCE_AUDIT');
    assert.ok(assetId===null||files.some(row=>row.siteId===siteId&&row.assetId===assetId),'J4_CATALOG_HISTORY_ASSET_SCOPE');
  }
  return {files,witnesses:rows.map(({sourceCommit,...stable})=>{
    assert.ok(sourceCommit===true||sourceCommit===null);
    return stable;
  }),history};
}

export function verifyJ4CatalogRecovery(run,source,restore){
  const before=normalize(run,source,'source');
  assert.match(source.cluster,/^[a-f0-9]{64}$/,'J4_CATALOG_SOURCE_CLUSTER');
  assert.match(restore.cluster,/^[a-f0-9]{64}$/,'J4_CATALOG_RESTORE_CLUSTER');
  assert.notEqual(source.cluster,restore.cluster,'J4_CATALOG_SAME_CLUSTER');
  assert.equal(source.marker,run,'J4_CATALOG_SOURCE_MARKER');
  assert.equal(restore.marker,run+'-restore','J4_CATALOG_RESTORE_MARKER');
  assert.deepEqual(normalize(run,restore,'restore'),before,'J4_CATALOG_RESTORED_DRIFT');
  return before.files;
}
