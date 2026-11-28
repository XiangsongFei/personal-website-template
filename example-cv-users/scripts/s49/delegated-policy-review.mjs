import assert from 'node:assert/strict';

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
  function storageContext({uid=worker,sid=workerSid,key=trace,method='POST',upsert='false'}={}){
    const operation=method==='POST'?'storage.object.upload':'storage.object.get_authenticated';
    return `
      SELECT set_config('request.jwt.claims',jsonb_build_object(
        'iss','http://127.0.0.1:56321/auth/v1','sub','${uid}','session_id','${sid}','aud','authenticated',
        'role','authenticated','is_anonymous',false,'exp',${epoch},
        'amr',jsonb_build_array(jsonb_build_object('method','password')))::text,true) AS policy_claims,
        set_config('request.headers',jsonb_build_object('sb-request-id','${key}','x-upsert','${upsert}')::text,true) AS policy_headers,
        set_config('request.method','${method}',true) AS policy_method,
        set_config('storage.operation','${operation}',true) AS policy_operation \\gset
      SET LOCAL SESSION AUTHORIZATION supabase_storage_admin;
      SET LOCAL ROLE authenticated;`;
  }
  const permission=(wanted,key=object,selectedVersion='NULL',write=true)=>`
    DO $permit_check$ BEGIN
      IF s49_storage_gate.allow_object('${bucket}','${key}',${selectedVersion},${write}) IS DISTINCT FROM ${wanted}
      THEN RAISE EXCEPTION 'Unexpected delegated Storage policy decision'; END IF;
    END $permit_check$;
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
