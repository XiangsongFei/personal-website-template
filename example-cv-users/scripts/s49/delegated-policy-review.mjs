import assert from 'node:assert/strict';
import {s49StorageServiceRole} from './closed-policy-catalog.mjs';

const probeSchema='s49_bootstrap';
const bucket='users-site-assets-private';
const epoch="floor(extract(epoch FROM clock_timestamp()+interval '10 minutes'))";
const reset='RESET ROLE; RESET SESSION AUTHORIZATION;';
const xid=value=>{
  assert.match(value,/^[1-9][0-9]{0,19}$/);
  return "'"+value+"'::xid8";
};

// Committed XIDs are allocated in empty diagnostic transactions. The test uses
// them as fixture inputs and does not claim any native commands or objects ran.
export function committedDiagnosticXids(sql){
  const committed=[sql('BEGIN; SELECT pg_current_xact_id(); COMMIT;'),
    sql('BEGIN; SELECT pg_current_xact_id(); COMMIT;')];
  assert.notEqual(committed[0],committed[1]);
  for(const value of committed)
    assert.equal(sql(`SELECT pg_xact_status(${xid(value)});`),'committed');
  return committed;
}

export function delegatedPolicyReview({owner,ownerSid,worker,workerSid,site,asset,version,nativeVersion,permit,upload,
  claim,verify,lease,trace,readLease,readTrace,verifyTrace,committed}){
  const object=site+'/'+asset+'/'+version+'.png';
  const [preparedXid,claimedXid]=committed.map(xid);
  function storageContext({uid=worker,sid=workerSid,key=trace,method='POST',upsert='false',
    role='authenticated',path=method==='POST'?'/object/'+bucket+'/'+object:'/object/authenticated/'+bucket+'/'+object}={}){
    const operation=method==='POST'?'storage.object.upload':'storage.object.get_authenticated';
    const claims=role===s49StorageServiceRole?`jsonb_build_object('role','${role}')`:`jsonb_build_object(
        'iss','http://127.0.0.1:56321/auth/v1','sub','${uid}','session_id','${sid}','aud','authenticated',
        'role','authenticated','is_anonymous',false,'exp',${epoch},
        'amr',jsonb_build_array(jsonb_build_object('method','password')))`;
    return `
      SELECT set_config('request.jwt.claims',${claims}::text,true) AS policy_claims,
        set_config('request.headers',jsonb_build_object('sb-request-id','${key}','x-upsert','${upsert}')::text,true) AS policy_headers,
        set_config('request.method','${method}',true) AS policy_method,
        set_config('request.path','${path}',true) AS policy_path,
        set_config('storage.operation','${operation}',true) AS policy_operation \\gset
      SET LOCAL SESSION AUTHORIZATION supabase_storage_admin;
      SET LOCAL ROLE ${role};`;
  }
  const permission=(wanted,key=object,selectedVersion='NULL',write=true)=>`
    DO $permit_check$ BEGIN
      IF s49_storage_gate.allow_object('${bucket}','${key}',${selectedVersion},${write}) IS DISTINCT FROM ${wanted}
      THEN RAISE EXCEPTION 'Unexpected delegated Storage policy decision'; END IF;
    END $permit_check$;
    ${reset}`;
  const nativeService={role:s49StorageServiceRole};
  const insertRegistry=`INSERT INTO storage.objects(bucket_id,name,owner,owner_id,version,is_versioned,is_delete_marker)
    VALUES ('${bucket}','${object}','${worker}','${worker}','${nativeVersion}',true,false)`;
  const registryDenied=`
    DO $registry_denied$ BEGIN
      BEGIN
        ${insertRegistry};
        RAISE EXCEPTION 'Invalid Stock Storage registry write was accepted';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $registry_denied$;
    ${reset}`;
  const checkValidVerifier=`
    IF ${probeSchema}.review_verifier_permit('${permit}') IS DISTINCT FROM '${permit}'::uuid
    THEN RAISE EXCEPTION 'Verifier could not see the active bound Permit'; END IF;`;
  return `
    INSERT INTO site_private.s49_native_commands(permit_id,action,request_id,effect_xid,intent_sha256)
      VALUES ('${permit}','prepare','${upload}',${preparedXid},repeat('a',64)),
             ('${permit}','claim','${claim}',${claimedXid},repeat('b',64));
    INSERT INTO site_private.s49_native_leases(id,permit_id,trace_id,operation,native_version,expires_at)
      VALUES ('${lease}','${permit}','${trace}','create',NULL,now()+interval '4 minutes'),
             ('${readLease}','${permit}','${readTrace}','read','${nativeVersion}',now()+interval '4 minutes');
    ${storageContext()}
    ${permission(true)}
    ${storageContext({uid:owner,sid:ownerSid})}
    ${permission(false)}
    ${storageContext({key:verifyTrace})}
    ${permission(false)}
    ${storageContext({upsert:'true'})}
    ${permission(false)}
    ${storageContext()}
    ${permission(false,site+'/'+permit+'/'+version+'.png')}
    ${storageContext({uid:owner,sid:ownerSid,key:readTrace,method:'GET'})}
    ${permission(false,object,"'"+nativeVersion+"'",false)}

    -- Exercise stock SQL and both roles in a savepoint. No object bytes,
    -- native HTTP or durable registry writes are part of this regression.
    SAVEPOINT stock_registry_probe;
    INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types,versioning_status)
    VALUES ('${bucket}','${bucket}',false,5242880,ARRAY['image/png','application/pdf'],'ENABLED'),
      ('unrelated-bucket','unrelated-bucket',false,5242880,ARRAY['image/png'],'ENABLED');
    ${storageContext()}
    DO $ordinary$ BEGIN
      BEGIN
        IF EXISTS(SELECT id FROM storage.buckets WHERE id='${bucket}')
        THEN RAISE EXCEPTION 'Ordinary authenticated scope acquired internal bucket access'; END IF;
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $ordinary$;
    ${reset}
    ${storageContext({...nativeService,key:verifyTrace})}
    ${registryDenied}
    ${storageContext({...nativeService,upsert:'true'})}
    ${registryDenied}
    ${storageContext({...nativeService,path:'/object/'+bucket+'/'+site+'/'+permit+'/'+version+'.png'})}
    ${registryDenied}
    ${storageContext(nativeService)}
    DO $native_service$
    DECLARE
      sql_found bigint;
      registry_row storage.objects%ROWTYPE;
    BEGIN
      IF (SELECT count(id) FROM storage.buckets)<>1
         OR NOT EXISTS(SELECT id,file_size_limit,allowed_mime_types FROM storage.buckets
           WHERE id='${bucket}' AND file_size_limit=5242880 AND 'image/png'=ANY(allowed_mime_types))
         OR (SELECT versioning_status FROM storage.buckets WHERE id='${bucket}' FOR SHARE) IS DISTINCT FROM 'ENABLED'
      THEN RAISE EXCEPTION 'Stock Storage did not read and lock its private bucket'; END IF;
      IF EXISTS(SELECT id,version,metadata,is_delete_marker,is_versioned FROM storage.objects
        WHERE bucket_id='${bucket}' AND name COLLATE "C"='${object}' AND archived_at IS NULL FOR UPDATE)
      THEN RAISE EXCEPTION 'Registry already contained a row'; END IF;
      WITH archived AS (
        UPDATE storage.objects SET archived_at=clock_timestamp()
        WHERE bucket_id='${bucket}' AND name COLLATE "C"='${object}' AND archived_at IS NULL RETURNING 1
      ) SELECT count(*) FROM archived INTO STRICT sql_found;
      IF sql_found<>0 THEN RAISE EXCEPTION 'Stock create unexpectedly archived a row'; END IF;
      ${insertRegistry} RETURNING * INTO STRICT registry_row;
      IF registry_row.version IS DISTINCT FROM '${nativeVersion}'
        OR NOT EXISTS(SELECT id FROM storage.objects WHERE bucket_id='${bucket}' AND name='${object}' FOR UPDATE)
      THEN RAISE EXCEPTION 'Stock Storage could not return and lock the inserted version'; END IF;
      BEGIN
        UPDATE storage.objects SET archived_at=clock_timestamp()
        WHERE bucket_id='${bucket}' AND name='${object}';
        RAISE EXCEPTION 'Stock Storage internal role could archive an existing object';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        UPDATE storage.buckets SET versioning_status='SUSPENDED' WHERE id='${bucket}';
        RAISE EXCEPTION 'Stock Storage internal role could change bucket versioning';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $native_service$;
    ${reset}
    ROLLBACK TO SAVEPOINT stock_registry_probe;
    RELEASE SAVEPOINT stock_registry_probe;

    CREATE FUNCTION ${probeSchema}.review_verifier_permit(permit_key uuid) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
      SELECT (site_private.s49_verifier_permit(permit_key)).id;
    $fn$;
    ALTER FUNCTION ${probeSchema}.review_verifier_permit(uuid) OWNER TO ecv_s49_verifier_writer;
    REVOKE ALL ON FUNCTION ${probeSchema}.review_verifier_permit(uuid) FROM PUBLIC;
    GRANT USAGE ON SCHEMA ${probeSchema} TO ecv_s49_verifier_login;
    GRANT EXECUTE ON FUNCTION ${probeSchema}.review_verifier_permit(uuid) TO ecv_s49_verifier_login;
    SET LOCAL SESSION AUTHORIZATION ecv_s49_verifier_login;
    DO $verifier_check$ BEGIN
      ${checkValidVerifier}
      BEGIN
        PERFORM site_private.s49_authorize_verify('${permit}','${verify}','${trace}','${nativeVersion}',${claimedXid},'${verifyTrace}');
        RAISE EXCEPTION 'Verifier accepted an absent physical registry record';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $verifier_check$;
    ${reset}
    UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${workerSid}';
    ${storageContext()}
    ${permission(false)}
    ${storageContext(nativeService)}
    ${registryDenied}
    SET LOCAL SESSION AUTHORIZATION ecv_s49_verifier_login;
    DO $verifier_revoked$ BEGIN
      BEGIN
        PERFORM ${probeSchema}.review_verifier_permit('${permit}');
        RAISE EXCEPTION 'Verifier accepted the expired delegated session';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $verifier_revoked$;
    ${reset}
    UPDATE auth.sessions SET not_after=clock_timestamp()+interval '10 minutes' WHERE id='${workerSid}';
    DO $unchanged$ BEGIN
      IF EXISTS(SELECT FROM storage.objects)
         OR EXISTS(SELECT FROM site_private.s49_native_creations)
         OR EXISTS(SELECT FROM site_private.s49_native_commands WHERE action='authorize-verify')
         OR EXISTS(SELECT FROM site_private.s49_ready_files)
      THEN RAISE EXCEPTION 'Delegated policy review unexpectedly wrote a native effect'; END IF;
    END $unchanged$;`;
}
